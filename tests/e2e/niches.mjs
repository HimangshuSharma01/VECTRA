import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

/**
 * Real-Chrome 106-niche website compatibility runner for VECTRA.
 * Loads the built dist/ extension in fresh temporary Chrome profiles (chunked to keep
 * WebGL/heavy editor renderers clean) and tests safe real-human interactions across
 * every public niche in src/shared/universal-web.ts:
 *   - Page reachability & anti-bot / consent gate detection (NEVER bypassed)
 *   - VECTRA content.js injection & VECTRA_PING_CONTENT
 *   - CONTENT_SNAPSHOT extraction & interactive element count + latency
 *   - Safe interaction probe (canvas check, editor focus, search type, or scroll)
 */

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
  console.error('Chrome/Chromium binary not found.');
  process.exit(1);
}

const distDir = path.resolve(process.cwd(), 'dist');
if (!fs.existsSync(path.join(distDir, 'manifest.json'))) {
  console.error('dist/manifest.json missing — run npm run build first.');
  process.exit(1);
}

const bundled = esbuild.buildSync({
  entryPoints: [path.resolve(process.cwd(), 'src/shared/universal-web.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  write: false,
});
const mod = { exports: {} };
new Function('exports', 'require', 'module', bundled.outputFiles[0].text)(mod.exports, () => ({}), mod);
const ALL_NICHES = mod.exports.WEB_NICHES;
const limit = Number(process.env.NICHE_LIMIT || 0);
const NICHES = limit > 0 ? ALL_NICHES.slice(0, limit) : ALL_NICHES;
const CONCURRENCY = Math.max(1, Math.min(4, Number(process.env.NICHE_CONCURRENCY || 3)));
const CHUNK_SIZE = Math.max(4, Number(process.env.NICHE_CHUNK || 22));
const REPORT_PATH =
  process.env.REPORT_PATH || path.resolve(os.tmpdir(), 'vectra-niche-report-106.json');

async function waitForJson(url, timeoutMs = 15_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
    } catch {}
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
          for (const [, p] of this.pending) p.reject(new Error('CDP closed'));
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
      let off = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        len = Number(this.buf.readBigUInt64BE(2));
        off = 10;
      }
      if (this.buf.length < off + len) return;
      const payload = this.buf.subarray(off, off + len);
      this.buf = this.buf.subarray(off + len);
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
  async send(method, params = {}, timeoutMs = 20_000) {
    await this.ready;
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const tm = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout ${method} (${timeoutMs}ms)`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(tm);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(tm);
          reject(e);
        },
      });
      this.sendFrame(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression, timeoutMs = 22_000) {
    const res = await this.send(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true },
      timeoutMs
    );
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.text || 'Eval exception');
    return res.result?.value;
  }
  close() {
    try {
      this.socket?.end();
    } catch {}
  }
}

async function startChromeAndExt() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectra-niches-'));
  const proc = spawn(
    chromeBin,
    [
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--window-size=1280,820',
      `--user-data-dir=${userDataDir}`,
      '--enable-unsafe-extension-debugging',
      '--remote-debugging-port=0',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );

  let port = null;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Chrome DevTools port timeout')), 15_000);
    proc.stderr.on('data', (chunk) => {
      const m = String(chunk).match(/ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (m?.[1]) {
        port = Number(m[1]);
        clearTimeout(timer);
        resolve();
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early (${code})`));
    });
  });

  const ver = await waitForJson(`http://127.0.0.1:${port}/json/version`);
  const browserCdp = new CdpClient(ver.webSocketDebuggerUrl);
  const loaded = await browserCdp.send('Extensions.loadUnpacked', { path: distDir });
  const extId = loaded?.id;
  assert.ok(extId, 'Extension failed to load');

  let swCdp = null;
  let warmed = false;
  for (let attempt = 0; attempt < 8; attempt++) {
    const targets = await waitForJson(`http://127.0.0.1:${port}/json/list`);
    const swTarget = targets.find(
      (t) => t.type === 'service_worker' && t.url.startsWith(`chrome-extension://${extId}/`)
    );
    if (swTarget) {
      swCdp?.close();
      swCdp = new CdpClient(swTarget.webSocketDebuggerUrl);
      try {
        const pong = await swCdp.eval('1+1', 4500);
        if (pong === 2) {
          warmed = true;
          break;
        }
      } catch {
        // retry on fresh target
      }
    }
    await new Promise((r) => setTimeout(r, 450));
  }
  if (!warmed) {
    browserCdp.close();
    swCdp?.close();
    proc.kill('SIGKILL');
    throw new Error('MV3 service worker failed warm-up');
  }

  return { proc, userDataDir, browserCdp, swCdp };
}

async function stopChrome(session) {
  if (!session) return;
  session.swCdp?.close();
  session.browserCdp?.close();
  const exited = new Promise((resolve) => session.proc.once('exit', resolve));
  session.proc.kill('SIGKILL');
  await Promise.race([exited, new Promise((r) => setTimeout(r, 1500))]);
  try {
    fs.rmSync(session.userDataDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
  } catch {}
}

async function probeSite(swCdp, entry) {
  const t0 = Date.now();
  try {
    const res = await swCdp.eval(
      `(async () => {
        const race = (p, ms, fb) => Promise.race([p, new Promise(r => setTimeout(() => r(fb), ms))]);
        const tab = await chrome.tabs.create({ url: ${JSON.stringify(entry.url)}, active: false });
        const tid = tab.id;
        try {
          const start = Date.now();
          let cur = tab;
          while (Date.now() - start < 7500) {
            try {
              cur = await chrome.tabs.get(tid);
              if (cur.status === 'complete' && cur.url && !cur.url.startsWith('about:')) break;
            } catch { break; }
            await new Promise(r => setTimeout(r, 300));
          }
          await new Promise(r => setTimeout(r, 1000));
          const finalUrl = cur.url || '';
          if (/^chrome-error:|^chrome:/i.test(finalUrl)) {
            return { status: 'UNREACHABLE', detail: 'Browser error page', url: finalUrl };
          }
          let pinged = false;
          for (let i = 0; i < 6; i++) {
            try {
              const pr = await race(chrome.tabs.sendMessage(tid, { type: 'VECTRA_PING_CONTENT' }), 1500, null);
              if (pr?.ok) { pinged = true; break; }
            } catch {}
            if (i === 2) {
              try { await race(chrome.scripting.executeScript({ target: { tabId: tid }, files: ['content.js'] }), 2500, null); } catch {}
            }
            await new Promise(r => setTimeout(r, 250));
          }
          if (!pinged) return { status: 'TIMEOUT', detail: 'Content script ping timeout', url: finalUrl };

          const s0 = performance.now();
          const snap = await race(
            chrome.tabs.sendMessage(tid, { type: 'CONTENT_SNAPSHOT', maskPasswords: true, customSelectors: [] }),
            7000,
            { __timeout: true }
          );
          const snapMs = Math.round(performance.now() - s0);
          if (!snap || snap.__timeout) return { status: 'TIMEOUT', detail: 'CONTENT_SNAPSHOT >7s', url: finalUrl };

          const hay = ((snap.title || '') + ' ' + (snap.pageTextExcerpt || '')).toLowerCase();
          if (
            hay.includes('just a moment...') ||
            hay.includes('verify you are human') ||
            hay.includes('checking your browser') ||
            hay.includes('unusual traffic') ||
            hay.includes('attention required! | cloudflare') ||
            hay.includes('access denied') ||
            hay.includes('before you continue to youtube')
          ) {
            return { status: 'BLOCKED', detail: 'Anti-bot/consent gate (not bypassed)', title: snap.title, snapMs, elements: snap.elements?.length || 0 };
          }

          const els = snap.elements || [];
          let probe = 'snapshot-only';
          const mode = ${JSON.stringify(entry.safeProbe)};
          if (mode === 'search') {
            const target = els.find(e =>
              (e.tag === 'input' || e.role === 'searchbox' || e.role === 'combobox') &&
              !e.sensitive &&
              /(search|query|find|filter|look up)/i.test((e.placeholder || '') + ' ' + (e.ariaLabel || '') + ' ' + (e.name || '') + ' ' + (e.type || ''))
            );
            if (target) {
              const r = await race(chrome.tabs.sendMessage(tid, {
                type: 'CONTENT_EXEC_ACTION',
                action: { type: 'type', id: target.id, text: 'vectra test', clear: true, pressEnter: false },
              }), 3500, { ok: false, message: 'timeout' });
              probe = r?.ok ? 'typed search ok' : ('type: ' + (r?.message || 'fail'));
            } else {
              const r = await race(chrome.tabs.sendMessage(tid, {
                type: 'CONTENT_EXEC_ACTION',
                action: { type: 'scroll', direction: 'down', amount: 300 },
              }), 3000, { ok: false });
              probe = r?.ok ? 'scroll fallback ok' : 'no search input';
            }
          } else if (mode === 'editor') {
            const ed = els.find(e => !e.sensitive && (e.role === 'code_editor' || e.editable || e.tag === 'textarea'));
            if (ed) {
              const r = await race(chrome.tabs.sendMessage(tid, {
                type: 'CONTENT_EXEC_ACTION',
                action: { type: 'click', id: ed.id },
              }), 3000, { ok: false });
              probe = r?.ok ? ('editor focus ok (' + (ed.role || ed.tag) + ')') : 'editor focus failed';
            } else {
              const r = await race(chrome.tabs.sendMessage(tid, {
                type: 'CONTENT_EXEC_ACTION',
                action: { type: 'scroll', direction: 'down', amount: 250 },
              }), 3000, { ok: false });
              probe = r?.ok ? 'scroll fallback ok' : 'no editor found';
            }
          } else if (mode === 'canvas') {
            const info = await race(chrome.scripting.executeScript({
              target: { tabId: tid },
              func: () => {
                const c = Array.from(document.querySelectorAll('canvas'));
                const big = c.find(x => x.getBoundingClientRect().width >= 150 && x.getBoundingClientRect().height >= 120);
                return big ? { found: true, w: Math.round(big.getBoundingClientRect().width), h: Math.round(big.getBoundingClientRect().height) } : { found: false, count: c.length };
              },
            }), 3000, null);
            const cInfo = info?.[0]?.result;
            probe = cInfo?.found ? ('canvas ' + cInfo.w + 'x' + cInfo.h) : 'canvas pending/gated';
          } else {
            const r = await race(chrome.tabs.sendMessage(tid, {
              type: 'CONTENT_EXEC_ACTION',
              action: { type: 'scroll', direction: 'down', amount: 350 },
            }), 3000, { ok: false });
            probe = r?.ok ? 'scroll ok' : ('scroll: ' + (r?.message || 'fail'));
          }

          return {
            status: 'PASS',
            title: (snap.title || '').slice(0, 60),
            elements: els.length,
            snapMs,
            probe,
            url: finalUrl,
          };
        } finally {
          try { await chrome.tabs.remove(tid); } catch {}
        }
      })()`,
      22_000
    );
    return {
      id: entry.id,
      niche: entry.niche,
      category: entry.category,
      name: entry.name,
      url: entry.url,
      archetype: entry.archetype,
      status: res.status,
      elements: res.elements ?? 0,
      snapMs: res.snapMs ?? 0,
      probe: res.probe ?? res.detail ?? '',
      title: res.title ?? '',
      totalMs: Date.now() - t0,
    };
  } catch (err) {
    return {
      id: entry.id,
      niche: entry.niche,
      category: entry.category,
      name: entry.name,
      url: entry.url,
      archetype: entry.archetype,
      status: 'FAIL',
      elements: 0,
      snapMs: 0,
      probe: err.message,
      title: '',
      totalMs: Date.now() - t0,
    };
  }
}

async function main() {
  console.log(`Testing ${NICHES.length} live niches (chunk=${CHUNK_SIZE}, concurrency=${CONCURRENCY})...\n`);
  const report = [];

  for (let c = 0; c < NICHES.length; c += CHUNK_SIZE) {
    const chunk = NICHES.slice(c, c + CHUNK_SIZE);
    let session = null;
    try {
      session = await startChromeAndExt();
    } catch {
      session = await startChromeAndExt();
    }
    try {
      for (let i = 0; i < chunk.length; i += CONCURRENCY) {
        const batch = chunk.slice(i, i + CONCURRENCY);
        const batchRes = await Promise.all(batch.map((e) => probeSite(session.swCdp, e)));
        for (const item of batchRes) {
          report.push(item);
          const tag = `[${item.status}]`.padEnd(13);
          console.log(
            `${String(item.id).padStart(3)}/${NICHES.length} ${tag} ${item.name.padEnd(24)} | ${String(item.elements).padStart(3)} els | ${String(item.snapMs).padStart(4)}ms | ${item.probe}`
          );
        }
      }
    } finally {
      await stopChrome(session);
    }
  }

  report.sort((a, b) => a.id - b.id);
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));

  const counts = report.reduce((acc, r) => {
    acc[r.status] = (acc[r.status] || 0) + 1;
    return acc;
  }, {});
  const snaps = report.filter((r) => r.snapMs > 0);
  const avgSnap = snaps.length ? Math.round(snaps.reduce((s, r) => s + r.snapMs, 0) / snaps.length) : 0;

  console.log('\n=== 106-NICHE LIVE CHROME REPORT ===');
  console.log(`Counts: ${JSON.stringify(counts)}`);
  console.log(`Avg snapshot latency: ${avgSnap}ms`);
  console.log(`Full JSON report: ${REPORT_PATH}`);
  process.exit(0);
}

main().catch((err) => {
  console.error('Niche runner crashed:', err);
  process.exit(1);
});
