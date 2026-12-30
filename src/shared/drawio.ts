import type { DrawShapeSpec } from './types';

export function isDrawIoUrl(url?: string | null): boolean {
  if (!url) return false;
  return /(?:^|\.)(?:diagrams\.net|draw\.io)(?:\/|$|\?)/i.test(url.replace(/^https?:\/\//i, ''));
}

function escXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function normToPx(val: number | undefined, size: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.round((Math.max(0, Math.min(1000, val)) / 1000) * size);
}

/**
 * Compiles VECTRA DrawShapeSpec[] (0..1000 normalized coords) into native draw.io
 * `<mxGraphModel>` clipboard XML so pasted diagrams become 100% editable vector
 * shapes, connectors, and labels — NEVER a flat non-editable PNG image!
 */
export function buildMxGraphClipboardXml(
  shapes: DrawShapeSpec[],
  canvasW = 1200,
  canvasH = 720
): { xml: string; cellCount: number } {
  const cells: string[] = [
    '<mxCell id="0"/>',
    '<mxCell id="1" parent="0"/>',
  ];
  let nextId = 2;

  for (const s of shapes) {
    const id = String(nextId++);
    const label = escXml((s.label ?? '').trim());

    if (s.kind === 'arrow' || s.kind === 'line') {
      const x1 = normToPx(s.x1, canvasW, 200);
      const y1 = normToPx(s.y1, canvasH, 200);
      const x2 = normToPx(s.x2, canvasW, x1 + 140);
      const y2 = normToPx(s.y2, canvasH, y1);
      const style =
        s.kind === 'arrow'
          ? 'endArrow=classic;html=1;rounded=0;strokeWidth=2;strokeColor=#4b8bf5;fontColor=#f4f6fb;'
          : 'endArrow=none;html=1;rounded=0;strokeWidth=2;strokeColor=#4b8bf5;fontColor=#f4f6fb;';
      cells.push(
        `<mxCell id="${id}" value="${label}" style="${style}" edge="1" parent="1">` +
          `<mxGeometry relative="1" as="geometry">` +
          `<mxPoint x="${x1}" y="${y1}" as="sourcePoint"/>` +
          `<mxPoint x="${x2}" y="${y2}" as="targetPoint"/>` +
          `</mxGeometry></mxCell>`
      );
      continue;
    }

    if (s.kind === 'stroke') {
      const pts = (s.points ?? []).filter(
        (p): p is [number, number] =>
          Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])
      );
      if (pts.length < 2) continue;
      const [sx, sy] = pts[0]!;
      const [ex, ey] = pts[pts.length - 1]!;
      const midPts = pts
        .slice(1, -1)
        .map(([px, py]) => `<mxPoint x="${normToPx(px, canvasW, 0)}" y="${normToPx(py, canvasH, 0)}"/>`)
        .join('');
      const arr = midPts ? `<Array as="points">${midPts}</Array>` : '';
      cells.push(
        `<mxCell id="${id}" value="${label}" style="endArrow=none;html=1;rounded=1;strokeWidth=2;strokeColor=#4b8bf5;" edge="1" parent="1">` +
          `<mxGeometry relative="1" as="geometry">` +
          `<mxPoint x="${normToPx(sx, canvasW, 0)}" y="${normToPx(sy, canvasH, 0)}" as="sourcePoint"/>` +
          `<mxPoint x="${normToPx(ex, canvasW, 0)}" y="${normToPx(ey, canvasH, 0)}" as="targetPoint"/>` +
          `${arr}</mxGeometry></mxCell>`
      );
      continue;
    }

    const x1 = normToPx(s.x1, canvasW, 300);
    const y1 = normToPx(s.y1, canvasH, 240);
    const rawW = s.x2 !== undefined ? normToPx(s.x2, canvasW, x1 + 160) - x1 : 160;
    const rawH = s.y2 !== undefined ? normToPx(s.y2, canvasH, y1 + 80) - y1 : 80;
    const x = rawW < 0 ? x1 + rawW : x1;
    const y = rawH < 0 ? y1 + rawH : y1;
    const w = Math.max(s.kind === 'text' ? 80 : 60, Math.abs(rawW));
    const h = Math.max(s.kind === 'text' ? 32 : 44, Math.abs(rawH));

    let style: string;
    if (s.kind === 'ellipse') {
      style =
        'ellipse;whiteSpace=wrap;html=1;strokeWidth=2;fillColor=none;strokeColor=#4b8bf5;fontSize=15;';
    } else if (s.kind === 'diamond') {
      style =
        'rhombus;whiteSpace=wrap;html=1;strokeWidth=2;fillColor=none;strokeColor=#4b8bf5;fontSize=15;';
    } else if (s.kind === 'text') {
      style =
        'text;html=1;strokeColor=none;fillColor=none;align=center;verticalAlign=middle;whiteSpace=wrap;rounded=0;fontSize=15;';
    } else {
      style =
        'rounded=1;whiteSpace=wrap;html=1;strokeWidth=2;fillColor=none;strokeColor=#4b8bf5;fontSize=15;';
    }

    cells.push(
      `<mxCell id="${id}" value="${label}" style="${style}" vertex="1" parent="1">` +
        `<mxGeometry x="${x}" y="${y}" width="${w}" height="${h}" as="geometry"/>` +
        `</mxCell>`
    );
  }

  return {
    xml: `<mxGraphModel><root>${cells.join('')}</root></mxGraphModel>`,
    cellCount: nextId - 2,
  };
}

/**
 * Checks whether a prompt asks for a standard logic gate (AND, OR, NOT, NAND, NOR, XOR)
 * on draw.io so VECTRA can emit crisp native mxGraph logic-gate cells instantly!
 */
export function matchDrawIoLogicGateXml(prompt: string): { xml: string; label: string } | null {
  const m = prompt.match(/\b(nand|nor|xnor|xor|and|or|not)\s+gate\b/i);
  if (!m?.[1]) return null;
  const gate = m[1].toUpperCase();
  const isUnary = gate === 'NOT';
  const shapeStyle =
    gate === 'AND' || gate === 'NAND'
      ? `shape=mxgraph.logic.and;html=1;strokeWidth=2;strokeColor=#4b8bf5;fillColor=none;fontSize=14;`
      : gate === 'OR' || gate === 'NOR' || gate === 'XOR' || gate === 'XNOR'
        ? `shape=mxgraph.logic.or;html=1;strokeWidth=2;strokeColor=#4b8bf5;fillColor=none;fontSize=14;`
        : `shape=mxgraph.logic.not;html=1;strokeWidth=2;strokeColor=#4b8bf5;fillColor=none;fontSize=14;`;

  const inverted = gate === 'NAND' || gate === 'NOR' || gate === 'XNOR' || gate === 'NOT';
  const cells = [
    '<mxCell id="0"/>',
    '<mxCell id="1" parent="0"/>',
    `<mxCell id="2" value="${gate}" style="${shapeStyle}" vertex="1" parent="1"><mxGeometry x="440" y="260" width="120" height="80" as="geometry"/></mxCell>`,
    ...(isUnary
      ? [
          '<mxCell id="3" value="A" style="text;html=1;align=right;verticalAlign=middle;strokeColor=none;fillColor=none;fontSize=15;" vertex="1" parent="1"><mxGeometry x="300" y="285" width="40" height="30" as="geometry"/></mxCell>',
          '<mxCell id="4" value="" style="endArrow=none;html=1;strokeWidth=2;strokeColor=#4b8bf5;" edge="1" parent="1"><mxGeometry relative="1" as="geometry"><mxPoint x="345" y="300" as="sourcePoint"/><mxPoint x="440" y="300" as="targetPoint"/></mxGeometry></mxCell>',
        ]
      : [
          '<mxCell id="3" value="A" style="text;html=1;align=right;verticalAlign=middle;strokeColor=none;fillColor=none;fontSize=15;" vertex="1" parent="1"><mxGeometry x="300" y="262" width="40" height="30" as="geometry"/></mxCell>',
          '<mxCell id="4" value="B" style="text;html=1;align=right;verticalAlign=middle;strokeColor=none;fillColor=none;fontSize=15;" vertex="1" parent="1"><mxGeometry x="300" y="308" width="40" height="30" as="geometry"/></mxCell>',
          '<mxCell id="5" value="" style="endArrow=none;html=1;strokeWidth=2;strokeColor=#4b8bf5;" edge="1" parent="1"><mxGeometry relative="1" as="geometry"><mxPoint x="345" y="277" as="sourcePoint"/><mxPoint x="440" y="277" as="targetPoint"/></mxGeometry></mxCell>',
          '<mxCell id="6" value="" style="endArrow=none;html=1;strokeWidth=2;strokeColor=#4b8bf5;" edge="1" parent="1"><mxGeometry relative="1" as="geometry"><mxPoint x="345" y="323" as="sourcePoint"/><mxPoint x="440" y="323" as="targetPoint"/></mxGeometry></mxCell>',
        ]),
    `<mxCell id="7" value="" style="endArrow=none;html=1;strokeWidth=2;strokeColor=#4b8bf5;" edge="1" parent="1"><mxGeometry relative="1" as="geometry"><mxPoint x="${inverted ? 572 : 560}" y="300" as="sourcePoint"/><mxPoint x="670" y="300" as="targetPoint"/></mxGeometry></mxCell>`,
    '<mxCell id="8" value="Q" style="text;html=1;align=left;verticalAlign=middle;strokeColor=none;fillColor=none;fontSize=15;" vertex="1" parent="1"><mxGeometry x="676" y="285" width="40" height="30" as="geometry"/></mxCell>',
  ];
  return {
    xml: `<mxGraphModel><root>${cells.join('')}</root></mxGraphModel>`,
    label: `${gate} Gate`,
  };
}
