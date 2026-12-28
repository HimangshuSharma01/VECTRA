export type MarkdownInline =
  | { type: 'text'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'italic'; text: string }
  | { type: 'code'; text: string }
  | { type: 'link'; label: string; href: string };

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3; inlines: MarkdownInline[] }
  | { type: 'paragraph'; inlines: MarkdownInline[] }
  | { type: 'ul'; items: MarkdownInline[][] }
  | { type: 'ol'; items: MarkdownInline[][] }
  | { type: 'table'; headers: MarkdownInline[][]; rows: MarkdownInline[][][] }
  | { type: 'code'; lang: string; code: string }
  | { type: 'hr' };

export function sanitizeSafeHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

export function parseMarkdownInlines(input: string): MarkdownInline[] {
  const out: MarkdownInline[] = [];
  const re =
    /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\))|(\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = re.exec(input)) !== null) {
    if (match.index > lastIndex) {
      out.push({ type: 'text', text: input.slice(lastIndex, match.index) });
    }
    if (match[1]) {
      out.push({ type: 'code', text: match[1].slice(1, -1) });
    } else if (match[2]) {
      out.push({ type: 'bold', text: match[2].slice(2, -2) });
    } else if (match[3] && match[4] && match[5]) {
      const safe = sanitizeSafeHref(match[5]);
      if (safe) {
        out.push({ type: 'link', label: match[4], href: safe });
      } else {
        out.push({ type: 'text', text: match[4] });
      }
    } else if (match[6]) {
      out.push({ type: 'italic', text: match[6].slice(1, -1) });
    }
    lastIndex = re.lastIndex;
  }
  if (lastIndex < input.length) {
    out.push({ type: 'text', text: input.slice(lastIndex) });
  }
  return out.length ? out : [{ type: 'text', text: input }];
}

/**
 * Pure Markdown block parser for safe chat bubble rendering (zero raw HTML allowed).
 * Handles fenced code blocks, headings, bullet/numbered lists, hr, inline bold/italic/code/links.
 */
export function parseMarkdownBlocks(rawText: string): MarkdownBlock[] {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    const fenceMatch = trimmed.match(/^```([a-zA-Z0-9_+-]*)\s*$/);
    if (fenceMatch) {
      const lang = (fenceMatch[1] ?? '').trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
        codeLines.push(lines[i] ?? '');
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ type: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    // Markdown table (header | header \n --- | --- \n cell | cell)
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      /^\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test((lines[i + 1] ?? '').trim())
    ) {
      const splitRow = (rowLine: string): MarkdownInline[][] =>
        rowLine
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((cell) => parseMarkdownInlines(cell.trim()));
      const headers = splitRow(trimmed);
      i += 2;
      const rows: MarkdownInline[][][] = [];
      while (i < lines.length) {
        const cur = (lines[i] ?? '').trim();
        if (!cur || !cur.includes('|')) break;
        rows.push(splitRow(cur));
        i++;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    // Heading (#, ##, ###)
    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch?.[1] && headingMatch[2]) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length as 1 | 2 | 3,
        inlines: parseMarkdownInlines(headingMatch[2]),
      });
      i++;
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: MarkdownInline[][] = [];
      while (i < lines.length) {
        const cur = (lines[i] ?? '').trim();
        const lm = cur.match(/^[-*•]\s+(.+)$/);
        if (!lm?.[1]) break;
        items.push(parseMarkdownInlines(lm[1]));
        i++;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    // Ordered list
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: MarkdownInline[][] = [];
      while (i < lines.length) {
        const cur = (lines[i] ?? '').trim();
        const lm = cur.match(/^\d+[.)]\s+(.+)$/);
        if (!lm?.[1]) break;
        items.push(parseMarkdownInlines(lm[1]));
        i++;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    // Paragraph (join consecutive plain lines)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = (lines[i] ?? '').trim();
      if (
        !cur ||
        cur.startsWith('```') ||
        /^#{1,3}\s+/.test(cur) ||
        /^[-*•]\s+/.test(cur) ||
        /^\d+[.)]\s+/.test(cur) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(cur)
      ) {
        break;
      }
      paraLines.push(cur);
      i++;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: 'paragraph', inlines: parseMarkdownInlines(paraLines.join(' ')) });
    } else {
      blocks.push({ type: 'paragraph', inlines: parseMarkdownInlines(trimmed) });
      i++;
    }
  }

  return blocks;
}

function appendInlines(parent: HTMLElement, inlines: MarkdownInline[]): void {
  const doc = parent.ownerDocument;
  for (const tok of inlines) {
    if (tok.type === 'text') {
      parent.appendChild(doc.createTextNode(tok.text));
    } else if (tok.type === 'bold') {
      const strong = doc.createElement('strong');
      strong.textContent = tok.text;
      parent.appendChild(strong);
    } else if (tok.type === 'italic') {
      const em = doc.createElement('em');
      em.textContent = tok.text;
      parent.appendChild(em);
    } else if (tok.type === 'code') {
      const code = doc.createElement('code');
      code.className = 'md-inline-code';
      code.textContent = tok.text;
      parent.appendChild(code);
    } else if (tok.type === 'link') {
      const a = doc.createElement('a');
      a.className = 'md-link';
      a.href = tok.href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = tok.label;
      parent.appendChild(a);
    }
  }
}

/**
 * Safely renders Markdown into a chat bubble using strict DOM node construction (no innerHTML).
 */
export function renderMarkdownInto(container: HTMLElement, rawText: string): void {
  const doc = container.ownerDocument;
  container.textContent = '';
  container.classList.add('md-rich');
  const blocks = parseMarkdownBlocks(rawText);

  for (const block of blocks) {
    if (block.type === 'heading') {
      const el = doc.createElement('div');
      el.className = `md-h md-h${block.level}`;
      appendInlines(el, block.inlines);
      container.appendChild(el);
    } else if (block.type === 'paragraph') {
      const p = doc.createElement('p');
      p.className = 'md-p';
      appendInlines(p, block.inlines);
      container.appendChild(p);
    } else if (block.type === 'ul' || block.type === 'ol') {
      const list = doc.createElement(block.type);
      list.className = 'md-list';
      for (const itemInlines of block.items) {
        const li = doc.createElement('li');
        appendInlines(li, itemInlines);
        list.appendChild(li);
      }
      container.appendChild(list);
    } else if (block.type === 'table') {
      const wrap = doc.createElement('div');
      wrap.className = 'md-table-wrap';
      const table = doc.createElement('table');
      table.className = 'md-table';
      const thead = doc.createElement('thead');
      const htr = doc.createElement('tr');
      for (const hInlines of block.headers) {
        const th = doc.createElement('th');
        appendInlines(th, hInlines);
        htr.appendChild(th);
      }
      thead.appendChild(htr);
      const tbody = doc.createElement('tbody');
      for (const row of block.rows) {
        const tr = doc.createElement('tr');
        for (const cInlines of row) {
          const td = doc.createElement('td');
          appendInlines(td, cInlines);
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
      table.append(thead, tbody);
      wrap.appendChild(table);
      container.appendChild(wrap);
    } else if (block.type === 'hr') {
      const hr = doc.createElement('hr');
      hr.className = 'md-hr';
      container.appendChild(hr);
    } else if (block.type === 'code') {
      const wrap = doc.createElement('div');
      wrap.className = 'md-code-wrap';
      const head = doc.createElement('div');
      head.className = 'md-code-head';
      const langEl = doc.createElement('span');
      langEl.textContent = block.lang || 'code';
      const copyBtn = doc.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'md-copy-btn';
      copyBtn.textContent = 'Copy';
      copyBtn.onclick = () => {
        void navigator.clipboard?.writeText(block.code).then(() => {
          copyBtn.textContent = 'Copied';
          setTimeout(() => {
            copyBtn.textContent = 'Copy';
          }, 1200);
        }).catch(() => {});
      };
      head.append(langEl, copyBtn);
      const pre = doc.createElement('pre');
      pre.className = 'md-pre';
      const codeEl = doc.createElement('code');
      codeEl.textContent = block.code;
      pre.appendChild(codeEl);
      wrap.append(head, pre);
      container.appendChild(wrap);
    }
  }
}
