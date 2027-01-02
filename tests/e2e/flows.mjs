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

function startMultiSiteServer() {
  const youtubeHtml = `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>BGMI Stream - YouTube</title></head>
  <body style="margin:0;background:#0f0f0f;color:#fff;font-family:sans-serif;height:1400px;">
    <div id="masthead-container" style="height:56px;background:#111;">YouTube Masthead</div>
    <div id="movie_player" class="html5-video-player" style="position:relative;width:854px;height:480px;background:#000;">
      <div class="html5-video-container" style="width:100%;height:100%;">
        <video style="width:100%;height:100%;background:#182030;"></video>
      </div>
      <button class="ytp-fullscreen-button" aria-label="Full screen (f)" style="position:absolute;right:12px;bottom:12px;">FS</button>
    </div>
    <div id="below" style="padding:20px;">
      <div id="comments" style="margin-top:160px;">
        <span id="decoyOne">1</span>
      </div>
    </div>
  </body>
</html>`;

  const gmailHtml = `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>Inbox (12) - Gmail</title></head>
  <body style="margin:0;padding:24px;background:#f6f8fc;font-family:sans-serif;">
    <div role="button" id="composeBtn" tabindex="0" style="display:inline-block;padding:12px 20px;background:#c2e7ff;border-radius:16px;cursor:pointer;">Compose</div>
    <div id="composeDialog" style="display:none;margin-top:20px;padding:16px;background:#fff;border:1px solid #ddd;border-radius:12px;width:440px;">
      <input aria-label="To recipients" placeholder="To" style="width:100%;padding:8px;margin-bottom:8px;" />
      <input aria-label="Subject" placeholder="Subject" style="width:100%;padding:8px;margin-bottom:8px;" />
      <div contenteditable="true" aria-label="Message Body" role="textbox" style="min-height:120px;border:1px solid #ccc;padding:8px;"></div>
      <div role="button" class="aoO" id="sendBtn" aria-label="Send &#x202a;(⌘Enter)&#x202c;" tabindex="0" style="margin-top:10px;display:inline-block;padding:8px 16px;background:#0b57d0;color:#fff;border-radius:20px;cursor:pointer;">Send</div>
    </div>
    <script>
      window.__sentClicked = false;
      document.getElementById('composeBtn').addEventListener('click', () => {
        document.getElementById('composeDialog').style.display = 'block';
      });
      document.getElementById('sendBtn').addEventListener('click', () => {
        window.__sentClicked = true;
      });
    </script>
  </body>
</html>`;

  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.url?.startsWith('/gmail') ? gmailHtml : youtubeHtml);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        ytUrl: `http://127.0.0.1:${addr.port}/youtube`,
        gmailUrl: `http://127.0.0.1:${addr.port}/gmail`,
      });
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

async function ensureContentReady(swCdp) {
  await swCdp.eval(`
    (async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      for (let i = 0; i < 15; i++) {
        try {
          const r = await chrome.tabs.sendMessage(tab.id, { type: 'VECTRA_PING_CONTENT' });
          if (r?.ok) return tab.id;
        } catch {}
        await new Promise((r) => setTimeout(r, 150));
      }
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
      await new Promise((r) => setTimeout(r, 200));
      return tab.id;
    })()
  `);
}

async function main() {
  // 0. Verify bundled MediaPipe local assets & CSP for 0-API-call gesture control
  const manifest = JSON.parse(fs.readFileSync(path.join(distDir, 'manifest.json'), 'utf8'));
  assert.ok(
    manifest.content_security_policy?.extension_pages?.includes("'wasm-unsafe-eval'"),
    'manifest CSP must allow wasm-unsafe-eval for local MediaPipe'
  );
  for (const rel of [
    'mediapipe/vision_wasm_internal.js',
    'mediapipe/vision_wasm_internal.wasm',
    'mediapipe/gesture_recognizer.task',
  ]) {
    assert.ok(fs.existsSync(path.join(distDir, rel)), `Missing bundled asset dist/${rel}`);
  }

  const { server, ytUrl, gmailUrl } = await startMultiSiteServer();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectra-e2e-flows-'));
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
      ytUrl,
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

  try {
    const ver = await waitForJson(`http://127.0.0.1:${port}/json/version`);
    const browserCdp = new CdpClient(ver.webSocketDebuggerUrl);
    const loaded = await browserCdp.send('Extensions.loadUnpacked', { path: distDir });
    const extId = loaded?.id;
    assert.ok(extId, 'Extensions.loadUnpacked did not return extension id');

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
    assert.ok(swTarget, 'VECTRA service worker did not start');
    const ytTarget = targets.find((t) => t.type === 'page' && t.url.startsWith(ytUrl));
    assert.ok(ytTarget, 'YouTube fixture page missing');

    const swCdp = new CdpClient(swTarget.webSocketDebuggerUrl);
    const pageCdp = new CdpClient(ytTarget.webSocketDebuggerUrl);

    for (let i = 0; i < 10; i++) {
      try {
        const pong = await swCdp.eval('typeof chrome !== "undefined" && Boolean(chrome.tabs)', 3_000);
        if (pong === true) break;
      } catch {
        await new Promise((r) => setTimeout(r, 200));
      }
    }

    // 1. Flow A: YouTube edge-to-edge fullscreen + in-video HUD marking (ignores decoy DOM "1")
    await ensureContentReady(swCdp);
    const ytRes = await swCdp.eval(`
      (async () => {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        const enterFs = await chrome.tabs.sendMessage(tab.id, {
          type: 'CONTENT_EXEC_ACTION',
          mode: 'drive',
          action: { type: 'press', key: 'f' }
        });
        const hl = await chrome.tabs.sendMessage(tab.id, {
          type: 'CONTENT_EXEC_ACTION',
          mode: 'guide',
          action: { type: 'highlight', x: 820, y: 120, width: 80, height: 60, label: '1', style: 'circle', detail: 'Eliminations: 1' }
        });
        const arr = await chrome.tabs.sendMessage(tab.id, {
          type: 'CONTENT_EXEC_ACTION',
          mode: 'guide',
          action: { type: 'arrow', x: 840, y: 140, label: 'Elimination: 1' }
        });
        return { enterFs, hl, arr };
      })()
    `);
    assert.equal(ytRes.enterFs?.ok, true, `Fullscreen enter failed: ${JSON.stringify(ytRes.enterFs)}`);
    assert.ok(ytRes.enterFs?.message?.includes('vectra-fs:on'));
    assert.equal(ytRes.hl?.ok, true, `In-video highlight failed: ${JSON.stringify(ytRes.hl)}`);
    assert.equal(ytRes.arr?.ok, true, `In-video arrow failed: ${JSON.stringify(ytRes.arr)}`);

    const ytDom = await pageCdp.eval(`
      (() => {
        const fsStyle = Boolean(document.getElementById('vectra-video-fs-style'));
        const player = document.getElementById('movie_player');
        const pr = player?.getBoundingClientRect();
        const mastheadDisplay = getComputedStyle(document.getElementById('masthead-container')).display;
        const annRoot = document.getElementById('vectra-annotations-root');
        const boxes = annRoot?.shadowRoot
          ? Array.from(annRoot.shadowRoot.querySelectorAll('.highlight')).map((el) => {
              const r = el.getBoundingClientRect();
              return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
            }).filter((b) => b.w > 10 && b.h > 10 && b.w < 400)
          : [];
        const hitTopRightVideo = boxes.some((b) => b.x > window.innerWidth * 0.5 && b.y < window.innerHeight * 0.4);
        return {
          fsStyle,
          fullW: pr ? pr.width >= window.innerWidth * 0.95 : false,
          fullH: pr ? pr.height >= window.innerHeight * 0.95 : false,
          mastheadDisplay,
          hitTopRightVideo,
          boxCount: boxes.length,
        };
      })()
    `);
    assert.equal(ytDom.fsStyle, true, 'Missing #vectra-video-fs-style');
    assert.equal(ytDom.fullW, true, 'Player did not expand to full width');
    assert.equal(ytDom.fullH, true, 'Player did not expand to full height');
    assert.equal(ytDom.mastheadDisplay, 'none', 'YouTube masthead stayed visible in fullscreen');
    assert.equal(ytDom.hitTopRightVideo, true, `Highlight did not land in top-right video HUD (${JSON.stringify(ytDom)})`);

    // Exit fullscreen cleanly + test duplicate overlay singleton + Tab Shield pill
    const exitAndShield = await swCdp.eval(`
      (async () => {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        const exitFs = await chrome.tabs.sendMessage(tab.id, {
          type: 'CONTENT_EXEC_ACTION',
          mode: 'drive',
          action: { type: 'press', key: 'Escape' }
        });
        await chrome.tabs.sendMessage(tab.id, { type: 'CONTENT_SET_OVERLAY', visible: true });
        await chrome.tabs.sendMessage(tab.id, {
          type: 'CONTENT_STATE_SYNC',
          state: {
            status: 'idle', mode: 'drive', activeTabId: tab.id, activeUrl: tab.url,
            caption: 'Ready', interimTranscript: '', pendingConfirm: null, step: 0, maxSteps: 0,
            planSteps: [], overlayVisible: true, lastError: null, isVoiceActive: false,
            isSpeaking: false, ttsEnabled: false, annotationsCount: 0, activeProvider: 'gemini',
            activeModel: 'gemini-3.5-flash-lite', activeTabProtected: true, transcript: []
          }
        });
        await chrome.tabs.sendMessage(tab.id, { type: 'CONTENT_FOCUS_INPUT' });
        return exitFs;
      })()
    `);
    assert.equal(exitAndShield?.ok, true);
    const shieldDom = await pageCdp.eval(`
      (() => ({
        fsStyleStillPresent: Boolean(document.getElementById('vectra-video-fs-style')),
        overlayCount: document.querySelectorAll('#vectra-overlay-root').length,
        shieldPill: document.getElementById('vectra-overlay-root')?.shadowRoot?.querySelector('.share-tab-pill.shielded span')?.textContent?.trim(),
      }))()
    `);
    assert.equal(shieldDom.fsStyleStillPresent, false, 'Escape did not clear video fullscreen style');
    assert.equal(shieldDom.overlayCount, 1, 'Expected strictly 1 overlay root');
    assert.ok(shieldDom.shieldPill?.includes('Tab protected'), `Unexpected shield pill: ${shieldDom.shieldPill}`);

    // 2. Flow B: Gmail instant 0-token compose + send adapter (works identically on fresh computers!)
    await pageCdp.send('Page.navigate', { url: gmailUrl });
    await new Promise((r) => setTimeout(r, 450));
    await ensureContentReady(swCdp);
    const gmailFastRes = await swCdp.eval(`
      (async () => {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        const t0 = Date.now();
        const fill = await chrome.tabs.sendMessage(tab.id, {
          type: 'CONTENT_GMAIL_COMPOSE',
          to: 'manager@example.com',
          subject: 'Status Update',
          body: 'Completed the work.',
        });
        const fillMs = Date.now() - t0;
        const send = await chrome.tabs.sendMessage(tab.id, { type: 'CONTENT_GMAIL_SEND' });
        return { fill, fillMs, send };
      })()
    `);
    assert.equal(gmailFastRes.fill?.ok, true, `Fast Gmail compose failed: ${JSON.stringify(gmailFastRes.fill)}`);
    assert.equal(gmailFastRes.send?.ok, true, `Fast Gmail send failed: ${JSON.stringify(gmailFastRes.send)}`);
    assert.ok(gmailFastRes.fillMs < 2500, `Fast Gmail compose too slow: ${gmailFastRes.fillMs}ms`);

    const gmailVals = await pageCdp.eval(`
      (() => ({
        to: document.querySelector('input[aria-label="To recipients"]')?.value,
        subject: document.querySelector('input[aria-label="Subject"]')?.value,
        body: document.querySelector('div[aria-label="Message Body"]')?.textContent?.trim(),
        sentClicked: Boolean(window.__sentClicked),
      }))()
    `);
    assert.deepEqual(gmailVals, {
      to: 'manager@example.com',
      subject: 'Status Update',
      body: 'Completed the work.',
      sentClicked: true,
    });

    console.log('E2E multi-site flows PASSED:', {
      mediapipeAssets: true,
      ytDom,
      shieldDom,
      gmailVals,
      gmailFastMs: gmailFastRes.fillMs,
    });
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
      // best-effort cleanup
    }
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('E2E multi-site flows FAILED:', err);
  process.exit(1);
});
