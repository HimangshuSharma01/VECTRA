export interface VectraSkill {
  id: string;
  name: string;
  description: string;
  instructions: string;
  triggers: string[];
  hosts: string[];
  mode?: 'auto' | 'chat' | 'drive' | 'guide';
  enabled: boolean;
  source?: string;
  createdAt: number;
}

const STORAGE_KEY = 'vectra_skills_v1';
const MAX_SKILLS = 40;

function slugify(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || `skill-${Date.now()}`
  );
}

function splitCsv(val?: string): string[] {
  if (!val) return [];
  return val
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map((s) => s.trim().replace(/^["']|["']$/g, '').toLowerCase())
    .filter(Boolean);
}

function parseYamlFrontmatter(raw: string): { meta: Record<string, string>; body: string } {
  const norm = raw.replace(/\r\n/g, '\n');
  if (!norm.startsWith('---\n')) {
    return { meta: {}, body: norm.trim() };
  }
  const endIdx = norm.indexOf('\n---', 4);
  if (endIdx === -1) {
    return { meta: {}, body: norm.trim() };
  }
  const fmBlock = norm.slice(4, endIdx);
  const after = norm.slice(endIdx + 4);
  const body = after.replace(/^\s*\n/, '').trim();
  const meta: Record<string, string> = {};
  let lastKey = '';
  for (const line of fmBlock.split('\n')) {
    const kv = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (kv?.[1]) {
      lastKey = kv[1].toLowerCase();
      meta[lastKey] = (kv[2] ?? '').trim().replace(/^["']|["']$/g, '');
    } else if (lastKey && /^\s+-\s+(.+)$/.test(line)) {
      const item = line.replace(/^\s+-\s+/, '').trim().replace(/^["']|["']$/g, '');
      meta[lastKey] = meta[lastKey] ? `${meta[lastKey]}, ${item}` : item;
    } else if (lastKey && /^\s+\S/.test(line)) {
      meta[lastKey] = `${meta[lastKey]} ${line.trim()}`.trim();
    }
  }
  return { meta, body };
}

/**
 * Parses Claude Code / Antigravity open-standard SKILL.md files (YAML frontmatter + Markdown body),
 * as well as JSON skill definitions or plain Markdown/text playbooks.
 */
export function parseSkillFile(rawText: string, filename?: string): VectraSkill | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // JSON skill format support
  if (trimmed.startsWith('{') && (!filename || /\.json$/i.test(filename))) {
    try {
      const obj = JSON.parse(trimmed) as Partial<{
        name: string;
        description: string;
        instructions: string;
        body: string;
        triggers: string[] | string;
        hosts: string[] | string;
        mode: string;
      }>;
      const body = (obj.instructions || obj.body || '').trim();
      const name = (obj.name || filename?.replace(/\.[^.]+$/, '') || '').trim();
      if (!name || !body) return null;
      const triggers = Array.isArray(obj.triggers)
        ? obj.triggers.map((s) => String(s).trim().toLowerCase()).filter(Boolean)
        : splitCsv(obj.triggers);
      const hosts = Array.isArray(obj.hosts)
        ? obj.hosts.map((s) => String(s).trim().toLowerCase().replace(/^www\./, '')).filter(Boolean)
        : splitCsv(obj.hosts).map((h) => h.replace(/^www\./, ''));
      const mode =
        obj.mode === 'chat' || obj.mode === 'drive' || obj.mode === 'guide' ? obj.mode : 'auto';
      return {
        id: `skill-${slugify(name)}`,
        name: slugify(name),
        description: (obj.description || body.split('\n')[0] || name).slice(0, 220),
        instructions: body.slice(0, 8000),
        triggers,
        hosts,
        mode,
        enabled: true,
        source: filename,
        createdAt: Date.now(),
      };
    } catch {
      // fall through to Markdown parsing
    }
  }

  // Claude / Antigravity SKILL.md format
  const { meta, body } = parseYamlFrontmatter(trimmed);
  if (!body) return null;

  const headingFallback = body.match(/^#\s+(.+)$/m)?.[1]?.trim();
  const fileFallback = filename?.replace(/\.[^.]+$/, '').replace(/^SKILL$/i, '') || '';
  const rawName = meta.name || headingFallback || fileFallback || 'custom-skill';
  const name = slugify(rawName);
  const description = (
    meta.description ||
    body
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#')) ||
    `Skill: ${name}`
  ).slice(0, 220);

  const rawMode = (meta.mode || 'auto').toLowerCase();
  const mode: VectraSkill['mode'] =
    rawMode === 'chat' || rawMode === 'drive' || rawMode === 'guide' ? rawMode : 'auto';

  const triggers = splitCsv(meta.triggers || meta.keywords);
  const hosts = splitCsv(meta.hosts || meta.domains).map((h) =>
    h.replace(/^https?:\/\//i, '').replace(/^www\./i, '').split('/')[0] || h
  );

  return {
    id: `skill-${name}`,
    name,
    description,
    instructions: body.slice(0, 8000),
    triggers,
    hosts,
    mode,
    enabled: true,
    source: filename || 'SKILL.md',
    createdAt: Date.now(),
  };
}

/**
 * Matches enabled skills against the user prompt (explicit `@name` / `/name` or trigger keywords)
 * and the active tab host, following Claude/Antigravity progressive skill loading.
 */
export function matchSkillsForPrompt(
  prompt: string,
  url: string,
  skills: VectraSkill[]
): VectraSkill[] {
  const lower = prompt.toLowerCase();
  let host = '';
  try {
    host = url ? new URL(url).hostname.replace(/^www\./i, '').toLowerCase() : '';
  } catch {
    host = '';
  }

  const matched: VectraSkill[] = [];
  for (const skill of skills) {
    if (!skill.enabled) continue;
    const explicitMention =
      lower.includes(`@${skill.name.toLowerCase()}`) ||
      lower.includes(`/${skill.name.toLowerCase()}`);
    const triggerHit = skill.triggers.some((t) => t && lower.includes(t));
    const hostHit =
      skill.hosts.length > 0 &&
      host &&
      skill.hosts.some((h) => host === h || host.endsWith(`.${h}`));
    // Host-scoped skills apply automatically on matching sites; trigger-based skills match keywords;
    // explicit `@skill-name` always activates!
    if (explicitMention || triggerHit || (hostHit && skill.triggers.length === 0)) {
      matched.push(skill);
    }
  }
  return matched.slice(0, 4);
}

export function formatActiveSkillsContext(skills: VectraSkill[]): string {
  if (!skills.length) return '';
  const blocks = skills.map(
    (s) =>
      `### SKILL: ${s.name}\nDescription: ${s.description}\nInstructions:\n${s.instructions}`
  );
  return `ACTIVE USER SKILLS (follow strictly):\n\n${blocks.join('\n\n')}`;
}

export function upsertSkillInList(list: VectraSkill[], skill: VectraSkill): VectraSkill[] {
  const filtered = list.filter((s) => s.id !== skill.id && s.name !== skill.name);
  return [skill, ...filtered].slice(0, MAX_SKILLS);
}

export function toggleSkillInList(
  list: VectraSkill[],
  id: string,
  enabled: boolean
): VectraSkill[] {
  return list.map((s) => (s.id === id ? { ...s, enabled } : s));
}

export function removeSkillFromList(list: VectraSkill[], id: string): VectraSkill[] {
  return list.filter((s) => s.id !== id);
}

/** Standard SKILL.md template compatible with Claude, Antigravity, and VECTRA. */
export function exportSkillTemplate(): string {
  return `---
name: syllabus-coverage
description: Compare the open YouTube playlist or course page against a syllabus and return a coverage percentage table with clickable video links.
triggers: syllabus, coverage, playlist, percentage
hosts: youtube.com
mode: chat
---

# Syllabus Coverage Skill

When the user asks whether a shared playlist or webpage covers a syllabus:
1. Map each official syllabus module/topic against the visible videos, headings, or notes in the shared tab.
2. Output a concise **Markdown table** with columns: \`Module | Coverage | Key Matching Videos\`.
3. Include clickable Markdown links \`[Video Title](URL)\` whenever links are present in the tab context.
4. End with an overall estimated coverage percentage and any missing topics.
`;
}

export async function loadSkills(): Promise<VectraSkill[]> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return [];
  try {
    const res = await chrome.storage.local.get(STORAGE_KEY);
    const raw = res?.[STORAGE_KEY];
    if (!Array.isArray(raw)) return [];
    return raw.slice(0, MAX_SKILLS) as VectraSkill[];
  } catch {
    return [];
  }
}

export async function saveSkills(list: VectraSkill[]): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
  try {
    await chrome.storage.local.set({ [STORAGE_KEY]: list.slice(0, MAX_SKILLS) });
  } catch {
    // ignore storage errors
  }
}
