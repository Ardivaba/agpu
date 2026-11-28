// The freezer's film: slide, dash a rival off the ice, come in as the outer ring cracks, dash a second rival into the gap it left, come in again as the next ring goes, and stand alone on what is left.
const N = 13, SIZE = 2, SPAN = N * SIZE / 2, C = Math.SQRT1_2, GONE = -9, NEVER = 99;
const picture = ([x, z]) => [C * (x - z), -C * (x + z)];
const ring = (cx, cz) => Math.max(Math.abs(cx - 6), Math.abs(cz - 6));
const centre = cell => [(cell % N + 0.5) * SIZE - SPAN, (Math.floor(cell / N) + 0.5) * SIZE - SPAN];

export default {
  name: 'freezer', storey: 1,
  seats: [
    { at: [-4.6, -4], look: [1, 1], keys: [[-2, ''], [0, 'RU'], [0.75, 'RD'], [1.33, 'R'], [1.67, 'RA'], [1.83, 'L'], [2.3, ''], [3.3, 'L'], [4.75, 'LA'], [4.8333, 'R'], [5.4, ''], [6.3, 'R'], [6.8, 'L'], [7.2, 'U'], [7.55, 'D'], [7.9, ''], [8.9, 'T']] },
    { at: [5.5, -1.25], look: [1, 0], keys: [[-2, ''], [-0.4, 'R'], [-0.3, '']] },
    { at: [-6.5, -1.3], look: [1, 0], keys: [[-2, ''], [2.9, 'R'], [3.5, 'L'], [3.9, '']] },
  ],
  ice: (cx, cz) => {
    const [r] = picture(centre(cx + cz * N)), far = ring(cx, cz), wobble = ((cx * 7 + cz * 13) % 5) * 0.05;
    if (far > 3) return GONE;
    if (far == 3) return 4.0 + 0.5 * (r + 8.49) / 16.98 + wobble;
    if (far == 2) return 7.7 + 0.4 * (r + 5.66) / 11.32 + wobble;
    return NEVER;
  },
  camera: { distance: 15, pitch: 42, at: [0, -0.5], follow: 0.5 },
};
