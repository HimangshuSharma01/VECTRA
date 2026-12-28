export interface SpellingRule {
  wrong: string;
  right: string;
}

export interface SiteNote {
  id: string;
  host: string;
  note: string;
  createdAt: number;
}

export interface PersonalMemory {
  spellings: SpellingRule[];
  siteNotes: SiteNote[];
}

const STORAGE_KEY = 'vectra_personal_memory_v1';
const MAX_SPELLINGS = 80;
const MAX_SITE_NOTES = 60;

export function createEmptyPersonalMemory(): PersonalMemory {
  return { spellings: [], siteNotes: [] };
}

export function normalizeMemoryHost(urlOrHost?: string): string {
  if (!urlOrHost) return '*';
  const trimmed = urlOrHost.trim().toLowerCase();
  if (!trimmed || trimmed === '*' || trimmed === 'all' || trimmed === 'global') return '*';
  try {
    const parsed = trimmed.includes('://') ? new URL(trimmed) : new URL(`https://${trimmed}`);
    return parsed.hostname.replace(/^www\./i, '').toLowerCase() || '*';
  } catch {
    return trimmed.replace(/^www\./i, '').split('/')[0] || '*';
  }
}

export function upsertSpellingRule(
  memory: PersonalMemory,
  wrong: string,
  right: string
): PersonalMemory {
  const cleanWrong = wrong.trim().replace(/\s+/g, ' ');
  const cleanRight = right.trim().replace(/\s+/g, ' ');
  if (!cleanWrong || !cleanRight) return memory;
  const key = cleanWrong.toLowerCase();
  const next = memory.spellings.filter((s) => s.wrong.toLowerCase() !== key);
  next.unshift({ wrong: cleanWrong, right: cleanRight });
  return { ...memory, spellings: next.slice(0, MAX_SPELLINGS) };
}

export function removeSpellingRule(memory: PersonalMemory, wrong: string): PersonalMemory {
  const key = wrong.trim().toLowerCase();
  return {
    ...memory,
    spellings: memory.spellings.filter((s) => s.wrong.toLowerCase() !== key),
  };
}

export function addSiteNoteToMemory(
  memory: PersonalMemory,
  urlOrHost: string,
  note: string
): PersonalMemory {
  const cleanNote = note.trim().replace(/\s+/g, ' ').slice(0, 260);
  if (!cleanNote) return memory;
  const host = normalizeMemoryHost(urlOrHost);
  const exists = memory.siteNotes.some(
    (n) => n.host === host && n.note.toLowerCase() === cleanNote.toLowerCase()
  );
  if (exists) return memory;
  const entry: SiteNote = {
    id: `mem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    host,
    note: cleanNote,
    createdAt: Date.now(),
  };
  return { ...memory, siteNotes: [entry, ...memory.siteNotes].slice(0, MAX_SITE_NOTES) };
}

export function removeSiteNoteFromMemory(memory: PersonalMemory, id: string): PersonalMemory {
  return { ...memory, siteNotes: memory.siteNotes.filter((n) => n.id !== id) };
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Applies user-taught spelling/name fixes (e.g., "himanshu" -> "Himangshu")
 * using longest-match-first word boundaries so voice STT stays personalized.
 */
export function applySpellingCorrections(text: string, memory: PersonalMemory): string {
  if (!text || !memory.spellings.length) return text;
  const sorted = [...memory.spellings].sort((a, b) => b.wrong.length - a.wrong.length);
  let out = text;
  for (const rule of sorted) {
    if (!rule.wrong.trim() || !rule.right.trim()) continue;
    const re = new RegExp(`(?<![A-Za-z0-9])${escapeRegex(rule.wrong.trim())}(?![A-Za-z0-9])`, 'gi');
    out = out.replace(re, rule.right.trim());
  }
  return out;
}

export function getMatchingSiteNotes(url: string, memory: PersonalMemory): SiteNote[] {
  const host = normalizeMemoryHost(url);
  return memory.siteNotes.filter((n) => {
    if (n.host === '*') return true;
    if (host === '*') return false;
    return host === n.host || host.endsWith(`.${n.host}`);
  });
}

export function formatPersonalMemoryContext(url: string, memory: PersonalMemory): string {
  const notes = getMatchingSiteNotes(url, memory).slice(0, 12);
  const spellings = memory.spellings.slice(0, 20);
  if (notes.length === 0 && spellings.length === 0) return '';

  const lines: string[] = ['PERSONAL USER MEMORY (local-only, honor strictly):'];
  if (spellings.length > 0) {
    lines.push(
      `Custom spellings: ${spellings.map((s) => `"${s.wrong}" -> "${s.right}"`).join(', ')}.`
    );
  }
  for (const n of notes) {
    const scope = n.host === '*' ? 'Global' : n.host;
    lines.push(`- [${scope}] ${n.note}`);
  }
  return lines.join('\n');
}

export type ParsedRememberCommand =
  | { kind: 'spelling'; wrong: string; right: string }
  | { kind: 'site_note'; host: string; note: string };

/**
 * Parses explicit user teaching commands (e.g. "remember my name is spelled Himangshu",
 * "spell himanshu as Himangshu", "remember on this site always zoom to 100%").
 */
export function parseRememberCommand(
  text: string,
  currentUrl?: string
): ParsedRememberCommand | null {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (!clean) return null;

  const notPattern = clean.match(
    /^(?:please\s+)?(?:remember(?:\s+that)?\s+)?my\s+name\s+is\s+([A-Za-z][A-Za-z'-]{1,40}),?\s+not\s+([A-Za-z][A-Za-z'-]{1,40})[.!]?$/i
  );
  if (notPattern?.[1] && notPattern[2]) {
    return { kind: 'spelling', wrong: notPattern[2], right: notPattern[1] };
  }

  const spellAs = clean.match(
    /^(?:please\s+)?(?:remember(?:\s+to)?\s+)?(?:spell|correct|transcribe|write)\s+["']?([A-Za-z0-9][A-Za-z0-9 '-]{0,40})["']?\s+(?:as|to)\s+["']?([A-Za-z0-9][A-Za-z0-9 '-]{0,40})["']?[.!]?$/i
  );
  if (spellAs?.[1] && spellAs[2]) {
    return { kind: 'spelling', wrong: spellAs[1].trim(), right: spellAs[2].trim() };
  }

  const nameOnly = clean.match(
    /^(?:please\s+)?remember(?:\s+that)?\s+my\s+name\s+is\s+(?:spelled|written)\s+["']?([A-Za-z][A-Za-z'-]{1,40})["']?[.!]?$/i
  );
  if (nameOnly?.[1]) {
    return {
      kind: 'site_note',
      host: '*',
      note: `User's name is spelled "${nameOnly[1]}" (never drop/change letters).`,
    };
  }

  const onThisSite = clean.match(
    /^(?:please\s+)?remember(?:\s+that)?\s+on\s+this\s+(?:site|page|website)[,:]?\s+(.{4,220})$/i
  );
  if (onThisSite?.[1] && currentUrl) {
    return {
      kind: 'site_note',
      host: normalizeMemoryHost(currentUrl),
      note: onThisSite[1].replace(/[.!]+$/, '').trim(),
    };
  }

  const onHost = clean.match(
    /^(?:please\s+)?remember(?:\s+that)?\s+on\s+([a-z0-9.-]+\.[a-z]{2,})[,:]?\s+(.{4,220})$/i
  );
  if (onHost?.[1] && onHost[2]) {
    return {
      kind: 'site_note',
      host: normalizeMemoryHost(onHost[1]),
      note: onHost[2].replace(/[.!]+$/, '').trim(),
    };
  }

  return null;
}

export async function loadPersonalMemory(): Promise<PersonalMemory> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return createEmptyPersonalMemory();
  }
  try {
    const res = await chrome.storage.local.get(STORAGE_KEY);
    const raw = res?.[STORAGE_KEY] as Partial<PersonalMemory> | undefined;
    if (!raw) return createEmptyPersonalMemory();
    return {
      spellings: Array.isArray(raw.spellings) ? raw.spellings.slice(0, MAX_SPELLINGS) : [],
      siteNotes: Array.isArray(raw.siteNotes) ? raw.siteNotes.slice(0, MAX_SITE_NOTES) : [],
    };
  } catch {
    return createEmptyPersonalMemory();
  }
}

export async function savePersonalMemory(memory: PersonalMemory): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
  try {
    await chrome.storage.local.set({ [STORAGE_KEY]: memory });
  } catch {
    // ignore storage quota errors
  }
}
