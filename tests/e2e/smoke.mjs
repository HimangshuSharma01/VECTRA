import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

const chromeBin = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!chromeBin) {
  console.error('Chrome/Chromium binary not found. Set CHROME_PATH and retry.');
  process.exit(1);
}

const distDir = path.resolve(process.cwd(), 'dist');
if (!fs.existsSync(path.join(distDir, 'manifest.json'))) {
  console.error('dist/manifest.json missing — run `npm run build` first.');
  process.exit(1);
}

function startFixtureServer() {
  const html = `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>VECTRA E2E Fixture</title></head>
  <body style="margin:0;height:1400px;background:#ffffff;font-family:sans-serif;">
    <input id="pageSearch" placeholder="Host search box" />
    <div id="hijackCount">0</div>
    <script>
      window.addEventListener('keydown', (e) => {
        if (e.key === '/' || e.key === 'k') {
          const el = document.getElementById('hijackCount');
          el.textContent = String(Number(el.textContent || '0') + 1);
          e.preventDefault();
        }
      });
    </script>
  </body>
</html>`;
  return new Promise((resolve) => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

async function waitForJson(url, timeoutMs = 10_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CdpClient {
  constructor(wsUrl) {
    this.seq = 0;
    this.pending = new Map();
    this.socket = null;
    this.buf = Buffer.alloc(0);
    this.ready = this.connect(wsUrl);
  }
  connect(wsUrl) {
    return new Promise((resolve, reject) => {
      const u = new URL(wsUrl);
      const key = crypto.randomBytes(16).toString('base64');
      const req = http.request({
        host: u.hostname,
        port: Number(u.port),
        path: `${u.pathname}${u.search}`,
        headers: {
          Connection: 'Upgrade',
          Upgrade: 'websocket',
          'Sec-WebSocket-Key': key,
          'Sec-WebSocket-Version': '13',
        },
      });
      req.on('upgrade', (_res, socket, head) => {
        this.socket = socket;
        if (head?.length) this.onData(head);
        socket.on('data', (chunk) => this.onData(chunk));
        socket.on('close', () => {
          for (const [, p] of this.pending) p.reject(new Error('CDP socket closed'));
          this.pending.clear();
        });
        socket.on('error', (err) => {
          for (const [, p] of this.pending) p.reject(err);
          this.pending.clear();
        });
        resolve();
      });
      req.on('error', reject);
      req.end();
    });
  }
  onData(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    while (this.buf.length >= 2) {
      const opcode = this.buf[0] & 0x0f;
      let len = this.buf[1] & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        len = Number(this.buf.readBigUInt64BE(2));
        offset = 10;
      }
      if (this.buf.length < offset + len) return;
      const payload = this.buf.subarray(offset, offset + len);
      this.buf = this.buf.subarray(offset + len);
      if (opcode === 0x08) return;
      if (opcode === 0x01) {
        const msg = JSON.parse(payload.toString('utf8'));
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          else resolve(msg.result);
        }
      }
    }
  }
  sendFrame(text) {
    const data = Buffer.from(text, 'utf8');
    const mask = crypto.randomBytes(4);
    let header;
    if (data.length < 126) {
      header = Buffer.alloc(2);
      header[0] = 0x81;
      header[1] = 0x80 | data.length;
    } else if (data.length < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x81;
      header[1] = 0x80 | 126;
      header.writeUInt16BE(data.length, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x81;
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(data.length), 2);
    }
    const masked = Buffer.alloc(data.length);
    for (let i = 0; i < data.length; i++) masked[i] = data[i] ^ mask[i % 4];
    this.socket.write(Buffer.concat([header, mask, masked]));
  }
  async send(method, params = {}, timeoutMs = 15_000) {
    await this.ready;
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout waiting for ${method} (${timeoutMs}ms)`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      this.sendFrame(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || 'Eval exception');
    }
    return res.result?.value;
  }
  close() {
    try {
      this.socket?.end();
    } catch {
      // ignore
    }
  }
}

async function main() {
  const { server, url } = await startFixtureServer();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectra-e2e-'));
  const proc = spawn(
    chromeBin,
    [
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-gpu',
      '--window-size=1280,820',
      `--user-data-dir=${userDataDir}`,
      '--enable-unsafe-extension-debugging',
      '--remote-debugging-port=0',
      url,
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );

  let port = null;
  const stderrChunks = [];
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Chrome DevTools port timeout')), 12_000);
    proc.stderr.on('data', (chunk) => {
      const s = String(chunk);
      stderrChunks.push(s);
      const m = s.match(/ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (m?.[1]) {
        port = Number(m[1]);
        clearTimeout(timer);
        resolve();
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early (${code}): ${stderrChunks.join('')}`));
    });
  });

  console.log('[e2e] fixture + chrome started');
  try {
    // Load VECTRA unpacked via CDP Extensions.loadUnpacked (works on modern branded Chrome 137+)
    const ver = await waitForJson(`http://127.0.0.1:${port}/json/version`);
    const browserCdp = new CdpClient(ver.webSocketDebuggerUrl);
    console.log('[e2e] loading unpacked extension...');
    const loaded = await browserCdp.send('Extensions.loadUnpacked', { path: distDir });
    const extId = loaded?.id;
    assert.ok(extId, 'Extensions.loadUnpacked did not return extension id');
    console.log('[e2e] loaded ext:', extId);

    // Poll briefly for VECTRA's own MV3 service worker target (ignore Chrome built-in workers)
    let targets = [];
    let swTarget = null;
    for (let attempt = 0; attempt < 25; attempt++) {
      targets = await waitForJson(`http://127.0.0.1:${port}/json/list`);
      swTarget = targets.find(
        (t) => t.type === 'service_worker' && t.url.startsWith(`chrome-extension://${extId}/`)
      );
      if (swTarget) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    if (!swTarget) {
      throw new Error(
        `VECTRA service worker (${extId}) did not load. Targets: ${JSON.stringify(targets.map((t) => ({ type: t.type, url: t.url })))}`
      );
    }

    const pageTarget = targets.find((t) => t.type === 'page' && t.url.startsWith(url));
    assert.ok(pageTarget, 'Fixture page target missing');

    const swCdp = new CdpClient(swTarget.webSocketDebuggerUrl);
    const pageCdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    console.log('[e2e] connected to sw + page; syncing overlay state...');

    // Warm up the newly-loaded MV3 service worker CDP context so the first async eval never stalls.
    for (let i = 0; i < 10; i++) {
      try {
        const pong = await swCdp.eval('typeof chrome !== "undefined" && Boolean(chrome.tabs)', 3_000);
        if (pong === true) break;
      } catch {
        await new Promise((r) => setTimeout(r, 200));
      }
    }

    // 1. Ensure content script is ready and open overlay Mini Chat through the real background service worker
    await swCdp.eval(`
      (async () => {
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        const tab = tabs[0];
        let ready = false;
        for (let i = 0; i < 15; i++) {
          try {
            const res = await chrome.tabs.sendMessage(tab.id, { type: 'VECTRA_PING_CONTENT' });
            if (res?.ok) { ready = true; break; }
          } catch {}
          await new Promise((r) => setTimeout(r, 150));
        }
        if (!ready) {
          await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
          await new Promise((r) => setTimeout(r, 150));
        }
        await chrome.tabs.sendMessage(tab.id, { type: 'CONTENT_SET_OVERLAY', visible: true });
        await chrome.tabs.sendMessage(tab.id, {
          type: 'CONTENT_STATE_SYNC',
          state: {
            status: 'listening',
            mode: 'drive',
            activeTabId: tab.id,
            activeUrl: tab.url,
            caption: 'Ready',
            interimTranscript: '',
            pendingConfirm: null,
            step: 0,
            maxSteps: 10,
            planSteps: [],
            overlayVisible: true,
            lastError: null,
            isVoiceActive: true,
            isSpeaking: false,
            ttsEnabled: false,
            annotationsCount: 0,
            activeProvider: 'gemini',
            activeModel: 'gemini-3.5-flash-lite',
            transcript: [
              { id: 'm1', role: 'assistant', text: '### Heading\\n* **Brand:** Apple\\n\`\`\`js\\nconst x = 1;\\n\`\`\`\\n| Col A | Col B |\\n| --- | --- |\\n| Intro | 100% |\\n[bad](javascript:alert(1))', timestamp: Date.now() },
              { id: 'm2', role: 'action', status: 'error', text: 'Target <button> is not editable', timestamp: Date.now() }
            ]
          }
        });
        await chrome.tabs.sendMessage(tab.id, { type: 'CONTENT_FOCUS_INPUT' });
      })()
    `);
    await new Promise((r) => setTimeout(r, 250));

    // 2. Verify safe Markdown + Fix link + host key hijack isolation + Send stays usable while Listening!
    const checks = await pageCdp.eval(`
      (() => {
        const host = document.getElementById('vectra-overlay-root');
        const sr = host?.shadowRoot;
        const chat = sr?.getElementById('surface');
        const input = sr?.getElementById('chatInput');
        if (!sr || !chat || !input) return { ok: false, reason: 'missing overlay nodes' };

        const sendBtnTypeWhileListening = sr.getElementById('chatActionBtn')?.getAttribute('type');

        // Simulate typing '/' and 'k' inside Mini Chat — host page listener must NOT see them
        input.focus();
        input.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true, composed: true }));
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true, composed: true }));
        const hijackCount = Number(document.getElementById('hijackCount')?.textContent || '0');

        const mdH = sr.querySelector('.md-h3')?.textContent?.trim();
        const mdStrong = sr.querySelector('.md-rich strong')?.textContent?.trim();
        const mdCode = sr.querySelector('.md-pre code')?.textContent?.trim();
        const hasTable = Boolean(sr.querySelector('.md-table tbody td'));
        const hasSharePill = Boolean(sr.querySelector('.share-tab-pill'));
        const sharePillText = sr.querySelector('.share-tab-pill span')?.textContent?.trim();
        const hasSkillItem = Boolean(sr.getElementById('dockMenuSkillBtn'));
        const badLinks = sr.querySelectorAll('a[href^="javascript:"]').length;
        const fixBtn = Boolean(sr.querySelector('.msg-fix-link'));

        // Drag Mini Chat repeatedly across the viewport and verify it never sticks at (0,0)
        const anchor = sr.getElementById('anchor');
        const head = sr.querySelector('.chat-head');
        const vw = document.documentElement.clientWidth || window.innerWidth;
        const vh = document.documentElement.clientHeight || window.innerHeight;
        const dragBy = (dx, dy) => {
          const r = head.getBoundingClientRect();
          const sx = r.left + 40;
          const sy = r.top + r.height / 2;
          head.dispatchEvent(new MouseEvent('mousedown', { button: 0, buttons: 1, clientX: sx, clientY: sy, bubbles: true, cancelable: true, composed: true }));
          window.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: sx + dx, clientY: sy + dy, bubbles: true }));
          window.dispatchEvent(new MouseEvent('mouseup', { button: 0, buttons: 0, clientX: sx + dx, clientY: sy + dy, bubbles: true }));
          return anchor.getBoundingClientRect();
        };
        const r0 = anchor.getBoundingClientRect();
        const r1 = dragBy(-300, -180);
        const r2 = dragBy(120, 60);
        const rClamp = dragBy(2000, -2000);
        head.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, composed: true }));
        const rReset = anchor.getBoundingClientRect();
        const dragStats = {
          vw,
          vh,
          r0: { left: Math.round(r0.left), top: Math.round(r0.top) },
          r1: { left: Math.round(r1.left), top: Math.round(r1.top) },
          r2: { left: Math.round(r2.left), top: Math.round(r2.top) },
          rClamp: {
            left: Math.round(rClamp.left),
            top: Math.round(rClamp.top),
            right: Math.round(rClamp.right),
            bottom: Math.round(rClamp.bottom),
          },
          rReset: { left: Math.round(rReset.left), top: Math.round(rReset.top) },
        };

        // Open Action Live floating panel and check geometry ABOVE Mini Chat (zero overlap!)
        sr.getElementById('dockActionBtn')?.click();
        const hasControlBtn = Boolean(sr.getElementById('actionPopControlBtn'));
        const hasMirrorBtn = Boolean(sr.getElementById('actionPopMirrorBtn'));
        const actionPop = sr.getElementById('actionPop');
        const actionRect = actionPop?.getBoundingClientRect();
        const chatRect = chat.getBoundingClientRect();
        const videoWrap = actionPop?.querySelector('.dock-video-wrap');
        const vRect = videoWrap?.getBoundingClientRect();

        // Minimize while Action Live stays open — verify zero overlap with Notch/Orb!
        sr.getElementById('minBtn')?.click();
        const dockRowRect = sr.getElementById('dockRow')?.getBoundingClientRect();
        const minActionRect = actionPop?.getBoundingClientRect();

        return {
          ok: true,
          sendBtnTypeWhileListening,
          hijackCount,
          mdH,
          mdStrong,
          mdCode,
          hasTable,
          hasSharePill,
          sharePillText,
          hasSkillItem,
          badLinks,
          fixBtn,
          hasControlBtn,
          hasMirrorBtn,
          dragStats,
          aboveChat: actionRect && chatRect ? actionRect.bottom <= chatRect.top + 1 : false,
          videoAspect: vRect && vRect.height > 0 ? Number((vRect.width / vRect.height).toFixed(2)) : 0,
          minSeparated:
            minActionRect && dockRowRect
              ? minActionRect.bottom <= dockRowRect.top + 1 || minActionRect.top >= dockRowRect.bottom - 1
              : false,
        };
      })()
    `);

    assert.equal(checks.ok, true, checks.reason);
    assert.equal(checks.sendBtnTypeWhileListening, 'submit', 'Send button turned into Stop while mic is merely listening');
    assert.equal(checks.hijackCount, 0, 'Host page hijacked keys typed inside Mini Chat');
    assert.equal(checks.mdH, 'Heading');
    assert.equal(checks.mdStrong, 'Brand:');
    assert.equal(checks.mdCode, 'const x = 1;');
    assert.equal(checks.hasTable, true, 'Missing rendered Markdown table');
    assert.equal(checks.hasSharePill, true, 'Missing Sharing tab context pill');
    assert.equal(checks.sharePillText, "Sharing 'VECTRA E2E Fixture'", 'Share pill showed stale title instead of live document.title');
    assert.equal(checks.hasSkillItem, true, 'Missing Add skill (SKILL.md) option in + menu');
    assert.equal(checks.badLinks, 0, 'Unsafe javascript: link slipped through Markdown renderer');
    assert.equal(checks.fixBtn, true, 'Missing inline Fix button on failed action bubble');
    assert.equal(checks.hasControlBtn, true, 'Missing Control button inside Action Live camera card');
    assert.equal(checks.hasMirrorBtn, false, 'Mirror button should be replaced by Control button');
    assert.ok(
      Math.abs((checks.dragStats.r1.left - checks.dragStats.r0.left) - (-300)) <= 4 &&
        Math.abs((checks.dragStats.r1.top - checks.dragStats.r0.top) - (-180)) <= 4,
      `First Mini Chat drag failed (stuck?): ${JSON.stringify(checks.dragStats)}`
    );
    assert.ok(
      Math.abs((checks.dragStats.r2.left - checks.dragStats.r1.left) - 120) <= 4 &&
        Math.abs((checks.dragStats.r2.top - checks.dragStats.r1.top) - 60) <= 4,
      `Second Mini Chat drag failed (stuck?): ${JSON.stringify(checks.dragStats)}`
    );
    assert.ok(
      checks.dragStats.rClamp.left >= 8 &&
        checks.dragStats.rClamp.top >= 8 &&
        checks.dragStats.rClamp.right <= checks.dragStats.vw - 7 &&
        checks.dragStats.rClamp.bottom <= checks.dragStats.vh - 7,
      `Mini Chat escaped viewport bounds: ${JSON.stringify(checks.dragStats)}`
    );
    assert.ok(
      Math.abs(checks.dragStats.rReset.left - checks.dragStats.r0.left) <= 2 &&
        Math.abs(checks.dragStats.rReset.top - checks.dragStats.r0.top) <= 2,
      `Double-click reset did not return Mini Chat to dock: ${JSON.stringify(checks.dragStats)}`
    );
    assert.equal(checks.aboveChat, true, 'Action Live camera overlapped or sat inside Mini Chat');
    assert.ok(checks.videoAspect >= 1.1 && checks.videoAspect <= 1.65, `Unexpected camera aspect: ${checks.videoAspect}`);
    assert.equal(checks.minSeparated, true, 'Minimized Notch/Orb overlapped Action Live camera panel');

    console.log('E2E smoke checks PASSED:', checks);
    swCdp.close();
    pageCdp.close();
    browserCdp.close();
  } finally {
    const exited = new Promise((resolve) => proc.once('exit', resolve));
    proc.kill('SIGKILL');
    await Promise.race([exited, new Promise((r) => setTimeout(r, 1500))]);
    server.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
    } catch {
      // Chrome temp dir cleanup best-effort
    }
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('E2E smoke FAILED:', err);
  process.exit(1);
});
