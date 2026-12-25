import assert from 'node:assert/strict';
import test from 'node:test';
import {
  removeComposeRecipient,
  type MinimalElement,
} from '../src/shared/recipient-dom';

class FakeEl implements MinimalElement {
  tagName: string;
  textContent: string | null = '';
  attrs = new Map<string, string>();
  children: FakeEl[] = [];
  parentElement: FakeEl | null = null;
  events: string[] = [];
  classes = new Set<string>();
  onEvent?: (type: string, el: FakeEl) => void;
  onClick?: (el: FakeEl) => void;
  rect = { left: 10, top: 10, width: 20, height: 20, bottom: 30 };

  constructor(tag: string, opts?: { classes?: string[]; attrs?: Record<string, string>; text?: string; rect?: Partial<FakeEl['rect']> }) {
    this.tagName = tag.toUpperCase();
    for (const c of opts?.classes ?? []) this.classes.add(c);
    for (const [k, v] of Object.entries(opts?.attrs ?? {})) this.attrs.set(k, v);
    if (opts?.text !== undefined) this.textContent = opts.text;
    if (opts?.rect) this.rect = { ...this.rect, ...opts.rect };
  }

  append(...nodes: FakeEl[]): void {
    for (const n of nodes) {
      n.parentElement = this;
      this.children.push(n);
    }
  }

  remove(): void {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
    this.parentElement = null;
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  getBoundingClientRect() {
    return this.rect;
  }

  matches(selector: string): boolean {
    return selector
      .split(',')
      .map((s) => s.trim())
      .some((part) => matchesCompound(this, part));
  }

  closest(selector: string): FakeEl | null {
    let cur: FakeEl | null = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selector: string): FakeEl[] {
    const out: FakeEl[] = [];
    const visit = (node: FakeEl) => {
      for (const ch of node.children) {
        if (ch.matches(selector)) out.push(ch);
        visit(ch);
      }
    };
    visit(this);
    return out;
  }

  querySelector(selector: string): FakeEl | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  dispatchEvent(ev: Event): boolean {
    this.events.push(ev.type);
    this.onEvent?.(ev.type, this);
    return true;
  }

  click(): void {
    this.events.push('click');
    this.onClick?.(this);
  }
}

function matchesSimple(el: FakeEl, token: string): boolean {
  const parts = token.match(/(\.[a-zA-Z0-9_-]+|\[[^\]]+\]|[a-zA-Z][a-zA-Z0-9_-]*)/g) ?? [];
  if (parts.length === 0) return false;
  for (const p of parts) {
    if (p.startsWith('.')) {
      if (!el.classes.has(p.slice(1))) return false;
    } else if (p.startsWith('[')) {
      const m = /^\[([a-zA-Z0-9_-]+)(?:([*^]?=)"([^"]*)"(?:\s+i)?)?\]$/.exec(p);
      if (!m) return false;
      const [, attr, op, val] = m;
      const actual = el.getAttribute(attr!);
      if (actual === null) return false;
      if (!op) continue;
      const a = actual.toLowerCase();
      const v = (val ?? '').toLowerCase();
      if (op === '=' && a !== v) return false;
      if (op === '*=' && !a.includes(v)) return false;
      if (op === '^=' && !a.startsWith(v)) return false;
    } else if (el.tagName !== p.toUpperCase()) {
      return false;
    }
  }
  return true;
}

function matchesCompound(el: FakeEl, selector: string): boolean {
  const tokens = selector.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;
  if (!matchesSimple(el, tokens[tokens.length - 1]!)) return false;
  let cur: FakeEl | null = el.parentElement;
  for (let i = tokens.length - 2; i >= 0; i--) {
    let found = false;
    while (cur) {
      if (matchesSimple(cur, tokens[i]!)) {
        found = true;
        cur = cur.parentElement;
        break;
      }
      cur = cur.parentElement;
    }
    if (!found) return false;
  }
  return true;
}

test('removeComposeRecipient expands collapsed Gmail To header and removes PeopleKit chip via mousedown', async () => {
  const dialog = new FakeEl('div', { attrs: { role: 'dialog' }, rect: { width: 520, height: 480 } });
  const collapsed = new FakeEl('div', {
    classes: ['aoD', 'hl'],
    text: 'alice@example.com',
    rect: { width: 480, height: 32 },
  });
  dialog.append(collapsed);

  // Simulate Gmail expanding on mousedown/click and revealing a PeopleKit chip that ONLY removes on mousedown!
  let expanded = false;
  const expand = () => {
    if (expanded) return;
    expanded = true;
    collapsed.remove();
    const toRow = new FakeEl('div', { attrs: { name: 'to' }, classes: ['aGb'] });
    const chip = new FakeEl('div', {
      classes: ['afV'],
      attrs: { 'data-hovercard-id': 'alice@example.com' },
      text: 'alice@example.com',
      rect: { width: 180, height: 26 },
    });
    const removeBtn = new FakeEl('div', {
      attrs: { role: 'button', 'aria-label': 'Remove alice@example.com' },
      rect: { width: 16, height: 16 },
    });
    // Only responds to mousedown — bare .click() would have failed!
    removeBtn.onEvent = (type) => {
      if (type === 'mousedown') chip.remove();
    };
    chip.append(removeBtn);
    toRow.append(chip);
    dialog.append(toRow);
  };
  collapsed.onEvent = (type) => {
    if (type === 'mousedown') expand();
  };

  const res = await removeComposeRecipient({
    dialog,
    keyLabel: 'Backspace',
    waitMs: async () => {},
  });

  assert.equal(res.ok, true);
  assert.equal(res.expandedHeader, true);
  assert.equal(res.beforeCount, 1);
  assert.equal(res.afterCount, 0);
  assert.match(res.message, /Removed recipient chip \(0 left\)/);
});

test('removeComposeRecipient climbs to pill container and hits unlabeled right-edge SVG x button', async () => {
  const dialog = new FakeEl('div', { attrs: { role: 'dialog' }, rect: { width: 520, height: 480 } });
  const toRow = new FakeEl('div', { attrs: { name: 'to' }, classes: ['aGb'], rect: { width: 480, height: 40 } });
  // Outer blue rounded pill holds BOTH inner email span and sibling unlabeled SVG close icon!
  const pill = new FakeEl('div', {
    classes: ['pill-wrapper'],
    rect: { left: 40, top: 80, width: 220, height: 30, bottom: 110 },
  });
  const emailSpan = new FakeEl('span', {
    attrs: { email: 'alice@example.com' },
    text: 'alice@example.com',
    rect: { left: 66, top: 85, width: 150, height: 20, bottom: 105 },
  });
  const closeIcon = new FakeEl('svg', {
    attrs: { class: 'unlabeled-x' },
    rect: { left: 234, top: 87, width: 16, height: 16, bottom: 103 },
  });
  closeIcon.onEvent = (type) => {
    if (type === 'mousedown') pill.remove();
  };
  pill.append(emailSpan, closeIcon);
  toRow.append(pill);
  dialog.append(toRow);

  const res = await removeComposeRecipient({
    dialog,
    keyLabel: 'Backspace',
    waitMs: async () => {},
  });

  assert.equal(res.ok, true);
  assert.equal(res.beforeCount, 1);
  assert.equal(res.afterCount, 0);
});

test('removeComposeRecipient uses hitTestPoint fallback on right edge when no selector/SVG matches', async () => {
  const dialog = new FakeEl('div', { attrs: { role: 'dialog' }, rect: { width: 520, height: 480 } });
  const toRow = new FakeEl('div', { attrs: { name: 'to' }, classes: ['aGb'], rect: { width: 480, height: 40 } });
  const chip = new FakeEl('div', {
    classes: ['afV'],
    attrs: { 'data-hovercard-id': 'carol@example.com' },
    text: 'carol@example.com',
    rect: { left: 40, top: 80, width: 240, height: 30, bottom: 110 },
  });
  const mysteryClose = new FakeEl('b', {
    attrs: { class: 'obf-9z' },
    text: '',
    rect: { left: 256, top: 86, width: 16, height: 18, bottom: 104 },
  });
  mysteryClose.onEvent = (type) => {
    if (type === 'mousedown') chip.remove();
  };
  chip.append(mysteryClose);
  toRow.append(chip);
  dialog.append(toRow);

  const res = await removeComposeRecipient({
    dialog,
    keyLabel: 'Backspace',
    waitMs: async () => {},
    hitTestPoint: (x, y) => (x >= 256 && x <= 272 && y >= 86 && y <= 104 ? mysteryClose : chip),
  });

  assert.equal(res.ok, true);
  assert.equal(res.beforeCount, 1);
  assert.equal(res.afterCount, 0);
  assert.match(res.message, /right-edge/);
});

test('removeComposeRecipient returns ok:false when chip refuses to disappear', async () => {
  const dialog = new FakeEl('div', { attrs: { role: 'dialog' }, rect: { width: 520, height: 480 } });
  const toRow = new FakeEl('div', { attrs: { name: 'to' }, classes: ['aGb'] });
  const chip = new FakeEl('div', {
    classes: ['vR'],
    attrs: { email: 'bob@example.com' },
    text: 'bob@example.com',
    rect: { width: 180, height: 26 },
  });
  const removeBtn = new FakeEl('div', {
    classes: ['vM'],
    attrs: { role: 'button' },
    rect: { width: 14, height: 14 },
  });
  // Does nothing when clicked — must NEVER lie ok:true!
  chip.append(removeBtn);
  toRow.append(chip);
  dialog.append(toRow);

  const res = await removeComposeRecipient({
    dialog,
    keyLabel: 'Backspace',
    waitMs: async () => {},
  });

  assert.equal(res.ok, false);
  assert.equal(res.beforeCount, 1);
  assert.equal(res.afterCount, 1);
  assert.match(res.message, /still (?:remain|present)/);
});

test('removeComposeRecipient returns ok:false when no chip exists in empty dialog', async () => {
  const dialog = new FakeEl('div', { attrs: { role: 'dialog' }, rect: { width: 520, height: 480 } });

  const res = await removeComposeRecipient({
    dialog,
    keyLabel: 'Backspace',
    waitMs: async () => {},
  });

  assert.equal(res.ok, false);
  assert.equal(res.beforeCount, 0);
  assert.match(res.message, /No recipient chip found/);
});
