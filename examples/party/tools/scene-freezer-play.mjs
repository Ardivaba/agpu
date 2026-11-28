// The freezer's ice: Freezer.N x Freezer.N square tiles, 2 m each, their tops at the storey's level. Every tile
// carries an IceTile with its cell (x + z * N), and the Freezer component runs them.
const N = 13, SIZE = 2, GAP = 0.05, THICK = 0.4;

export default function ({ scene, add, level }) {
  scene.materials.push({ name: 'ice', color: [0.5, 0.74, 0.9, 1], emissive: [0.012, 0.03, 0.045], roughness: 0.16, metallic: 0 });
  scene.materials.push({ name: 'ice_pale', color: [0.66, 0.85, 0.96, 1], emissive: [0.016, 0.034, 0.048], roughness: 0.2, metallic: 0 });
  scene.meshes.push({ name: 'ice_tile', primitive: 'box', size: [SIZE - GAP, THICK, SIZE - GAP] });
  const top = level(1);
  for (let z = 0; z < N; z++)
    for (let x = 0; x < N; x++)
      add({
        name: 'ice tile', mesh: 'ice_tile', material: (x + z) % 2 ? 'ice' : 'ice_pale', castShadows: false,
        position: [(x + 0.5) * SIZE - N * SIZE / 2, top - THICK / 2, (z + 0.5) * SIZE - N * SIZE / 2],
        components: [{ type: 'IceTile', Cell: x + z * N }],
      });
  add({ name: 'freezer rule', position: [0, top, 0], components: [{ type: 'Freezer' }] });
}
