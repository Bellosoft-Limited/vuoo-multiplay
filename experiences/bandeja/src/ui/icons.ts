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

/** A speaker in the text colour: with sound waves when the sound is on, crossed out when it is off. */
export function createSoundIcon(doc: Document, on: boolean): SVGSVGElement {
  const speaker: IconShape = [
    'path',
    { d: 'M4 9 H8 L13 4.5 V19.5 L8 15 H4 Z', fill: 'currentColor', stroke: 'none' },
  ];
  const marks: IconShape[] = on
    ? [
        ['path', { d: 'M16 9 Q18 12 16 15', 'stroke-width': '2', ...STROKE }],
        ['path', { d: 'M18.5 6.5 Q22.5 12 18.5 17.5', 'stroke-width': '2', ...STROKE }],
      ]
    : [
        ['line', { x1: '16', y1: '9', x2: '22', y2: '15', 'stroke-width': '2', ...STROKE }],
        ['line', { x1: '22', y1: '9', x2: '16', y2: '15', 'stroke-width': '2', ...STROKE }],
      ];
  return drawIcon(doc, [speaker, ...marks], 24);
}
