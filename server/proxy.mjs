// Standalone Zero-Data-Retention proxy reference server for VECTRA (Node 22+, zero npm deps).
// Keeps provider API keys strictly on the server so Chrome users never paste raw API keys.
//
// Usage:
//   GEMINI_API_KEY=... PROXY_AUTH_TOKEN=... node server/proxy.mjs
//
// Security notes:
// - Logs NO request bodies, prompts, screenshots, or API keys (zero-data-retention posture).
// - Enforces Bearer PROXY_AUTH_TOKEN when set.
// - Supports POST /v1/proxy/{gemini|openai|anthropic} with JSON pass-through.

import http from 'node:http';

const PORT = Number(process.env.PORT || 8787);
const PROXY_AUTH_TOKEN = process.env.PROXY_AUTH_TOKEN || '';
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '*';

const UPSTREAMS = {
  gemini: {
    base: 'https://generativelanguage.googleapis.com',
    keyEnv: 'GEMINI_API_KEY',
  },
  openai: {
    base: 'https://api.openai.com',
    keyEnv: 'OPENAI_API_KEY',
  },
  anthropic: {
    base: 'https://api.anthropic.com',
    keyEnv: 'ANTHROPIC_API_KEY',
  },
};

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-vectra-target-path');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
}

const server = http.createServer(async (req, res) => {
  setCors(res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.url === '/health' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: true,
        zeroDataRetention: true,
        providers: Object.fromEntries(
          Object.entries(UPSTREAMS).map(([k, v]) => [k, Boolean(process.env[v.keyEnv])])
        ),
      })
    );
    return;
  }

  if (PROXY_AUTH_TOKEN) {
    const auth = req.headers.authorization || '';
    if (auth !== `Bearer ${PROXY_AUTH_TOKEN}`) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }
  }

  const match = /^\/v1\/proxy\/(gemini|openai|anthropic)$/.exec(req.url || '');
  if (!match || req.method !== 'POST') {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
    return;
  }

  const provider = match[1];
  const upstream = UPSTREAMS[provider];
  const apiKey = process.env[upstream.keyEnv];
  if (!apiKey) {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: `Server missing ${upstream.keyEnv}` }));
    return;
  }

  const targetPath = String(req.headers['x-vectra-target-path'] || '');
  if (!targetPath.startsWith('/')) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Missing x-vectra-target-path header' }));
    return;
  }

  const chunks = [];
  for await (const ch of req) chunks.push(ch);
  const body = Buffer.concat(chunks);

  const url = new URL(targetPath, upstream.base);
  const headers = { 'Content-Type': 'application/json' };
  if (provider === 'gemini') {
    url.searchParams.set('key', apiKey);
  } else if (provider === 'openai') {
    headers.Authorization = `Bearer ${apiKey}`;
  } else if (provider === 'anthropic') {
    headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
  }

  try {
    const upstreamRes = await fetch(url.toString(), { method: 'POST', headers, body });
    res.writeHead(upstreamRes.status, {
      'Content-Type': upstreamRes.headers.get('content-type') || 'application/json',
      'X-Vectra-ZDR': 'true',
    });
    if (upstreamRes.body) {
      for await (const chunk of upstreamRes.body) {
        res.write(chunk);
      }
    }
    res.end();
  } catch {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Upstream provider request failed' }));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`VECTRA ZDR proxy listening on http://127.0.0.1:${PORT} (no request logging)`);
});
