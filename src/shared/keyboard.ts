// Cross-platform OS detection, modifier normalization (Cmd <-> Ctrl),
// keyCode/code descriptors, and browser-level shortcut routing.
// Shared directly between background worker, content script, and Node unit tests.

import type { AgentAction } from './types';

export type HostOs = 'mac' | 'win' | 'linux' | 'cros' | 'other';
export type KeyModifier = 'ctrl' | 'shift' | 'alt' | 'meta';

const CROSS_PLATFORM_PRIMARY_KEYS = new Set([
  'a', 'c', 'x', 'v', 'z', 'y', 'f', 'r', 't', 'w', 'l',
  '+', '=', '-', '_', '0', '[', ']',
]);

const MOD_ALIASES: Record<string, KeyModifier> = {
  ctrl: 'ctrl',
  control: 'ctrl',
  ctl: 'ctrl',
  meta: 'meta',
  cmd: 'meta',
  command: 'meta',
  super: 'meta',
  win: 'meta',
  alt: 'alt',
  opt: 'alt',
  option: 'alt',
  shift: 'shift',
};

const KEY_ALIASES: Record<string, string> = {
  space: ' ',
  spacebar: ' ',
  esc: 'Escape',
  escape: 'Escape',
  enter: 'Enter',
  return: 'Enter',
  backspace: 'Backspace',
  bksp: 'Backspace',
  del: 'Delete',
  delete: 'Delete',
  tab: 'Tab',
  arrowup: 'ArrowUp',
  up: 'ArrowUp',
  arrowdown: 'ArrowDown',
  down: 'ArrowDown',
  arrowleft: 'ArrowLeft',
  left: 'ArrowLeft',
  arrowright: 'ArrowRight',
  right: 'ArrowRight',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pgup: 'PageUp',
  pagedown: 'PageDown',
  pgdn: 'PageDown',
  plus: '+',
  minus: '-',
};

const KEY_CODE_MAP: Record<string, number> = {
  Backspace: 8,
  Tab: 9,
  Enter: 13,
  Escape: 27,
  ' ': 32,
  PageUp: 33,
  PageDown: 34,
  End: 35,
  Home: 36,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  Delete: 46,
  F5: 116,
  '+': 187,
  '=': 187,
  '-': 189,
  '_': 189,
  '[': 219,
  ']': 221,
};

export function detectHostOsFromHint(platform?: string, userAgent?: string): HostOs {
  const p = `${platform ?? ''}`.toLowerCase();
  if (p === 'mac' || p.includes('mac') || p.includes('darwin')) return 'mac';
  if (p === 'win' || p.includes('win')) return 'win';
  if (p === 'cros' || p.includes('chromeos') || p.includes('cros')) return 'cros';
  if (p === 'linux' || p.includes('linux')) return 'linux';
  const ua = `${userAgent ?? ''}`.toLowerCase();
  if (ua.includes('mac os') || ua.includes('macintosh')) return 'mac';
  if (ua.includes('windows')) return 'win';
  if (ua.includes('cros')) return 'cros';
  if (ua.includes('linux')) return 'linux';
  return 'other';
}

export function getPrimaryModifier(os: HostOs): 'meta' | 'ctrl' {
  return os === 'mac' ? 'meta' : 'ctrl';
}

export function formatHostOsLabel(os: HostOs): string {
  switch (os) {
    case 'mac':
      return 'macOS (primary shortcut modifier: "meta" / Command)';
    case 'win':
      return 'Windows (primary shortcut modifier: "ctrl" / Control)';
    case 'cros':
      return 'ChromeOS (primary shortcut modifier: "ctrl" / Control)';
    case 'linux':
      return 'Linux (primary shortcut modifier: "ctrl" / Control)';
    default:
      return 'Desktop (VECTRA auto-maps ctrl <-> meta for standard shortcuts)';
  }
}

export function normalizeKeyName(raw: string): string {
  const trimmed = raw.trim();
  if (raw === ' ') return ' ';
  const alias = KEY_ALIASES[trimmed.toLowerCase()];
  if (alias) return alias;
  if (/^f\d{1,2}$/i.test(trimmed)) return trimmed.toUpperCase();
  return trimmed;
}

/**
 * Splits combined shortcut strings like "Ctrl+Shift+Z" or "Command + C" into { key, modifiers }.
 */
export function splitCombinedShortcut(
  rawKey: string,
  existingModifiers: string[] = []
): { key: string; modifiers: KeyModifier[] } {
  const mods: KeyModifier[] = [];
  for (const m of existingModifiers) {
    const norm = MOD_ALIASES[m.trim().toLowerCase()];
    if (norm && !mods.includes(norm)) mods.push(norm);
  }
  if (rawKey === ' ') return { key: ' ', modifiers: mods };

  const trimmed = rawKey.trim();
  if (trimmed.includes('+') && trimmed.length > 1) {
    const parts = trimmed.split('+').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const lastPart = parts[parts.length - 1]!;
      const leading = parts.slice(0, -1);
      const allModifiers = leading.every((p) => Boolean(MOD_ALIASES[p.toLowerCase()]));
      if (allModifiers) {
        for (const p of leading) {
          const norm = MOD_ALIASES[p.toLowerCase()]!;
          if (!mods.includes(norm)) mods.push(norm);
        }
        return { key: normalizeKeyName(lastPart), modifiers: mods };
      }
    }
  }
  return { key: normalizeKeyName(trimmed), modifiers: mods };
}

/**
 * Normalizes Ctrl <-> Cmd automatically to match the host OS for standard editing/browser shortcuts,
 * while preserving raw Ctrl+C inside web terminals (where Ctrl+C sends SIGINT on macOS).
 */
export function normalizeModifiersForOs(
  key: string,
  modifiers: KeyModifier[],
  os: HostOs,
  preserveRawCtrl = false
): KeyModifier[] {
  const primary = getPrimaryModifier(os);
  const lowerKey = key.toLowerCase();
  const hasPrimaryLike = modifiers.includes('ctrl') || modifiers.includes('meta');
  if (!hasPrimaryLike || preserveRawCtrl || !CROSS_PLATFORM_PRIMARY_KEYS.has(lowerKey)) {
    return [...modifiers];
  }
  const next = new Set<KeyModifier>();
  for (const m of modifiers) {
    if (m === 'ctrl' || m === 'meta') {
      next.add(primary);
    } else {
      next.add(m);
    }
  }
  return Array.from(next);
}

export function getKeyDescriptor(rawKey: string): { key: string; code: string; keyCode: number } {
  const key = normalizeKeyName(rawKey);
  if (key === ' ') return { key: ' ', code: 'Space', keyCode: 32 };
  if (key.length === 1 && /[a-z]/i.test(key)) {
    const upper = key.toUpperCase();
    return { key, code: `Key${upper}`, keyCode: upper.charCodeAt(0) };
  }
  if (key.length === 1 && /[0-9]/.test(key)) {
    return { key, code: `Digit${key}`, keyCode: key.charCodeAt(0) };
  }
  const mappedCode: Record<string, string> = {
    '+': 'Equal',
    '=': 'Equal',
    '-': 'Minus',
    '_': 'Minus',
    '[': 'BracketLeft',
    ']': 'BracketRight',
  };
  return {
    key,
    code: mappedCode[key] ?? key,
    keyCode: KEY_CODE_MAP[key] ?? (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0),
  };
}

/**
 * Maps browser-level keyboard shortcuts (reload, zoom, new/close tab, back/forward)
 * onto native MV3 extension APIs because Chrome ignores untrusted KeyboardEvents for them.
 */
export function resolveBrowserShortcut(
  rawKey: string,
  rawModifiers: KeyModifier[] | undefined,
  os: HostOs
): AgentAction | null {
  const split = splitCombinedShortcut(rawKey, rawModifiers ?? []);
  const mods = normalizeModifiersForOs(split.key, split.modifiers, os);
  const key = split.key;
  const lower = key.toLowerCase();
  const hasPrimary = mods.includes('ctrl') || mods.includes('meta');
  const hasAlt = mods.includes('alt');
  const hasShift = mods.includes('shift');

  if (mods.length === 0 && key === 'F5') {
    return { type: 'reload', reason: 'F5 shortcut' };
  }
  if (hasPrimary && !hasAlt) {
    if (lower === 'r' && !hasShift) return { type: 'reload', reason: 'Reload shortcut' };
    if (lower === 't' && !hasShift) return { type: 'new_tab', reason: 'New tab shortcut' };
    if (lower === 'w' && !hasShift) return { type: 'close_tab', reason: 'Close tab shortcut' };
    if (key === '+' || key === '=') return { type: 'zoom', direction: 'in', reason: 'Zoom in shortcut' };
    if (key === '-' || key === '_') return { type: 'zoom', direction: 'out', reason: 'Zoom out shortcut' };
    if (key === '0' && !hasShift) return { type: 'zoom', direction: 'reset', reason: 'Reset zoom shortcut' };
    if (key === '[' && !hasShift) return { type: 'go_back', reason: 'Back shortcut' };
    if (key === ']' && !hasShift) return { type: 'go_forward', reason: 'Forward shortcut' };
  }
  if (hasAlt && !hasPrimary && !hasShift) {
    if (key === 'ArrowLeft') return { type: 'go_back', reason: 'Alt+Left back shortcut' };
    if (key === 'ArrowRight') return { type: 'go_forward', reason: 'Alt+Right forward shortcut' };
  }
  return null;
}
