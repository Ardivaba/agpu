// The flood's own things: the water, the eight boats, the mines and the crates. The basin is the world's.
import path from 'node:path';

export const packs = ({ source, downloads }) => ({
  palm: { dir: path.join(downloads, 'POLYGON_Palm_City_SourceFiles_v3', 'SourceFiles'), fbx: 'Models', lists: ['MaterialList_PolygonPalmCity.txt'], prefix: 'palm_' },
  mil: { dir: path.join(source, 'POLYGON_Military_SourceFiles_v5 (1)'), fbx: 'Fbx', lists: ['MaterialList_PolygonMilitary.txt'], prefix: 'mil_' },
});

export const assets = {
  flood_flamingo: 'palm:SM_Prop_Inflatable_01', flood_hotdog: 'palm:SM_Prop_Inflatable_05', flood_lobster: 'palm:SM_Prop_Inflatable_06', flood_donut: 'palm:SM_Prop_Inflatable_02',
  flood_mine: 'palm:SM_Prop_Buoy_02', flood_crate: 'mil:SM_Prop_Crate_Cube_01',
};

// a seat's hull is HULLS[seat % 4] (Flood.HullOf); turn: the model's bow against +Z; rides: its origin over the water
const HULLS = [
  { key: 'flood_flamingo', size: 1.5, turn: 0, rides: -0.1, high: 0.4 },
  { key: 'flood_hotdog', size: 0.85, turn: 0, rides: -0.08, high: 0.62 },
  { key: 'flood_lobster', size: 0.75, turn: 0, rides: -0.06, high: 0.5 },
  { key: 'flood_donut', size: 1.5, turn: 0, rides: -0.1, high: 0.33 },
];
const SEATS = 8, MINES = 8, CRATES = 3;

export default function ({ scene, add, place, catalog, level }) {
  const hidden = level(2) - 80;
  const piece = (key, part) => {
    const asset = place(key, 0, 0, 0, { y: hidden, scale: 0.004, shadows: true });
    for (const e of scene.entities.slice(-asset.parts.length)) e.components = [{ type: 'FloodPiece', ...part }];
  };
  add({ name: 'flood', position: [0, level(2), 0], components: [{ type: 'Flood' }] });
  add({ name: 'flood water', position: [0, level(2), 0], components: [{ type: 'FloodWater' }] });
  for (let seat = 0; seat < SEATS; seat++) { const hull = HULLS[seat % HULLS.length]; piece(hull.key, { Kind: 0, Index: seat, Size: hull.size, Turn: hull.turn, Rides: hull.rides, High: hull.high }); }
  for (let i = 0; i < MINES; i++) piece('flood_mine', { Kind: 1, Index: i, Size: 0.7, Turn: 0, Rides: 0.12 });
  for (let i = 0; i < CRATES; i++) piece('flood_crate', { Kind: 2, Index: i, Size: 0.8, Turn: 0, Rides: -0.26 });
}
