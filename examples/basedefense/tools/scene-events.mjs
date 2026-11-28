// scene-events.mjs — the supply drop's pieces (Code/Events.gsx): a crate, the canopy it hangs from and its flare lie
// hidden in the scene, and EventPiece brings them to where the drop is.
export default function ({ place, add }) {
  place('crate_a', 0, 0, 20, { y: -90, scale: 1.5, components: [{ type: 'EventPiece', Part: 0, Size: 1.5 }] });
  place('tent_dome', 0, 0, 0, { y: -90, scale: 1.25, shadows: false, components: [{ type: 'EventPiece', Part: 1, Size: 1.25 }] });
  add({ name: 'supply flare', position: [0, -90, 0], components: [{ type: 'SyntyLamp', Tint: [1, 0.25, 0.12, 1], Intensity: 3.2, Range: 13, Shadows: true, Flicker: 0.4, SourceRadius: 0.2 }, { type: 'EventPiece', Part: 2 }] });
}
