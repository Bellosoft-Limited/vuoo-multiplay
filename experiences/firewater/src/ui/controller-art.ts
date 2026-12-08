// Original phone art drawn in code (GDD §7): the flame and the droplet with faces, hearts, gems and the control icons.
// Every shape is decorative (`aria-hidden`); the text and accessible names come from the catalogs.
import type { Element } from '../contracts.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

type Attributes = Record<string, string | number>;

function svg(doc: Document, viewBox: string, className = ''): SVGSVGElement {
  const node = doc.createElementNS(SVG_NS, 'svg');
  node.setAttribute('viewBox', viewBox);
  node.setAttribute('aria-hidden', 'true');
  node.setAttribute('focusable', 'false');
  if (className) node.setAttribute('class', className);
  return node;
}

function shape(doc: Document, tag: string, attributes: Attributes): SVGElement {
  const node = doc.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
}

/** Outline of each character in a 100 × 120 box: a flame with a curling tip, and a round droplet. */
const BODY_PATH: Readonly<Record<Element, string>> = {
  fire: 'M52 4C60 22 86 36 86 72C86 99 70 116 50 116C30 116 14 99 14 72C14 52 26 42 31 26C37 38 41 44 45 47C44 32 45 18 52 4Z',
  water: 'M50 6C60 28 86 50 86 77C86 99 70 116 50 116C30 116 14 99 14 77C14 50 40 28 50 6Z',
};

/** The lighter heart of the flame and the shine of the droplet. */
const INNER_PATH: Readonly<Record<Element, string>> = {
  fire: 'M51 46C56 60 72 68 72 86C72 101 62 110 50 110C38 110 28 101 28 87C28 76 35 70 38 61C42 69 46 72 48 73C47 64 48 55 51 46Z',
  water: 'M30 78C30 66 37 55 42 48C38 60 36 68 37 80C37 86 33 88 31 86C30 84 30 81 30 78Z',
};

const BODY_COLORS: Readonly<Record<Element, { body: string; inner: string; cheek: string }>> = {
  fire: { body: '#ff7a1f', inner: '#ffd34d', cheek: '#ff4f2e' },
  water: { body: '#3ea4ff', inner: '#d4f1ff', cheek: '#7cc8ff' },
};

/**
 * The player's character. With `face`, in full colour with eyes and a smile; without it, a plain silhouette in
 * `currentColor` (the phone's background watermark).
 */
export function characterArt(
  doc: Document,
  element: Element,
  options: { face: boolean; className?: string },
): SVGSVGElement {
  const root = svg(doc, '0 0 100 120', options.className);
  if (!options.face) {
    root.append(shape(doc, 'path', { d: BODY_PATH[element], fill: 'currentColor' }));
    return root;
  }
  const colors = BODY_COLORS[element];
  root.append(
    shape(doc, 'path', { d: BODY_PATH[element], fill: colors.body }),
    shape(doc, 'path', {
      d: INNER_PATH[element],
      fill: colors.inner,
      opacity: element === 'water' ? 0.7 : 1,
    }),
  );
  for (const x of [39, 61]) {
    root.append(
      shape(doc, 'ellipse', { cx: x, cy: 80, rx: 6.5, ry: 8.5, fill: '#ffffff' }),
      shape(doc, 'ellipse', { cx: x + 1.5, cy: 82, rx: 3.5, ry: 4.5, fill: '#1d2033' }),
      shape(doc, 'circle', { cx: x + 3, cy: 79.5, r: 1.4, fill: '#ffffff' }),
    );
  }
  root.append(
    shape(doc, 'ellipse', { cx: 30, cy: 93, rx: 5, ry: 3, fill: colors.cheek, opacity: 0.55 }),
    shape(doc, 'ellipse', { cx: 70, cy: 93, rx: 5, ry: 3, fill: colors.cheek, opacity: 0.55 }),
    shape(doc, 'path', {
      d: 'M44 95Q50 100 56 95',
      fill: 'none',
      stroke: '#1d2033',
      'stroke-width': 2.6,
      'stroke-linecap': 'round',
    }),
  );
  return root;
}

/** One heart: filled while the player still has it, an outline once it is lost. */
export function heartArt(doc: Document, filled: boolean): SVGSVGElement {
  const root = svg(doc, '0 0 24 24', 'fw-ph-heart');
  root.dataset.filled = String(filled);
  root.append(
    shape(doc, 'path', {
      d: 'M12 20.5C12 20.5 3 14.6 3 8.6C3 5.6 5.3 3.5 7.9 3.5C9.8 3.5 11.2 4.6 12 6.1C12.8 4.6 14.2 3.5 16.1 3.5C18.7 3.5 21 5.6 21 8.6C21 14.6 12 20.5 12 20.5Z',
      fill: filled ? '#ff4d6d' : 'none',
      stroke: filled ? '#ffffff' : 'rgba(255,255,255,0.7)',
      'stroke-width': 1.8,
      'stroke-linejoin': 'round',
    }),
  );
  return root;
}

/** A gem of the element: angular for Fire, round for Water (GDD §7). */
export function gemArt(doc: Document, element: Element): SVGSVGElement {
  const root = svg(doc, '0 0 24 24', 'fw-ph-gem');
  if (element === 'fire') {
    root.append(
      shape(doc, 'path', { d: 'M12 2L21 10L12 22L3 10Z', fill: '#ff5a3c', stroke: '#ffffff' }),
      shape(doc, 'path', { d: 'M12 2L15 10L12 22L9 10Z', fill: '#ffb199', opacity: 0.8 }),
    );
  } else {
    root.append(
      shape(doc, 'circle', { cx: 12, cy: 12, r: 9, fill: '#38c6ff', stroke: '#ffffff' }),
      shape(doc, 'ellipse', { cx: 9, cy: 8.5, rx: 3.2, ry: 2.2, fill: '#e3f8ff', opacity: 0.9 }),
    );
  }
  return root;
}

/** Rounded arrow head pointing left or right, for the two move zones. */
export function arrowArt(doc: Document, direction: 'left' | 'right'): SVGSVGElement {
  const root = svg(doc, '0 0 40 40');
  root.append(
    shape(doc, 'path', {
      d: direction === 'left' ? 'M11 20L29 8V32Z' : 'M29 20L11 8V32Z',
      fill: 'currentColor',
      stroke: 'currentColor',
      'stroke-width': 5,
      'stroke-linejoin': 'round',
    }),
  );
  return root;
}

/** An upward arrow over a short ground line, for the jump zone. */
export function jumpArt(doc: Document): SVGSVGElement {
  const root = svg(doc, '0 0 40 40');
  root.append(
    shape(doc, 'path', {
      d: 'M20 5L32 18H25V27H15V18H8Z',
      fill: 'currentColor',
      stroke: 'currentColor',
      'stroke-width': 3,
      'stroke-linejoin': 'round',
    }),
    shape(doc, 'path', {
      d: 'M9 34H31',
      stroke: 'currentColor',
      'stroke-width': 4,
      'stroke-linecap': 'round',
    }),
  );
  return root;
}

/** A lever on its base, for the action zone (levers are what Action toggles). */
export function actionArt(doc: Document): SVGSVGElement {
  const root = svg(doc, '0 0 40 40');
  root.append(
    shape(doc, 'path', {
      d: 'M17 29L27 11',
      stroke: 'currentColor',
      'stroke-width': 4,
      'stroke-linecap': 'round',
    }),
    shape(doc, 'circle', { cx: 27.5, cy: 10, r: 5, fill: 'currentColor' }),
    shape(doc, 'rect', { x: 7, y: 28, width: 26, height: 7, rx: 3.5, fill: 'currentColor' }),
  );
  return root;
}

/** A phone turning sideways, for the rotate hint. */
export function rotateArt(doc: Document): SVGSVGElement {
  const root = svg(doc, '0 0 64 64', 'fw-ph-rotate-art');
  root.append(
    shape(doc, 'rect', {
      x: 22,
      y: 6,
      width: 20,
      height: 36,
      rx: 4,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 3,
    }),
    shape(doc, 'path', {
      d: 'M12 46C14 54 22 58 30 58M30 58L25 53M30 58L25 62',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 3,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    }),
  );
  return root;
}
