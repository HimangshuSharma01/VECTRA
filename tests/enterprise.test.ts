import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appendAuditEntry,
  evaluateEnterprisePolicy,
  verifyAuditChain,
} from '../src/shared/enterprise';

test('evaluateEnterprisePolicy enforces allowlist, blocklist, and confirm-all-writes', () => {
  const policy = {
    enabled: true,
    orgName: 'Acme Corp',
    allowedDomains: ['github.com', '*.google.com'],
    blockedDomains: ['admin.google.com'],
    requireConfirmAllWrites: true,
    disableCloudAudio: true,
    enforceZeroKnowledgeVault: true,
  };
  assert.equal(evaluateEnterprisePolicy(policy, { url: 'https://admin.google.com', isWrite: false }).allowed, false);
  assert.equal(evaluateEnterprisePolicy(policy, { url: 'https://reddit.com', isWrite: false }).allowed, false);
  const okWrite = evaluateEnterprisePolicy(policy, { url: 'https://github.com/org', isWrite: true });
  assert.equal(okWrite.allowed, true);
  assert.equal(okWrite.forceConfirm, true);
});

test('SHA-256 audit chain validates intact logs and detects tampering', async () => {
  let chain = await appendAuditEntry([], {
    actionType: 'navigate',
    url: 'https://github.com',
    status: 'ok',
    summary: 'Opened github.com',
    timestamp: 1000,
  });
  chain = await appendAuditEntry(chain, {
    actionType: 'click',
    url: 'https://github.com',
    status: 'ok',
    summary: 'Clicked Star',
    timestamp: 2000,
  });
  assert.equal((await verifyAuditChain(chain)).valid, true);

  const tampered = chain.map((e, i) => (i === 0 ? { ...e, summary: 'Altered entry' } : e));
  const check = await verifyAuditChain(tampered);
  assert.equal(check.valid, false);
  assert.equal(check.brokenAtSeq, 1);
});
