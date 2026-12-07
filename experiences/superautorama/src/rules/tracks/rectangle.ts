import type { TrackSpec } from '../track.js';

/**
 * Beginner: a rounded rectangle, two long straights and two short ones joined by four corners of about 130 px
 * radius (about 110 px where the spline meets the straights). Their limit is about 88% of the top speed at
 * difficulty 1: full throttle all the way flies off, a short lift before each corner is enough. Start/finish in the
 * middle of the bottom straight.
 */
export const rectangle: TrackSpec = {
  points: [
    [800, 737],
    [917, 737],
    [1034, 737],
    [1150, 737],
    [1267, 737],
    [1301, 733],
    [1332, 720],
    [1359, 699],
    [1380, 672],
    [1393, 641],
    [1397, 607],
    [1397, 502],
    [1397, 398],
    [1397, 293],
    [1393, 259],
    [1380, 228],
    [1359, 201],
    [1332, 180],
    [1301, 167],
    [1267, 163],
    [1150, 163],
    [1034, 163],
    [917, 163],
    [800, 163],
    [683, 163],
    [567, 163],
    [450, 163],
    [333, 163],
    [299, 167],
    [268, 180],
    [241, 201],
    [220, 228],
    [207, 259],
    [203, 293],
    [203, 398],
    [203, 502],
    [203, 607],
    [207, 641],
    [220, 672],
    [241, 699],
    [268, 720],
    [299, 733],
    [333, 737],
    [450, 737],
    [567, 737],
    [683, 737],
  ],
};
