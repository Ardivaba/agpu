import assert from 'node:assert/strict';

// Independent double-precision geometry model. This checks the proposed representation,
// not native float precision, shader execution, terrain content, or frame-rate performance.
const add = (a, b) => a.map((v, i) => v + b[i]);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const scale = (a, s) => a.map(v => v * s);
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = a => Math.hypot(...a);
const unit = a => scale(a, 1 / length(a));
const distance = (a, b) => length(sub(a, b));
const close = (a, b, tolerance, message) => assert(distance(a, b) < tolerance, `${message}: ${distance(a, b)}`);
let seed = 0x58261907;
const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 0x100000000);
const randomDirection = () => unit([random() * 2 - 1, random() * 2 - 1, random() * 2 - 1]);

function bend(chart, radius) {
	if (!radius) return chart;
	const arc = Math.hypot(chart[0], chart[2]);
	const angle = arc / radius;
	const radial = radius + chart[1];
	const factor = arc > 1e-12 ? Math.sin(angle) / arc * radial : radial / radius;
	return [chart[0] * factor, chart[1] * Math.cos(angle) - 2 * radius * Math.sin(angle / 2) ** 2, chart[2] * factor];
}

function unbend(point, radius) {
	if (!radius) return point;
	const radial = add(point, [0, radius, 0]);
	const horizontal = Math.hypot(point[0], point[2]);
	const angle = Math.atan2(horizontal, radial[1]);
	const height = (2 * radius * point[1] + dot(point, point)) / (length(radial) + radius);
	if (horizontal < 1e-12) return [radial[1] < 0 ? Math.PI * radius : 0, height, 0];
	return [point[0] / horizontal * angle * radius, height, point[2] / horizontal * angle * radius];
}

function direction(chart, vector, radius, inverse = false) {
	const arc = Math.hypot(chart[0], chart[2]);
	if (!radius || arc < 1e-12) return vector;
	const radial = [chart[0] / arc, 0, chart[2] / arc];
	const angle = arc / radius * (inverse ? -1 : 1);
	const horizontal = dot(vector, radial);
	return add(add(vector, scale(radial, horizontal * (Math.cos(angle) - 1) + vector[1] * Math.sin(angle))),
		[0, vector[1] * (Math.cos(angle) - 1) - horizontal * Math.sin(angle), 0]);
}

function normal(chart, vector, radius, inverse = false) {
	if (!radius) return unit(vector);
	const arc = Math.hypot(chart[0], chart[2]);
	const angle = arc / radius;
	const radialAxis = arc > 1e-12 ? [chart[0] / arc, 0, chart[2] / arc] : [1, 0, 0];
	const radialScale = 1 + chart[1] / radius;
	const azimuthScale = radialScale * (angle > 1e-12 ? Math.sin(angle) / angle : 1);
	const v = inverse ? direction(chart, vector, radius, true) : vector;
	const radial = scale(radialAxis, dot(v, radialAxis));
	const up = [0, v[1], 0];
	const azimuth = sub(sub(v, up), radial);
	const result = add(add(scale(radial, inverse ? radialScale : 1 / radialScale),
		scale(azimuth, inverse ? azimuthScale : 1 / azimuthScale)), up);
	return unit(inverse ? result : direction(chart, result, radius));
}

function differential(chart, vector, radius, inverse = false) {
	if (!radius) return vector;
	const arc = Math.hypot(chart[0], chart[2]);
	const angle = arc / radius;
	const axis = arc > 1e-12 ? [chart[0] / arc, 0, chart[2] / arc] : [1, 0, 0];
	const radialScale = 1 + chart[1] / radius;
	const azimuthScale = radialScale * (angle > 1e-12 ? Math.sin(angle) / angle : 1);
	const v = inverse ? direction(chart, vector, radius, true) : vector;
	const radial = scale(axis, dot(v, axis));
	const up = [0, v[1], 0];
	const result = add(add(scale(radial, inverse ? 1 / radialScale : radialScale),
		scale(sub(sub(v, radial), up), inverse ? 1 / azimuthScale : azimuthScale)), up);
	return inverse ? result : direction(chart, result, radius);
}

function frame(center, radius, up, renderRadius) {
	const right = unit(cross(Math.abs(up[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], up));
	return { center, radius, renderRadius, right, up, forward: cross(right, up) };
}
const toBasis = (f, v) => [dot(v, f.right), dot(v, f.up), dot(v, f.forward)];
const fromBasis = (f, v) => add(add(scale(f.right, v[0]), scale(f.up, v[1])), scale(f.forward, v[2]));
const observerChart = (f, canonical) => unbend(sub(toBasis(f, sub(canonical, f.center)), [0, f.radius, 0]), f.radius);
const canonicalPoint = (f, chart) => add(f.center, fromBasis(f, add(bend(chart, f.radius), [0, f.radius, 0])));
const renderPoint = (f, canonical) => f.renderRadius === f.radius
	? sub(toBasis(f, sub(canonical, f.center)), [0, f.radius, 0]) : bend(observerChart(f, canonical), f.renderRadius);
const inversePoint = (f, world) => f.renderRadius === f.radius
	? add(f.center, fromBasis(f, add(world, [0, f.radius, 0]))) : canonicalPoint(f, unbend(world, f.renderRadius));
const renderDirection = (f, p, v) => direction(observerChart(f, p), direction(observerChart(f, p), toBasis(f, v), f.radius, true), f.renderRadius);
const inverseDirection = (f, p, v) => fromBasis(f, direction(unbend(p, f.renderRadius), direction(unbend(p, f.renderRadius), v, f.renderRadius, true), f.radius));
const renderNormal = (f, p, n) => normal(observerChart(f, p), normal(observerChart(f, p), toBasis(f, n), f.radius, true), f.renderRadius);

const counters = { points: 0, jacobians: 0, walkingSteps: 0, bodyCases: 0 };
let maximumRoundTrip = 0;
let maximumTangentDot = 0;
let maximumVelocityDerivative = 0;
for (let i = 0; i < 6000; i++) {
	const radius = 300 + random() * 5000;
	const renderRadius = i % 5 === 0 ? 0 : radius / [1, 0.1, 0.35, 0.75][i % 4];
	const f = frame(scale(randomDirection(), 50000), radius, randomDirection(), renderRadius);
	const angle = random() * Math.PI * 2;
	const arc = random() * radius * Math.PI * 0.85;
	const chart = [Math.cos(angle) * arc, random() * 2000 - 25, Math.sin(angle) * arc];
	const p = canonicalPoint(f, chart);
	const world = renderPoint(f, p);
	maximumRoundTrip = Math.max(maximumRoundTrip, distance(inversePoint(f, world), p));
	close(inversePoint(f, world), p, 1e-7, 'point round trip');
	const vector = randomDirection();
	close(inverseDirection(f, world, renderDirection(f, p, vector)), vector, 1e-8, 'direction round trip');
	const n = randomDirection();
	const tangent = unit(cross(n, Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
	const step = 0.002;
	const mappedTangent = unit(sub(renderPoint(f, add(p, scale(tangent, step))), renderPoint(f, sub(p, scale(tangent, step)))));
	const error = Math.abs(dot(renderNormal(f, p, n), mappedTangent));
	maximumTangentDot = Math.max(maximumTangentDot, error);
	assert(error < 2e-5, `inverse-transpose normal must remain perpendicular: ${error}`);
	const velocity = differential(chart, differential(chart, toBasis(f, vector), f.radius, true), f.renderRadius);
	const finiteVelocity = scale(sub(renderPoint(f, add(p, scale(vector, step))), renderPoint(f, sub(p, scale(vector, step)))), 1 / (2 * step));
	maximumVelocityDerivative = Math.max(maximumVelocityDerivative, distance(velocity, finiteVelocity));
	close(velocity, finiteVelocity, 2e-5, 'physical velocity follows the full projection Jacobian');
	close(fromBasis(f, differential(chart, differential(chart, velocity, f.renderRadius, true), f.radius)), vector, 1e-8, 'velocity round trip');
	counters.points++;
	counters.jacobians++;
}

// Recentring crosses the old geographic antipode repeatedly, without integrating any chart coordinates.
for (const headingAngle of [0, 0.7, 1.9, 3.2]) {
	let up = [0, 1, 0];
	let heading = [Math.cos(headingAngle), 0, Math.sin(headingAngle)];
	let right = unit(cross(up, heading));
	const radius = 1300;
	const steps = 16000;
	const angle = Math.PI * 2 * 8 / steps;
	for (let i = 0; i < steps; i++) {
		const nextUp = unit(add(scale(up, Math.cos(angle)), scale(heading, Math.sin(angle))));
		heading = unit(sub(scale(heading, Math.cos(angle)), scale(up, Math.sin(angle))));
		const axis = cross(up, nextUp);
		right = unit(add(add(right, cross(axis, right)), scale(cross(axis, cross(axis, right)), 1 / (1 + dot(up, nextUp)))));
		up = nextUp;
		assert(Math.abs(dot(right, up)) < 1e-10, 'transported frame stays tangent');
		const f = { center: [0, -radius, 0], radius, right, up, forward: cross(right, up), renderRadius: i % 3 ? radius : 0 };
		const canonical = add(f.center, scale(up, radius + 1.65));
		close(renderPoint(f, canonical), [0, 1.65, 0], 1e-8, 'observer remains local while travelling');
		close(inversePoint(f, renderPoint(f, canonical)), canonical, 1e-8, 'flattening never moves physical observer');
		counters.walkingSteps++;
	}
	close(up, [0, 1, 0], 1e-9, 'eight complete circumnavigations return home');
}

// Full-curvature body changes are rigid: camera-relative distances and bearings cannot jump.
const camera = [3600, 2100, -4000];
const target = [-1250, 9000, 2100];
const cameraDirection = unit(sub(target, camera));
for (const [center, radius] of [[[0, -1300, 0], 1300], [[6200, 1100, -8400], 1050], [[-9000, 2800, -3000], 1700]]) {
	const f = frame(center, radius, unit(sub(camera, center)), radius);
	const relative = sub(renderPoint(f, target), renderPoint(f, camera));
	assert(Math.abs(length(relative) - distance(target, camera)) < 1e-8);
	close(unit(relative), toBasis(f, cameraDirection), 1e-10, 'body handoff preserves camera bearing');
	// A foreign body's objects must retain this same rigid map even when the active body is flattened.
	f.bodyId = 100;
	for (const curvedRadius of [0, radius * 3, radius * 100000]) {
		const active = { ...f, renderRadius: curvedRadius };
		const foreign = { ...active, renderRadius: active.radius };
		close(renderPoint(foreign, target), renderPoint(f, target), 1e-9, 'foreign body remains in rigid orbital space');
		close(inversePoint(foreign, renderPoint(foreign, target)), target, 1e-8, 'foreign owner inverse preserves canonical point');
	}
	// Includes the old undefined azimuthal antipode, using the exact rigid path.
	const antipode = sub(center, scale(f.up, radius + 40));
	close(inversePoint(f, renderPoint(f, antipode)), antipode, 1e-8, 'orbit antipode round trip');
	counters.bodyCases++;
}

// The selection model has no small body-count assumption, and a stable hysteresis band.
const bodies = Array.from({ length: 513 }, (_, id) => ({ id, center: [id * 10000, -1300, 0], radius: 1300 }));
const nearest = point => bodies.reduce((best, body) => Math.abs(distance(point, body.center) - body.radius)
	< Math.abs(distance(point, best.center) - best.radius) ? body : best);
assert.equal(nearest([5120000, 0, 0]).id, 512, 'last of 513 bodies must be selectable');
const select = (oldDistance, nextDistance, margin) => nextDistance + margin < oldDistance;
assert.equal(select(900, 850, 100), false);
assert.equal(select(900, 800, 100), false);
assert.equal(select(900, 799, 100), true);

console.log('PASS CPU canonical planet geometry', { ...counters, maximumRoundTrip, maximumTangentDot, maximumVelocityDerivative, bodies: bodies.length });
console.log('Independent geometry checks only; native precision, controller integration and visuals require their separate GPU tests.');
