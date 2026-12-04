import type { TrackSpec } from '../track.js';

/**
 * The circuit from the "Slot Circuit Sketch", scaled into 1600 × 900. Medium: a mix of bends and an S.
 * A few points are moved up to 12 px from the sketch so the tightest bends keep a radius of about 80 px,
 * enough for five lanes, and the list starts at the sketch's second point so the start/finish line sits in
 * the middle of the top straight.
 */
export const classic: TrackSpec = {
  points: [
    [613, 124],
    [341, 144],
    [212, 256],
    [197, 409],
    [273, 523],
    [390, 504],
    [454, 363],
    [548, 309],
    [640, 368],
    [632, 505],
    [544, 606],
    [562, 722],
    [715, 770],
    [1021, 776],
    [1305, 770],
    [1402, 688],
    [1361, 579],
    [1225, 511],
    [1106, 409],
    [1038, 239],
    [919, 130],
  ],
};
