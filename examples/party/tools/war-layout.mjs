// war-layout.mjs — what the scenery adds to the sand table's layout (tools/war-table.mjs): the storey, the rim, the
// room's painted sheets and where the light hangs. The art (tools/war-art.mjs) and the scenery (tools/scene-war.mjs) read it.
import crypto from 'node:crypto';
import { HALF, COVER, SPAWN_RING } from './war-table.mjs';

export const STOREY = 6, Y = -STOREY * 14;
export const PALETTE = { sand: '#94875c', earth: '#7a6644', grass: '#6f7a45', olive: '#4d5a33', ink: '#27241c', red: '#a8392b', blue: '#2e4f86', cream: '#e9dfc0', brass: '#b08d3c', chalk: '#e8ecdf' };
export const rgb = hex => [1, 3, 5].map(i => +(parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4));
/** The table's rim outside the play square: how wide and how high, and how far its apron hangs on the camera's sides. */
export const RIM = { wide: 0.6, high: 0.35, drop: 1.4 };
/** The map squares painted on the table: `GRID` metres a square, lettered along x and numbered along z. */
export const GRID = 2;
/** Painted sheets: metres wide and high, and the pixels they are drawn at. */
export const WALLMAP = { wide: 12, high: 5, pixels: [2048, 853] }, BOARD = { wide: 5.4, high: 3, pixels: [1440, 800] }, BANNER = { wide: 1.3, high: 3.2, pixels: [260, 640] }, SCOPE = { pixels: 512 }, PANEL = { pixels: [1024, 256] };
/** The lamps over the table: (x, z) and their height over it. No fitting hangs under them. */
export const LAMPS = { high: 12.4, at: [[-6.5, -6.5], [6.5, -6.5], [-6.5, 6.5], [6.5, 6.5]] };
/** Where the eight seats start (War.SpawnAt). */
export const SPAWNS = Array.from({ length: 8 }, (_, k) => { const turn = 2 * Math.PI * (k * 3 % 8) / 8 + 0.3927; return [Math.sin(turn) * SPAWN_RING, Math.cos(turn) * SPAWN_RING]; });

export const ART = { terrain: 'textures/war_terrain.png', wallmap: 'textures/war_wallmap.png', board: 'textures/war_blackboard.png', banner: 'textures/war_banner.png', scope: 'textures/war_scope.png', panel: 'textures/war_panel.png', stamp: 'textures/war_art.json' };
/** What the art was drawn from: the scenery says when the table has moved since. */
export const stamp = () => crypto.createHash('sha1').update(JSON.stringify([HALF, COVER, SPAWN_RING, GRID, PALETTE, 3])).digest('hex').slice(0, 12);
