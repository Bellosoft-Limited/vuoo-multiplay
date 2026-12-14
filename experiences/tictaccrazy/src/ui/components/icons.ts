// Small stroke icons drawn as inline SVG. They carry no text, so a control that holds one keeps the exact label
// its screen readers (and the tests) read. Paths are on a 24 x 24 grid.
const SVG_NS = 'http://www.w3.org/2000/svg';

/** An n x n board drawn as dots (round caps on zero-length strokes). */
const dots = (n: number): string => {
  const at = Array.from({ length: n }, (_, i) => 4 + (16 * i) / (n - 1));
  return at.flatMap((y) => at.map((x) => `M${x.toFixed(2)} ${y.toFixed(2)}h.01`)).join('');
};

const PATHS: Record<string, string> = {
  push: 'M3 12h12M11 7l5 5-5 5M19 4v16',
  /** One mark enters and pushes the line, one cell at a time. */
  pushStep: 'M3 12h6M6 9l3 3-3 3M12 7h9v10h-9zM16.5 7v10',
  /** The mark slides far, along a trail, until it meets the first mark. */
  slide: 'M2 12h3M7 12h3M12 12h4M14 8l4 4-4 4M21 5v14',
  ghost: 'M5 21V10a7 7 0 0 1 14 0v11l-3-2-2 2-2-2-2 2-2-2zM9.5 10h.01M14.5 10h.01',
  bolt: 'M13 2 4 14h7l-1 8 9-12h-7z',
  trophy: 'M7 4h10v6a5 5 0 0 1-10 0zM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3M12 15v4M8 21h8',
  single: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM11 9l1-1v8',
  users:
    'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20v-1a5 5 0 0 1 10 0v1M16 5.5a3 3 0 0 1 0 5.5M18 14a5 5 0 0 1 3 5v1',
  grid: 'M4 4h16v16H4zM4 9.3h16M4 14.7h16M9.3 4v16M14.7 4v16',
  timer: 'M12 8v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9 1h6',
  hash: 'M5 9h14M5 15h14M10 4 8 20M16 4l-2 16',
  infinity: 'M7 8a4 4 0 1 0 0 8c4 0 6-8 10-8a4 4 0 1 1 0 8c-4 0-6-8-10-8z',
  crown: 'M3 18 2 7l5 4 5-7 5 7 5-4-1 11zM4 21h16',
  robot:
    'M12 3v3M5 8h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM8.5 13h.01M15.5 13h.01M9 17h6',
  check: 'M5 12.5 10 17.5 19 7',
  hourglass: 'M6 3h12M6 21h12M7 3c0 5 3 6 5 9-2 3-5 4-5 9M17 3c0 5-3 6-5 9 2 3 5 4 5 9',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  volume: 'M4 9v6h4l5 4V5L8 9zM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12',
  menu: 'M12 5h.01M12 12h.01M12 19h.01',
  restart: 'M4 12a8 8 0 1 0 3-6.2M4 4v4h4',
  exit: 'M10 4H5v16h5M14 8l4 4-4 4M18 12H9',
  star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
  lightbulb:
    'M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z',
  minus: 'M6 12h12',
  plus: 'M12 6v12M6 12h12',
  play: 'M7 4.5v15l12-7.5z',
  grid3: dots(3),
  grid4: dots(4),
  grid5: dots(5),
};

export type IconName =
  | 'push'
  | 'pushStep'
  | 'slide'
  | 'ghost'
  | 'bolt'
  | 'trophy'
  | 'single'
  | 'users'
  | 'grid'
  | 'timer'
  | 'hash'
  | 'infinity'
  | 'crown'
  | 'robot'
  | 'check'
  | 'hourglass'
  | 'eye'
  | 'volume'
  | 'menu'
  | 'restart'
  | 'exit'
  | 'star'
  | 'lightbulb'
  | 'minus'
  | 'plus'
  | 'play'
  | 'grid3'
  | 'grid4'
  | 'grid5';

export function icon(doc: Document, name: IconName, className = ''): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `vm-icon${className ? ` ${className}` : ''}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = doc.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', PATHS[name] ?? '');
  svg.append(path);
  return svg;
}

/** The two team marks, drawn thick: an X and a ring. */
export function teamMark(doc: Document, team: 'X' | 'O', className = ''): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `vm-team-mark vm-team-mark-${team}${className ? ` ${className}` : ''}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = doc.createElementNS(SVG_NS, team === 'X' ? 'path' : 'circle');
  if (team === 'X') path.setAttribute('d', 'M4.5 4.5l15 15M19.5 4.5l-15 15');
  else {
    path.setAttribute('cx', '12');
    path.setAttribute('cy', '12');
    path.setAttribute('r', '7.5');
  }
  svg.append(path);
  return svg;
}

export const ICON_CSS = `
.vm-icon { width: 1.25em; height: 1.25em; flex: none; fill: none; stroke: currentColor; stroke-width: 2;
  stroke-linecap: round; stroke-linejoin: round; }
.vm-team-mark { width: 1.5em; height: 1.5em; flex: none; fill: none; stroke-width: 6; stroke-linecap: round; }
.vm-team-mark-X { stroke: var(--vm-banner-x); }
.vm-team-mark-O { stroke: var(--vm-banner-o); }
`;
