import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractDetailTargetHints,
  scoreVisualTextCandidate,
  type VisualCandidate,
} from '../src/shared/visual-target';

const VP = { width: 1440, height: 820 };

function pickBest(query: string, context: string, candidates: VisualCandidate[]) {
  let best: VisualCandidate | null = null;
  let bestScore = 0;
  for (const c of candidates) {
    const s = scoreVisualTextCandidate(query, { ...c, viewport: VP }, context);
    if (s > bestScore) {
      bestScore = s;
      best = c;
    }
  }
  return { best, bestScore };
}

test('semantic visual target finds storage usage percentage at bottom left across arbitrary wording', () => {
  const { best, bestScore } = pickBest(
    'storage usage percentage',
    'Highlight the storage usage percentage shown at the bottom left of the page properly',
    [
      { text: 'Compose', rect: { x: 10, y: 76, w: 138, h: 56 }, isLeaf: true },
      { text: 'Terms · Privacy · Programme Policies', rect: { x: 520, y: 720, w: 260, h: 20 }, isLeaf: true },
      { text: '0% of 15 GB used', href: 'https://one.google.com/storage', rect: { x: 196, y: 734, w: 120, h: 22 }, isLeaf: true },
      { text: 'Last account activity: 1 minute ago', rect: { x: 1040, y: 722, w: 190, h: 20 }, isLeaf: true },
      { text: 'Inbox', rect: { x: 16, y: 152, w: 160, h: 32 }, isLeaf: true },
    ]
  );
  assert.equal(best?.text, '0% of 15 GB used');
  assert.ok(bestScore >= 100);
});

test('semantic visual target disambiguates top-right vs bottom-left prices', () => {
  const { best } = pickBest('total price', 'Highlight the total price at the top right', [
    { text: '$12.00', rect: { x: 80, y: 700, w: 60, h: 24 }, isLeaf: true },
    { text: '$49.99', rect: { x: 1240, y: 80, w: 72, h: 24 }, isLeaf: true },
    { text: 'Add to cart', rect: { x: 1220, y: 120, w: 110, h: 36 }, isLeaf: true },
  ]);
  assert.equal(best?.text, '$49.99');
});

test('semantic visual target finds dashboard progress bar via role & aria-label', () => {
  const { best } = pickBest('CPU progress bar', 'Point out the CPU progress bar', [
    { text: 'Dashboard', rect: { x: 20, y: 20, w: 140, h: 30 }, isLeaf: true },
    {
      text: '',
      role: 'progressbar',
      ariaLabel: 'CPU usage 78%',
      rect: { x: 300, y: 260, w: 240, h: 16 },
      isLeaf: true,
    },
    { text: 'Network OK', rect: { x: 300, y: 310, w: 120, h: 20 }, isLeaf: true },
  ]);
  assert.equal(best?.ariaLabel, 'CPU usage 78%');
});

test('semantic visual target finds last updated timestamp without exact literal match', () => {
  const { best } = pickBest('last updated time', 'Show when it was last updated', [
    { text: 'Terms · Privacy', rect: { x: 520, y: 720, w: 140, h: 20 }, isLeaf: true },
    { text: 'Last account activity: 1 minute ago', rect: { x: 1040, y: 722, w: 190, h: 20 }, isLeaf: true },
  ]);
  assert.equal(best?.text, 'Last account activity: 1 minute ago');
});

test('semantic visual target never returns false positives for unrelated missing objects', () => {
  const { best, bestScore } = pickBest('purple unicorn', 'Highlight the purple unicorn at the bottom left', [
    { text: '0% of 15 GB used', rect: { x: 196, y: 734, w: 120, h: 22 }, isLeaf: true },
    { text: 'Compose', rect: { x: 10, y: 76, w: 138, h: 56 }, isLeaf: true },
  ]);
  assert.equal(best, null);
  assert.equal(bestScore, 0);
});

test('extractDetailTargetHints extracts quoted snippets, @handles, and metrics from Guide detail text', () => {
  const hints = extractDetailTargetHints(
    "@exampleUser-123 writes: 'Great breakdown of sorting algorithms today!'"
  );
  assert.ok(hints.some((h) => h.includes('Great breakdown of sorting algorithms')));
  assert.ok(hints.includes('@exampleUser-123'));
  assert.deepEqual(extractDetailTargetHints('Click this icon to speak.'), []);
});
