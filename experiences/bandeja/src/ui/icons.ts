// Small SVG icons drawn with DOM calls (ADR-0009: no HTML strings). Every icon is decorative: the text next to it
// says the same, so it is hidden from screen readers. Size it with CSS.
const SVG_NS = 'http://www.w3.org/2000/svg';

export type IconShape = readonly [
  tag: 'circle' | 'ellipse' | 'path' | 'line',
  attributes: Record<string, string>,
];

export function drawIcon(doc: Document, shapes: readonly IconShape[], size = 64): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${String(size)} ${String(size)}`);
  svg.setAttribute('aria-hidden', 'true');
  for (const [tag, attributes] of shapes) {
    const shape = doc.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attributes)) shape.setAttribute(name, value);
    svg.append(shape);
  }
  return svg;
}

const STROKE = {
  fill: 'none',
  stroke: 'currentColor',
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
};

/** A check mark in the text colour. */
export function createCheckIcon(doc: Document): SVGSVGElement {
  return drawIcon(
    doc,
    [['path', { d: 'M5 12.5 L10 17.5 L19 7', 'stroke-width': '3', ...STROKE }]],
    24,
  );
}

/** A clock face in the text colour; its minute hand (`.bdj-clock-hand`) can be animated with CSS. */
export function createClockIcon(doc: Document): SVGSVGElement {
  const svg = drawIcon(
    doc,
    [
      ['circle', { cx: '32', cy: '32', r: '27', 'stroke-width': '5', ...STROKE }],
      [
        'line',
        {
          x1: '32',
          y1: '32',
          x2: '32',
          y2: '14',
          'stroke-width': '5',
          ...STROKE,
          class: 'bdj-clock-hand',
        },
      ],
      ['line', { x1: '32', y1: '32', x2: '44', y2: '32', 'stroke-width': '5', ...STROKE }],
    ],
    64,
  );
  svg.classList.add('bdj-clock');
  return svg;
}
