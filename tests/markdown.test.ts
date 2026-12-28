import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseMarkdownBlocks,
  parseMarkdownInlines,
  sanitizeSafeHref,
} from '../src/shared/markdown';

test('parseMarkdownBlocks renders headings, bold, lists, hr, and fenced code safely', () => {
  const sample = `### 1. Apple EarPods
* **Brand:** Apple
* **Type:** Wired
---
\`\`\`python
print("hi")
\`\`\`
Visit [OpenAI](https://openai.com) or [evil](javascript:alert(1)).`;

  const blocks = parseMarkdownBlocks(sample);
  assert.equal(blocks[0]?.type, 'heading');
  assert.equal(blocks[1]?.type, 'ul');
  assert.equal(blocks[2]?.type, 'hr');
  assert.equal(blocks[3]?.type, 'code');
  if (blocks[3]?.type === 'code') {
    assert.equal(blocks[3].lang, 'python');
    assert.equal(blocks[3].code, 'print("hi")');
  }
  assert.equal(blocks[4]?.type, 'paragraph');
  if (blocks[4]?.type === 'paragraph') {
    assert.ok(blocks[4].inlines.some((t) => t.type === 'link' && t.href === 'https://openai.com/'));
    assert.ok(!blocks[4].inlines.some((t) => t.type === 'link' && /javascript:/i.test(t.href)));
  }
});

test('sanitizeSafeHref blocks javascript/data URLs and preserves http/https', () => {
  assert.equal(sanitizeSafeHref('https://example.com/a'), 'https://example.com/a');
  assert.equal(sanitizeSafeHref('http://localhost:3000'), 'http://localhost:3000/');
  assert.equal(sanitizeSafeHref('javascript:alert(1)'), null);
  assert.equal(sanitizeSafeHref('data:text/html,<script>'), null);
});

test('parseMarkdownInlines parses bold, italic, and inline code', () => {
  const toks = parseMarkdownInlines('Use **bold**, *italic*, and `code`');
  assert.ok(toks.some((t) => t.type === 'bold' && t.text === 'bold'));
  assert.ok(toks.some((t) => t.type === 'italic' && t.text === 'italic'));
  assert.ok(toks.some((t) => t.type === 'code' && t.text === 'code'));
});

test('parseMarkdownBlocks parses GitHub-style Markdown tables cleanly', () => {
  const md = `| Module | Coverage | Video |\n| --- | --- | --- |\n| Intro to ML | ~100% | [ML Intro](https://youtube.com/watch?v=1) |`;
  const blocks = parseMarkdownBlocks(md);
  assert.equal(blocks[0]?.type, 'table');
  if (blocks[0]?.type === 'table') {
    assert.equal(blocks[0].headers.length, 3);
    assert.equal(blocks[0].rows.length, 1);
    assert.ok(blocks[0].rows[0]?.[2]?.some((t) => t.type === 'link'));
  }
});
