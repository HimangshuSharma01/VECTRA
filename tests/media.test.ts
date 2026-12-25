import assert from 'node:assert/strict';
import test from 'node:test';
import {
  planCanvasShapesLayout,
  sanitizeSvg,
  shouldClearCanvasBeforeRedraw,
  svgToDataUrl,
} from '../src/shared/media';
import { validateAction } from '../src/shared/protocol';

test('sanitizeSvg strips scripts, handlers, foreignObject, and external URLs while keeping safe SVG', () => {
  const dirty = `
    <svg viewBox="0 0 800 400" onload="alert(1)">
      <script>alert(2)</script>
      <foreignObject><div>bad</div></foreignObject>
      <rect x="10" y="10" width="200" height="80" fill="#ffffff" onclick="evil()"/>
      <image href="https://evil.example/x.png" width="10" height="10"/>
      <text x="20" y="50">Machine Learning</text>
    </svg>
  `;
  const clean = sanitizeSvg(dirty);
  assert.ok(clean.includes('xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(clean.includes('Machine Learning'));
  assert.ok(!/script/i.test(clean));
  assert.ok(!/foreignObject/i.test(clean));
  assert.ok(!/onload|onclick/i.test(clean));
  assert.ok(!/evil\.example/i.test(clean));

  const dataUrl = svgToDataUrl(clean);
  assert.ok(dataUrl.startsWith('data:image/svg+xml;base64,'));
});

test('validateAction accepts generate_image, draw_diagram, and paste_image', () => {
  assert.deepEqual(
    validateAction({ type: 'generate_image', prompt: 'Mona Lisa painting', paste: true }),
    { type: 'generate_image', prompt: 'Mona Lisa painting', paste: true, reason: undefined }
  );
  assert.deepEqual(
    validateAction({
      type: 'draw_diagram',
      title: 'ML Types',
      svg: '<svg viewBox="0 0 100 100"><rect width="10" height="10"/></svg>',
    }),
    {
      type: 'draw_diagram',
      title: 'ML Types',
      svg: '<svg viewBox="0 0 100 100"><rect width="10" height="10"/></svg>',
      paste: true,
    }
  );
  assert.equal(validateAction({ type: 'draw_diagram', svg: 'not svg' }), null);
  assert.deepEqual(validateAction({ type: 'paste_image', reason: 'Paste on Excalidraw' }), {
    type: 'paste_image',
    reason: 'Paste on Excalidraw',
  });
  assert.deepEqual(validateAction({ type: 'copy_image', reason: 'Copy anime image from Gemini' }), {
    type: 'copy_image',
    id: undefined,
    label: undefined,
    x: undefined,
    y: undefined,
    reason: 'Copy anime image from Gemini',
  });
});

test('validateAction accepts native drag, draw_stroke, and draw_shapes actions', () => {
  assert.deepEqual(
    validateAction({
      type: 'drag',
      x1: 300,
      y1: 200,
      x2: 500,
      y2: 320,
      tool: 'rectangle',
      label: 'Machine Learning',
    }),
    {
      type: 'drag',
      x1: 300,
      y1: 200,
      x2: 500,
      y2: 320,
      tool: 'rectangle',
      label: 'Machine Learning',
      steps: undefined,
      reason: undefined,
    }
  );
  assert.deepEqual(
    validateAction({
      type: 'draw_stroke',
      tool: 'pen',
      points: [[100, 100], [180, 140], [260, 100]],
    }),
    {
      type: 'draw_stroke',
      tool: 'pen',
      points: [[100, 100], [180, 140], [260, 100]],
      reason: undefined,
    }
  );
  assert.deepEqual(
    validateAction({
      type: 'draw_shapes',
      shapes: [
        { kind: 'rectangle', x1: 380, y1: 180, x2: 620, y2: 280, label: 'ML' },
        { kind: 'arrow', x1: 500, y1: 280, x2: 300, y2: 460 },
        { kind: 'text', x1: 200, y1: 500, label: 'Supervised' },
      ],
    }),
    {
      type: 'draw_shapes',
      shapes: [
        { kind: 'rectangle', x1: 380, y1: 180, x2: 620, y2: 280, label: 'ML' },
        { kind: 'arrow', x1: 500, y1: 280, x2: 300, y2: 460, label: undefined },
        { kind: 'text', x1: 200, y1: 500, label: 'Supervised' },
      ],
      clearCanvas: undefined,
      reason: undefined,
    }
  );
  assert.deepEqual(
    validateAction({
      type: 'draw_path',
      label: 'Solution path',
      points: [[230, 120], [230, 260], [310, 260]],
    }),
    {
      type: 'draw_path',
      label: 'Solution path',
      arrows: true,
      points: [[230, 120], [230, 260], [310, 260]],
    }
  );
});

test('shouldClearCanvasBeforeRedraw and planCanvasShapesLayout fix overlapping redraws and nested NP/P labels', () => {
  assert.equal(
    shouldClearCanvasBeforeRedraw(
      'The P versus NP diagram is correct but the NP is not visible though P versus NP diagram is made in a circular manner called a Venn diagram'
    ),
    true
  );
  assert.equal(shouldClearCanvasBeforeRedraw('Redraw it as circles instead'), true);
  assert.equal(shouldClearCanvasBeforeRedraw('Add another box below it'), false);
  assert.equal(shouldClearCanvasBeforeRedraw('Scroll down and draw a new box'), false);

  const layout = planCanvasShapesLayout([
    { kind: 'ellipse', x1: 380, y1: 420, x2: 620, y2: 620, label: 'P' },
    { kind: 'ellipse', x1: 240, y1: 180, x2: 760, y2: 760, label: 'NP' },
  ]);
  // Outer enclosing shape draws FIRST with standalone top label strictly above the inner shape
  assert.equal(layout[0]!.shape.label, 'NP');
  assert.equal(layout[0]!.labelMode, 'top_standalone');
  assert.ok(layout[0]!.labelY! > 180 && layout[0]!.labelY! < 420, `NP labelY=${layout[0]!.labelY}`);
  // Inner shape draws SECOND with centered bound label
  assert.equal(layout[1]!.shape.label, 'P');
  assert.equal(layout[1]!.labelMode, 'bound');
});
