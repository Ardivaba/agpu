// The Flood's floaters: balls and planks by density against water (0.016387 kg per cubic inch); some float, some bob,
// some sink. Full world gravity (the room is solid); Flood.OnPhysicsStep adds buoyancy and drag.
const WATER = 0.016387;
const floats = [];
rooms.filter((r) => r.floats).forEach((r) => {
  const at = (x, y, z) => [r.pos[0] + x, r.pos[1] + y, r.pos[2] - HALF + z];
  const ball = (x, y, rad, rel, mat) => floats.push({ name: `Floater ${r.number}.${floats.length + 1}`, pos: at(x, y, rad + 1), r: rad, mat,
    mass: +(WATER * rel * (4 / 3) * Math.PI * rad ** 3).toFixed(3) });
  const plank = (x, y, rel) => floats.push({ name: `Floater ${r.number}.${floats.length + 1}`, pos: at(x, y, 7), plank: true,
    mass: +(WATER * rel * 12 * 24 * 12).toFixed(3) });
  ball(60, -90, 12, 0.3, 'rubber'); ball(110, 70, 10, 0.3, 'rubber'); ball(-40, 120, 8, 0.25, 'rubber'); ball(140, -140, 16, 0.35, 'rubber');
  ball(-100, -110, 10, 0.8, 'bone'); ball(30, 150, 8, 0.85, 'bone'); ball(150, 30, 12, 0.75, 'bone');
  ball(-140, 40, 8, 3.0, 'chrome'); ball(40, -150, 12, 1.5, 'chrome');
  plank(-70, -150, 0.45); plank(110, 140, 0.5); plank(-150, -20, 0.55);
});
// ---- entities
floats.forEach((f) => obj({ name: f.name, pos: f.pos, mesh: f.plank ? 'brick' : `ball${f.r}`, material: f.plank ? 'brick' : f.mat, float: f }));
// ---- body
    if (o.float) e.body = o.float.plank
      ? { type: 'dynamic', shape: 'box', size: sizeInt([12, 24, 12]), mass: o.float.mass, friction: 0.6, restitution: 0.2 }
      : { type: 'dynamic', shape: 'sphere', radius: r6(o.float.r * INCH), mass: o.float.mass, friction: 0.5, restitution: 0.4 };
