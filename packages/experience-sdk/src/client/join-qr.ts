import qrcode from 'qrcode-generator';

// Join QR Code for experience screens (SDK 1.2): the experience places it, the SDK draws it. Plain DOM SVG,
// always black on white (QR readers expect dark modules on a light background), sharp at any size.

/** Mandatory white margin of the QR Code specification, in modules. */
const QUIET_ZONE = 4;
const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * SVG of the QR Code for `text` (level M: tolerates glare on a screen), created in `doc`. Size it with CSS; it keeps
 * its aspect ratio. `label` is the accessible name (for example "Join QR Code: <url>", translated).
 */
export function createJoinQr(doc: Document, text: string, label: string): SVGSVGElement {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const size = qr.getModuleCount();
  const side = size + QUIET_ZONE * 2;
  const parts: string[] = [];
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      if (qr.isDark(row, column)) {
        parts.push(`M${String(column + QUIET_ZONE)} ${String(row + QUIET_ZONE)}h1v1h-1z`);
      }
    }
  }
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${String(side)} ${String(side)}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', label);
  const background = doc.createElementNS(SVG_NS, 'rect');
  background.setAttribute('width', String(side));
  background.setAttribute('height', String(side));
  background.setAttribute('fill', '#ffffff');
  const modules = doc.createElementNS(SVG_NS, 'path');
  modules.setAttribute('d', parts.join(''));
  modules.setAttribute('fill', '#000000');
  svg.append(background, modules);
  return svg;
}
