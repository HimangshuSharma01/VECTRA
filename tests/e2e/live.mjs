import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

/**
 * Live hosted-site & real Gemini API verification suite for VECTRA.
 *
 * Run public live-site checks (no API key needed):
 *   npm run test:live
 *
 * Run WITH real Gemini API checks (including Live WebSocket handshake):
 *   GEMINI_API_KEY="AIza..." npm run test:live
 *
 * Notes:
 * - Uses a fresh temporary Chrome profile (never touches personal cookies/accounts).
 * - Auth-walled sites (Gmail, Google Docs) are reported as SKIPPED.
 * - Any CAPTCHA / Cloudflare / anti-bot challenge is reported as BLOCKED and never bypassed.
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
const distDir = path.resolve(process.cwd(), 'dist');
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
const OPENAI_API_KEY = (process.env.OPENAI_API_KEY || '').trim();
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';

const results = [];
function record(name, status, detail = '') {
  results.push({ name, status, detail });
  const tag = `[${status.toUpperCase()}]`.padEnd(10);
  console.log(`${tag} ${name}${detail ? ` — ${detail}` : ''}`);
}

async function waitForJson(url, timeoutMs = 15_000) {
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
  async send(method, params = {}, timeoutMs = 30_000) {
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
  async eval(expression, timeoutMs = 30_000) {
    const res = await this.send(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true },
      timeoutMs
    );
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

function detectAntiBotGate(info) {
  const hay = `${info?.title || ''}\n${info?.text || ''}`.toLowerCase();
  return (
    hay.includes('just a moment...') ||
    hay.includes('verify you are human') ||
    hay.includes('checking your browser') ||
    hay.includes('unusual traffic') ||
    hay.includes('captcha') ||
    hay.includes('before you continue to youtube') ||
    hay.includes('sign in to confirm you')
  );
}

async function waitForTabReady(swCdp, tabId, timeoutMs = 25_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const st = await swCdp.eval(`
        (async () => {
          const t = await chrome.tabs.get(${tabId});
          return { status: t.status, url: t.url || '', title: t.title || '' };
        })()
      `);
      if (st?.status === 'complete' && st.url && !st.url.startsWith('about:')) {
        return st;
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  throw new Error(`Timed out waiting for tab ${tabId} to finish loading`);
}

async function ensureContentReady(swCdp, tabId) {
  await swCdp.eval(`
    (async () => {
      for (let i = 0; i < 20; i++) {
        try {
          const r = await chrome.tabs.sendMessage(${tabId}, { type: 'VECTRA_PING_CONTENT' });
          if (r?.ok) return true;
        } catch {}
        if (i === 5) {
          try {
            await chrome.scripting.executeScript({ target: { tabId: ${tabId} }, files: ['content.js'] });
          } catch {}
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error('Content script did not respond on tab ${tabId}');
    })()
  `);
}

async function runLiveSites() {
  if (!chromeBin) {
    record('Live browser suite', 'SKIPPED', 'Chrome/Chromium binary not found');
    return;
  }
  if (!fs.existsSync(path.join(distDir, 'manifest.json'))) {
    record('Live browser suite', 'FAIL', 'dist/manifest.json missing — run npm run build first');
    return;
  }

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vectra-e2e-live-'));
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
  const stderrChunks = [];
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Chrome DevTools port timeout')), 15_000);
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

  let browserCdp;
  let swCdp;
  try {
    const ver = await waitForJson(`http://127.0.0.1:${port}/json/version`);
    browserCdp = new CdpClient(ver.webSocketDebuggerUrl);
    const loaded = await browserCdp.send('Extensions.loadUnpacked', { path: distDir });
    const extId = loaded?.id;
    assert.ok(extId, 'Extensions.loadUnpacked did not return extension id');

    let swTarget = null;
    for (let attempt = 0; attempt < 30; attempt++) {
      const targets = await waitForJson(`http://127.0.0.1:${port}/json/list`);
      swTarget = targets.find(
        (t) => t.type === 'service_worker' && t.url.startsWith(`chrome-extension://${extId}/`)
      );
      if (swTarget) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.ok(swTarget, 'VECTRA service worker did not start');
    swCdp = new CdpClient(swTarget.webSocketDebuggerUrl);

    const openAndProbe = async (url) => {
      const tabId = await swCdp.eval(`
        (async () => {
          const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
          await chrome.tabs.update(tab.id, { url: ${JSON.stringify(url)} });
          return tab.id;
        })()
      `);
      const st = await waitForTabReady(swCdp, tabId, 30_000);
      await new Promise((r) => setTimeout(r, 2000));
      await ensureContentReady(swCdp, tabId);
      const targets = await waitForJson(`http://127.0.0.1:${port}/json/list`);
      const pageTarget = targets.find((t) => t.type === 'page' && t.url && !t.url.startsWith('chrome-extension://'));
      const pageCdp = pageTarget ? new CdpClient(pageTarget.webSocketDebuggerUrl) : null;
      const probe = pageCdp
        ? await pageCdp.eval(`({
            url: location.href,
            title: document.title,
            text: (document.body?.innerText || '').slice(0, 1200),
            hasExcaliCanvas: Boolean(document.querySelector('canvas.excalidraw__canvas')),
          })`)
        : { url: st.url, title: st.title, text: '', hasExcaliCanvas: false };
      return { tabId, pageCdp, probe };
    };

    // 1. Live Excalidraw (public, no login)
    {
      let pageCdp = null;
      try {
        const res = await openAndProbe('https://excalidraw.com');
        pageCdp = res.pageCdp;
        if (detectAntiBotGate(res.probe)) {
          record('Live Excalidraw', 'BLOCKED', `Anti-bot gate on ${res.probe.url}`);
        } else {
          // Wait up to 8s for Excalidraw canvas to mount
          let hasCanvas = res.probe.hasExcaliCanvas;
          if (!hasCanvas && pageCdp) {
            for (let i = 0; i < 16; i++) {
              await new Promise((r) => setTimeout(r, 500));
              hasCanvas = await pageCdp.eval(`Boolean(document.querySelector('canvas.excalidraw__canvas'))`);
              if (hasCanvas) break;
            }
          }
          assert.equal(hasCanvas, true, `Excalidraw canvas missing (title="${res.probe.title}")`);

          const drawRes = await swCdp.eval(`
            chrome.tabs.sendMessage(${res.tabId}, {
              type: 'CONTENT_EXEC_ACTION',
              action: {
                type: 'draw_shapes',
                clearCanvas: true,
                reason: 'Draw P vs NP diagram',
                shapes: [
                  { kind: 'ellipse', x1: 180, y1: 140, x2: 640, y2: 460, label: 'NP' },
                  { kind: 'ellipse', x1: 300, y1: 230, x2: 520, y2: 390, label: 'P' },
                ],
              },
            })
          `);
          assert.equal(drawRes?.ok, true, `draw_shapes failed: ${JSON.stringify(drawRes)}`);
          await new Promise((r) => setTimeout(r, 500));

          const fitRes = await swCdp.eval(`
            chrome.tabs.sendMessage(${res.tabId}, {
              type: 'CONTENT_EXEC_ACTION',
              action: { type: 'zoom', direction: 'fit' },
            })
          `);
          assert.equal(fitRes?.ok, true, `zoom fit failed: ${JSON.stringify(fitRes)}`);

          const clearRes = await swCdp.eval(`
            chrome.tabs.sendMessage(${res.tabId}, {
              type: 'CONTENT_EXEC_ACTION',
              action: { type: 'clear_canvas' },
            })
          `);
          assert.equal(clearRes?.ok, true, `clear_canvas failed: ${JSON.stringify(clearRes)}`);

          // Mount Mini Chat on real Excalidraw & verify drag works
          await swCdp.eval(`
            (async () => {
              await chrome.tabs.sendMessage(${res.tabId}, { type: 'CONTENT_SET_OVERLAY', visible: true });
              await chrome.tabs.sendMessage(${res.tabId}, {
                type: 'CONTENT_STATE_SYNC',
                state: {
                  status: 'idle', mode: 'drive', activeTabId: ${res.tabId}, activeUrl: 'https://excalidraw.com',
                  caption: 'Ready', interimTranscript: '', pendingConfirm: null, step: 0, maxSteps: 10,
                  planSteps: [], overlayVisible: true, lastError: null, isVoiceActive: false, isSpeaking: false,
                  ttsEnabled: false, annotationsCount: 0, activeProvider: 'gemini', activeModel: 'gemini-3.5-flash-lite',
                  transcript: []
                }
              });
              await chrome.tabs.sendMessage(${res.tabId}, { type: 'CONTENT_TOGGLE_MINI_CHAT' });
            })()
          `);
          await new Promise((r) => setTimeout(r, 300));
          const dragCheck = await pageCdp.eval(`
            (() => {
              const sr = document.getElementById('vectra-overlay-root')?.shadowRoot;
              const anchor = sr?.getElementById('anchor');
              const head = sr?.querySelector('.chat-head');
              if (!anchor || !head) return { ok: false };
              const r0 = anchor.getBoundingClientRect();
              const hr = head.getBoundingClientRect();
              const sx = hr.left + 40;
              const sy = hr.top + hr.height / 2;
              head.dispatchEvent(new MouseEvent('mousedown', { button: 0, buttons: 1, clientX: sx, clientY: sy, bubbles: true, cancelable: true, composed: true }));
              window.dispatchEvent(new MouseEvent('mousemove', { buttons: 1, clientX: sx - 240, clientY: sy - 140, bubbles: true }));
              window.dispatchEvent(new MouseEvent('mouseup', { button: 0, buttons: 0, clientX: sx - 240, clientY: sy - 140, bubbles: true }));
              const r1 = anchor.getBoundingClientRect();
              return { ok: true, dx: Math.round(r1.left - r0.left), dy: Math.round(r1.top - r0.top) };
            })()
          `);
          assert.equal(dragCheck?.ok, true, 'Mini Chat overlay failed to mount on Excalidraw');
          assert.ok(Math.abs(dragCheck.dx - -240) <= 4 && Math.abs(dragCheck.dy - -140) <= 4, `Excalidraw Mini Chat drag mismatch: ${JSON.stringify(dragCheck)}`);

          record(
            'Live Excalidraw',
            'PASS',
            `canvas mounted, draw="${drawRes.message}", fit ok, clear ok, Mini Chat drag (${dragCheck.dx}, ${dragCheck.dy})`
          );
        }
      } catch (err) {
        record('Live Excalidraw', 'FAIL', err.message);
      } finally {
        pageCdp?.close();
      }
    }

    // 2. Live YouTube Search (public)
    {
      let pageCdp = null;
      try {
        console.log('  [yt] opening search page...');
        const res = await openAndProbe('https://www.youtube.com/results?search_query=machine+learning+course');
        pageCdp = res.pageCdp;
        console.log(`  [yt] loaded: title="${res.probe.title}" url=${res.probe.url}`);
        if (detectAntiBotGate(res.probe)) {
          record('Live YouTube search', 'BLOCKED', `Consent or anti-bot gate on ${res.probe.url}`);
        } else {
          console.log('  [yt] requesting CONTENT_SNAPSHOT...');
          const snap = await swCdp.eval(`
            chrome.tabs.sendMessage(${res.tabId}, { type: 'CONTENT_SNAPSHOT', maskPasswords: true })
          `);
          console.log(`  [yt] snapshot ok (${snap?.elements?.length || 0} elements); extracting media context...`);
          const media = await swCdp.eval(`
            chrome.tabs.sendMessage(${res.tabId}, { type: 'CONTENT_EXTRACT_MEDIA_CONTEXT' })
          `);
          console.log(`  [yt] media context ok (${media?.text?.length || 0} chars); scrolling...`);
          const scrollBefore = await pageCdp.eval('window.scrollY');
          const scrollRes = await swCdp.eval(`
            chrome.tabs.sendMessage(${res.tabId}, {
              type: 'CONTENT_EXEC_ACTION',
              action: { type: 'scroll', direction: 'down', amount: 500 },
            })
          `);
          await new Promise((r) => setTimeout(r, 350));
          const scrollAfter = await pageCdp.eval('window.scrollY');
          assert.ok((snap?.elements?.length || 0) > 5, `Too few DOM elements on YouTube: ${snap?.elements?.length}`);
          assert.equal(scrollRes?.ok, true, `YouTube scroll failed: ${JSON.stringify(scrollRes)}`);
          record(
            'Live YouTube search',
            'PASS',
            `${snap.elements.length} interactive elements, media context ${media?.text?.length || 0} chars, scrollY ${scrollBefore}->${scrollAfter}`
          );
        }
      } catch (err) {
        record('Live YouTube search', 'FAIL', err.message);
      } finally {
        pageCdp?.close();
      }
    }

    // 3. Live LeetCode (public problem page — check cleanly for Cloudflare gate)
    {
      let pageCdp = null;
      try {
        const res = await openAndProbe('https://leetcode.com/problems/two-sum/');
        pageCdp = res.pageCdp;
        if (detectAntiBotGate(res.probe)) {
          record('Live LeetCode', 'BLOCKED', `Anti-bot challenge detected on ${res.probe.url} (not bypassed)`);
        } else {
          const snap = await swCdp.eval(`
            chrome.tabs.sendMessage(${res.tabId}, { type: 'CONTENT_SNAPSHOT', maskPasswords: true })
          `);
          if (!snap?.title?.toLowerCase().includes('two sum') && (snap?.elements?.length || 0) < 5) {
            record('Live LeetCode', 'BLOCKED', `Unexpected gated/empty response (title="${snap?.title}")`);
          } else {
            record(
              'Live LeetCode',
              'PASS',
              `title="${snap.title}", ${snap.elements.length} interactive elements captured`
            );
          }
        }
      } catch (err) {
        record('Live LeetCode', 'FAIL', err.message);
      } finally {
        pageCdp?.close();
      }
    }

    // 4. Live Google Maps in-page +/- zoom (0-token adapter check; no API key required)
    {
      let pageCdp = null;
      try {
        const res = await openAndProbe('https://www.google.com/maps/@26.7271,88.3953,13z');
        pageCdp = res.pageCdp;
        if (detectAntiBotGate(res.probe)) {
          record('Live Google Maps zoom', 'BLOCKED', `Anti-bot challenge detected on ${res.probe.url} (not bypassed)`);
        } else {
          await new Promise((r) => setTimeout(r, 2500));
          const zoomIn = await swCdp.eval(`
            chrome.tabs.sendMessage(${res.tabId}, { type: 'CONTENT_EXEC_ACTION', action: { type: 'zoom', direction: 'in' } })
          `);
          await new Promise((r) => setTimeout(r, 600));
          const zoomOut = await swCdp.eval(`
            chrome.tabs.sendMessage(${res.tabId}, { type: 'CONTENT_EXEC_ACTION', action: { type: 'zoom', direction: 'out' } })
          `);
          assert.equal(zoomIn?.ok, true, `Maps zoom in failed: ${JSON.stringify(zoomIn)}`);
          assert.equal(zoomOut?.ok, true, `Maps zoom out failed: ${JSON.stringify(zoomOut)}`);
          record('Live Google Maps zoom', 'PASS', `${zoomIn.message}; ${zoomOut.message}`);
        }
      } catch (err) {
        record('Live Google Maps zoom', 'FAIL', err.message);
      } finally {
        pageCdp?.close();
      }
    }

    // 5. Auth-walled Google apps
    record('Live Gmail', 'SKIPPED', 'Requires signed-in Google account (never scraped from local Chrome profile)');
    record('Live Google Docs', 'SKIPPED', 'Requires signed-in Google account (never scraped from local Chrome profile)');
  } finally {
    swCdp?.close();
    browserCdp?.close();
    const exited = new Promise((resolve) => proc.once('exit', resolve));
    proc.kill('SIGKILL');
    await Promise.race([exited, new Promise((r) => setTimeout(r, 1500))]);
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
    } catch {
      // best-effort temp cleanup
    }
  }
}

async function runGeminiApiChecks() {
  if (!GEMINI_API_KEY) {
    record(
      'Real Gemini API suite',
      'SKIPPED',
      'Set GEMINI_API_KEY in shell to run live generateContent, google_search, hydrogen, and Live WS checks'
    );
    return;
  }

  const postModel = async (model, body, timeoutMs = 25_000) => {
    const t0 = Date.now();
    const res = await fetch(`${GEMINI_BASE}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const ms = Date.now() - t0;
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} (${ms}ms): ${text.slice(0, 220)}`);
    }
    return { json: JSON.parse(text), ms };
  };

  // 1. gemini-3.5-flash-lite structured JSON navigation call
  try {
    const { json, ms } = await postModel('gemini-3.5-flash-lite', {
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: 'Return strict JSON only: {"type":"navigate","url":"https://excalidraw.com"} for user goal "open excalidraw".',
            },
          ],
        },
      ],
      generationConfig: { temperature: 0, maxOutputTokens: 120, responseMimeType: 'application/json' },
    });
    const reply = json?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim() || '';
    const parsed = JSON.parse(reply);
    assert.equal(parsed.type, 'navigate');
    assert.match(String(parsed.url || ''), /excalidraw\.com/i);
    record('Gemini API gemini-3.5-flash-lite', 'PASS', `${ms}ms JSON action verified`);
  } catch (err) {
    record('Gemini API gemini-3.5-flash-lite', 'FAIL', err.message);
  }

  // 2. gemini-3.6-flash grounded search call
  try {
    const { json, ms } = await postModel('gemini-3.6-flash', {
      contents: [{ role: 'user', parts: [{ text: 'What is Excalidraw? Reply in one short sentence.' }] }],
      tools: [{ google_search: {} }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 150 },
    });
    const reply = json?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim() || '';
    assert.ok(reply.length > 10, 'Empty grounded reply');
    record('Gemini API gemini-3.6-flash (search)', 'PASS', `${ms}ms (${reply.length} chars)`);
  } catch (err) {
    record('Gemini API gemini-3.6-flash (search)', 'FAIL', err.message);
  }

  // 3. gemini-4-hydrogen coding/supervisor call
  try {
    const { json, ms } = await postModel(
      'gemini-4-hydrogen',
      {
        contents: [
          {
            role: 'user',
            parts: [{ text: 'Return ONLY valid JSON: {"ok":true,"complexity":"O(n)"} for Two Sum with a hash map.' }],
          },
        ],
        generationConfig: { temperature: 0, maxOutputTokens: 120, responseMimeType: 'application/json' },
      },
      35_000
    );
    const reply = json?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim() || '';
    const parsed = JSON.parse(reply);
    assert.equal(parsed.ok, true);
    record('Gemini API gemini-4-hydrogen', 'PASS', `${ms}ms supervisor/coding reply verified`);
  } catch (err) {
    record('Gemini API gemini-4-hydrogen', 'FAIL', err.message);
  }

  // 4. Gemini Live WebSocket handshake (gemini-live-1)
  try {
    const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
    const t0 = Date.now();
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {}
        reject(new Error('Timed out waiting for setupComplete (15000ms)'));
      }, 15_000);
      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            setup: {
              model: 'models/gemini-live-1',
              generationConfig: { responseModalities: ['AUDIO'] },
            },
          })
        );
      };
      ws.onmessage = async (ev) => {
        const raw = typeof ev.data === 'string' ? ev.data : await ev.data.text();
        if (raw.includes('setupComplete')) {
          clearTimeout(timer);
          ws.close();
          resolve();
        }
      };
      ws.onerror = () => {
        clearTimeout(timer);
        reject(new Error('WebSocket connection error'));
      };
      ws.onclose = (ev) => {
        clearTimeout(timer);
        if (ev.code !== 1000 && ev.code !== 1005) {
          reject(new Error(`WebSocket closed (${ev.code}): ${ev.reason || 'no reason'}`));
        }
      };
    });
    record('Gemini Live WS gemini-live-1', 'PASS', `${Date.now() - t0}ms setupComplete`);
  } catch (err) {
    record('Gemini Live WS gemini-live-1', 'FAIL', err.message);
  }
}

async function runOpenAiApiChecks() {
  if (!OPENAI_API_KEY) {
    record('Real OpenAI API suite', 'SKIPPED', 'Set OPENAI_API_KEY in shell to verify Realtime session minting');
    return;
  }
  try {
    const t0 = Date.now();
    const res = await fetch('https://api.openai.com/v1/realtime/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${OPENAI_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model: 'gpt-4o-realtime-preview' }),
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
    const json = JSON.parse(text);
    assert.ok(json?.client_secret?.value, 'Missing ephemeral client_secret');
    record('OpenAI Realtime session mint', 'PASS', `${Date.now() - t0}ms ephemeral session ready`);
  } catch (err) {
    record('OpenAI Realtime session mint', 'FAIL', err.message);
  }
}

async function main() {
  await runLiveSites();
  await runGeminiApiChecks();
  await runOpenAiApiChecks();

  const failed = results.filter((r) => r.status === 'FAIL');
  const blocked = results.filter((r) => r.status === 'BLOCKED');
  const skipped = results.filter((r) => r.status === 'SKIPPED');
  const passed = results.filter((r) => r.status === 'PASS');
  console.log(
    `\nSummary: ${passed.length} passed, ${failed.length} failed, ${blocked.length} blocked, ${skipped.length} skipped`
  );
  if (failed.length > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Live suite crashed:', err);
  process.exit(1);
});
