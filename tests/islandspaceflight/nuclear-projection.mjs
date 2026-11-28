import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

// CPU geometry oracle for cropped blast volumes. This deliberately does not launch Vulkan or
// claim to execute GSharp. Independent ray/sphere intersections and sphere surface samples
// verify the projected rectangle, including the conservative near-plane fallback.
const f32 = Math.fround;
const add = (a, b) => f32(f32(a) + f32(b));
const sub = (a, b) => f32(f32(a) - f32(b));
const mul = (a, b) => f32(f32(a) * f32(b));
const div = (a, b) => f32(f32(a) / f32(b));
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

/** Camera-space sphere, +Z forward. Returns [minU,minV,maxU,maxV], or null. */
export function projectSphere(center, radius, zoom, aspect, width = 320, height = 180) {
	const [x, y, z] = center.map(f32);
	const r = f32(radius);
	if (add(z, r) <= 0) return null;
	if (sub(z, r) <= Math.max(0.0001, r * 0.0001)) return [0, 0, 1, 1];

	const denominator = sub(mul(z, z), mul(r, r));
	const slopes = (coordinate) => {
		const radicand = Math.max(add(mul(coordinate, coordinate), denominator), 0);
		const tangent = mul(r, f32(Math.sqrt(radicand)));
		const middle = mul(coordinate, z);
		return [div(sub(middle, tangent), denominator), div(add(middle, tangent), denominator)];
	};
	const horizontal = slopes(x).map(slope => add(mul(mul(slope, div(zoom, aspect)), 0.5), 0.5));
	const vertical = slopes(y).map(slope => add(mul(mul(slope, zoom), 0.5), 0.5));
	// Padding precedes offscreen rejection. Two low-resolution viewport texels are deliberately
	// conservative; the production renderer may additionally snap the rectangle to screen pixels.
	const bounds = [horizontal[0] - 2 / width, vertical[0] - 2 / height,
		horizontal[1] + 2 / width, vertical[1] + 2 / height];
	if (bounds[2] <= 0 || bounds[3] <= 0 || bounds[0] >= 1 || bounds[1] >= 1) return null;
	return bounds.map(value => clamp(value, 0, 1));
}

function normalized(vector) {
	const length = Math.hypot(...vector);
	return vector.map(value => value / length);
}

function rayHitsSphere(u, v, center, radius, zoom, aspect) {
	const direction = normalized([(u * 2 - 1) * aspect, v * 2 - 1, zoom]);
	const projected = center.reduce((sum, value, axis) => sum + value * direction[axis], 0);
	const perpendicularSquared = center.reduce((sum, value, axis) => {
		const perpendicular = value - projected * direction[axis];
		return sum + perpendicular * perpendicular;
	}, 0);
	const discriminant = radius * radius - perpendicularSquared;
	return discriminant >= 0 && projected + Math.sqrt(discriminant) > 0;
}

function contains(bounds, u, v) {
	return bounds !== null && u >= bounds[0] - 1e-7 && v >= bounds[1] - 1e-7
		&& u <= bounds[2] + 1e-7 && v <= bounds[3] + 1e-7;
}

function randomGenerator(seed) {
	return () => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return seed / 0x100000000;
	};
}

function checkCase(test, random, counters) {
	const { name, center, radius, zoom, aspect } = test;
	const bounds = projectSphere(center, radius, zoom, aspect);
	if (bounds !== null) {
		assert(bounds.every(Number.isFinite), `${name}: finite bounds`);
		assert(bounds[0] <= bounds[2] && bounds[1] <= bounds[3], `${name}: ordered bounds`);
	}
	if (test.full) assert.deepEqual(bounds, [0, 0, 1, 1], `${name}: full viewport fallback`);
	if (test.empty) assert.equal(bounds, null, `${name}: offscreen rejection`);

	// The oracle tests real projected surface points, rather than reproducing tangent extrema.
	const surfaceSamples = 256;
	const goldenAngle = Math.PI * (3 - Math.sqrt(5));
	for (let index = 0; index < surfaceSamples; index++) {
		const y = 1 - 2 * (index + 0.5) / surfaceSamples;
		const ring = Math.sqrt(1 - y * y);
		const angle = index * goldenAngle;
		const point = [center[0] + radius * ring * Math.cos(angle), center[1] + radius * y,
			center[2] + radius * ring * Math.sin(angle)];
		if (point[2] <= 0) continue;
		const u = 0.5 + point[0] / point[2] * zoom / aspect * 0.5;
		const v = 0.5 + point[1] / point[2] * zoom * 0.5;
		if (u < 0 || v < 0 || u > 1 || v > 1) continue;
		assert(contains(bounds, u, v), `${name}: surface sample outside crop ${JSON.stringify({ u, v, bounds })}`);
		counters.surfacePoints++;
	}

	// Screen rays are an independent check of visible coverage, including cameras inside spheres.
	for (let index = 0; index < 256; index++) {
		const u = random();
		const v = random();
		if (!rayHitsSphere(u, v, center, radius, zoom, aspect)) continue;
		assert(contains(bounds, u, v), `${name}: intersecting screen ray outside crop`);
		counters.visibleRays++;
	}
	counters.cases++;
	return bounds;
}

function checkCropRoundTrip() {
	const crop = projectSphere([7, -2, 45], 8, 1.35, 16 / 9);
	for (const [width, height] of [[320, 180], [224, 126], [184, 103], [160, 90]]) {
		for (let y = 0; y < height; y += 7) {
			for (let x = 0; x < width; x += 11) {
				const local = [(x + 0.5) / width, (y + 0.5) / height];
				const screen = local.map((value, axis) => crop[axis] + value * (crop[axis + 2] - crop[axis]));
				const reconstructed = screen.map((value, axis) => (value - crop[axis]) / (crop[axis + 2] - crop[axis]));
				assert(Math.abs(reconstructed[0] - local[0]) < 1e-12);
				assert(Math.abs(reconstructed[1] - local[1]) < 1e-12);
			}
		}
	}
}

function checkNaiveProjectionFails() {
	// A centre +/- radius/z approximation loses visible edge pixels for off-axis/near spheres.
	const center = [1, 0, 5];
	const radius = 2;
	const zoom = 1;
	const aspect = 1;
	const naiveMax = 0.5 + (center[0] + radius) / center[2] * 0.5;
	let missedSurface = false;
	for (let index = 0; index < 8192; index++) {
		const angle = index / 8192 * Math.PI * 2;
		const x = center[0] + radius * Math.cos(angle);
		const z = center[2] + radius * Math.sin(angle);
		const u = 0.5 + x / z * 0.5;
		if (u > naiveMax + 0.001 && u < 1) missedSurface = true;
	}
	assert(missedSurface, 'negative control must reject the naive centre +/- radius/z projection');
}

export function runProjectionChecks() {
	const random = randomGenerator(0x53703f29);
	const counters = { cases: 0, surfacePoints: 0, visibleRays: 0 };
	const defaults = { zoom: 1 / Math.tan(72 * Math.PI / 360), aspect: 16 / 9 };
	const cases = [
		{ name: 'centred distant', center: [0, 0, 100], radius: 8 },
		{ name: 'near front hemisphere', center: [0, 0, 10.001], radius: 10 },
		{ name: 'inside', center: [0, 0, 1], radius: 10, full: true },
		{ name: 'at centre', center: [0, 0, 0], radius: 10, full: true },
		{ name: 'crossing eye plane', center: [12, 0, 2], radius: 4, full: true },
		{ name: 'behind but crossing', center: [0, 0, -2], radius: 4, full: true },
		{ name: 'entirely behind', center: [0, 0, -10], radius: 4, empty: true },
		{ name: 'offscreen right', center: [120, 0, 10], radius: 2, empty: true },
		{ name: 'offscreen above', center: [0, 100, 10], radius: 2, empty: true },
		{ name: 'left edge', center: [-25, 0, 20], radius: 8 },
		{ name: 'top edge', center: [0, 12, 20], radius: 8 },
		{ name: 'large orbital distance', center: [100000, -100000, 1000000], radius: 50000 },
		{ name: 'portrait', center: [-4, 6, 15], radius: 5, aspect: 9 / 16 },
		{ name: 'wide FOV', center: [12, -5, 10], radius: 6, zoom: 1 / Math.tan(130 * Math.PI / 360) },
		{ name: 'narrow FOV', center: [0.1, 0, 100], radius: 3, zoom: 1 / Math.tan(12 * Math.PI / 360) },
	];
	for (const test of cases) checkCase({ ...defaults, ...test }, random, counters);
	for (let index = 0; index < 4096; index++) {
		const radius = 10 ** (random() * 5 - 2);
		const test = {
			name: `random ${index}`,
			center: [(random() * 12 - 6) * radius, (random() * 12 - 6) * radius, (random() * 14 - 3) * radius],
			radius,
			zoom: 1 / Math.tan((15 + random() * 125) * Math.PI / 360),
			aspect: 0.5 + random() * 2.5,
		};
		checkCase(test, random, counters);
	}
	checkCropRoundTrip();
	checkNaiveProjectionFails();
	console.log(`PASS nuclear crop CPU geometry: ${JSON.stringify(counters)}`);
	console.log('Includes float32 bound arithmetic, independent surface/ray tests, crop round trips, and a rejected naive projection.');
	console.log('This is not a native shader, image-quality, or GPU performance test.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) runProjectionChecks();
