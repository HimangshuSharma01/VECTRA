// Enterprise policy evaluation and SHA-256 hash-chained tamper-evident audit log.
// Pure Web Crypto API (no external dependencies, works inside MV3 service worker & Node 22).

import { matchesDomainPattern } from './safety';
import type { AgentAction } from './types';

export interface EnterprisePolicy {
  enabled: boolean;
  orgName?: string;
  allowedDomains: string[]; // empty = allow all non-blocked
  blockedDomains: string[];
  requireConfirmAllWrites: boolean;
  disableCloudAudio: boolean;
  enforceZeroKnowledgeVault: boolean;
  maxStepsCap?: number;
}

export interface AuditEntry {
  seq: number;
  timestamp: number;
  actionType: string;
  host: string;
  status: 'ok' | 'error' | 'blocked' | 'denied';
  summary: string;
  prevHash: string;
  hash: string;
}

export const GENESIS_HASH = '0'.repeat(64);

export function defaultEnterprisePolicy(): EnterprisePolicy {
  return {
    enabled: false,
    orgName: '',
    allowedDomains: [],
    blockedDomains: [],
    requireConfirmAllWrites: false,
    disableCloudAudio: false,
    enforceZeroKnowledgeVault: true,
  };
}

export function evaluateEnterprisePolicy(
  policy: EnterprisePolicy | undefined,
  opts: { url?: string; action?: AgentAction; isWrite?: boolean }
): { allowed: boolean; forceConfirm: boolean; reason?: string } {
  if (!policy || !policy.enabled) {
    return { allowed: true, forceConfirm: false };
  }

  let host = '';
  if (opts.url) {
    try {
      host = new URL(opts.url).hostname.toLowerCase();
    } catch {
      host = '';
    }
  }

  if (host) {
    for (const pat of policy.blockedDomains) {
      if (matchesDomainPattern(host, pat)) {
        return {
          allowed: false,
          forceConfirm: false,
          reason: `Blocked by enterprise policy (${policy.orgName || 'org'}: ${pat})`,
        };
      }
    }
    if (policy.allowedDomains.length > 0) {
      const ok = policy.allowedDomains.some((pat) => matchesDomainPattern(host, pat));
      if (!ok) {
        return {
          allowed: false,
          forceConfirm: false,
          reason: `Domain ${host} is outside enterprise allowlist (${policy.orgName || 'org'})`,
        };
      }
    }
  }

  if (policy.requireConfirmAllWrites && opts.isWrite) {
    return {
      allowed: true,
      forceConfirm: true,
      reason: `Enterprise policy (${policy.orgName || 'org'}) requires confirmation for every write action`,
    };
  }

  return { allowed: true, forceConfirm: false };
}

async function sha256Hex(payload: string): Promise<string> {
  const bytes = new TextEncoder().encode(payload);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function canonicalAuditPayload(entry: Omit<AuditEntry, 'hash'>): string {
  return JSON.stringify({
    seq: entry.seq,
    timestamp: entry.timestamp,
    actionType: entry.actionType,
    host: entry.host,
    status: entry.status,
    summary: entry.summary,
    prevHash: entry.prevHash,
  });
}

export async function appendAuditEntry(
  chain: AuditEntry[],
  data: {
    actionType: string;
    url?: string;
    status: AuditEntry['status'];
    summary: string;
    timestamp?: number;
  }
): Promise<AuditEntry[]> {
  let host = '';
  if (data.url) {
    try {
      host = new URL(data.url).hostname.toLowerCase();
    } catch {
      host = '';
    }
  }
  const prevHash = chain.length > 0 ? chain[chain.length - 1]!.hash : GENESIS_HASH;
  const base: Omit<AuditEntry, 'hash'> = {
    seq: chain.length + 1,
    timestamp: data.timestamp ?? Date.now(),
    actionType: data.actionType,
    host,
    status: data.status,
    summary: data.summary.slice(0, 160),
    prevHash,
  };
  const hash = await sha256Hex(canonicalAuditPayload(base));
  const next = [...chain, { ...base, hash }];
  return next.length > 250 ? next.slice(next.length - 250) : next;
}

export async function verifyAuditChain(chain: AuditEntry[]): Promise<{
  valid: boolean;
  brokenAtSeq?: number;
}> {
  if (chain.length === 0) return { valid: true };
  // If trimmed (> 250 entries), validate links starting from the first retained entry's prevHash
  let expectedPrev = chain[0]!.seq === 1 ? GENESIS_HASH : chain[0]!.prevHash;
  for (const entry of chain) {
    if (entry.prevHash !== expectedPrev) {
      return { valid: false, brokenAtSeq: entry.seq };
    }
    const { hash, ...rest } = entry;
    const recomputed = await sha256Hex(canonicalAuditPayload(rest));
    if (recomputed !== hash) {
      return { valid: false, brokenAtSeq: entry.seq };
    }
    expectedPrev = hash;
  }
  return { valid: true };
}
