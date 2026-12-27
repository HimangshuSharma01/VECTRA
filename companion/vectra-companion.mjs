#!/usr/bin/env node
// Optional Chrome Native Messaging companion scaffold for VECTRA (Node 22+, zero deps).
// Protocol: length-prefixed (4-byte LE uint32) JSON frames over stdin/stdout.
// Handles ping out of the box; OS-level keystrokes / clipboard require platform-specific
// permissions (e.g. macOS Accessibility) and should only be enabled explicitly by the user.

import process from 'node:process';

function send(msg) {
  const buf = Buffer.from(JSON.stringify(msg), 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32LE(buf.length, 0);
  process.stdout.write(Buffer.concat([len, buf]));
}

let pending = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  pending = Buffer.concat([pending, chunk]);
  while (pending.length >= 4) {
    const msgLen = pending.readUInt32LE(0);
    if (pending.length < 4 + msgLen) break;
    const raw = pending.subarray(4, 4 + msgLen).toString('utf8');
    pending = pending.subarray(4 + msgLen);
    try {
      const req = JSON.parse(raw);
      if (req.op === 'ping') {
        send({ ok: true, message: 'VECTRA companion connected', data: { platform: process.platform } });
      } else {
        send({
          ok: false,
          message: `Operation "${req.op}" requires local OS helper implementation & Accessibility permission.`,
        });
      }
    } catch {
      send({ ok: false, message: 'Invalid JSON frame' });
    }
  }
});
