import qrcode from 'qrcode-generator';
import { useMemo } from 'react';

// QR Code for the join URL. Only the public URL, with the room code: never a
// credential (ADR-0004). Generated in the browser, without network.

/** Mandatory white margin of the QR Code specification, in modules. */
export const QUIET_ZONE_MODULES = 4;

export interface QrMatrix {
  /** Side in modules, without the margin. */
  size: number;
  isDark(row: number, column: number): boolean;
}

/**
 * Level M (~15% redundancy): tolerates screen glare and worn print without growing the
 * modules too much; they need to stay large for reading from a distance.
 */
export function createQrMatrix(text: string): QrMatrix {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  return { size: qr.getModuleCount(), isDark: (row, column) => qr.isDark(row, column) };
}

/** SVG path with a 1×1 square per dark module, already offset by the margin. */
export function qrPath(matrix: QrMatrix): string {
  const parts: string[] = [];
  for (let row = 0; row < matrix.size; row++) {
    for (let column = 0; column < matrix.size; column++) {
      if (matrix.isDark(row, column)) {
        parts.push(`M${column + QUIET_ZONE_MODULES} ${row + QUIET_ZONE_MODULES}h1v1h-1z`);
      }
    }
  }
  return parts.join('');
}

interface QrCodeProps {
  value: string;
  /** Alternative text; the URL also appears readable next to the QR Code. */
  label: string;
  className?: string;
}

/**
 * SVG vector: sharp at any monitor size and in print. Always black on white,
 * even in the dark theme, because QR readers expect dark modules on a light background.
 */
export function QrCode({ value, label, className }: QrCodeProps) {
  const { side, path } = useMemo(() => {
    const matrix = createQrMatrix(value);
    return { side: matrix.size + QUIET_ZONE_MODULES * 2, path: qrPath(matrix) };
  }, [value]);

  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${String(side)} ${String(side)}`}
      shapeRendering="crispEdges"
      className={className}
      data-testid="room-qr-code"
    >
      <rect width={side} height={side} fill="#ffffff" />
      <path d={path} fill="#000000" />
    </svg>
  );
}
