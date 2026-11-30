"""The land: a rough shape, then rivers carve it (Landlab, the geomorphologists' package) until it has valleys."""
import warnings

import numpy as np
from scipy import ndimage

N, STEP = 257, 4.0                          # 1,024 m across
HALF = (N - 1) * STEP / 2
SHAPES = ["Bay", "Island", "Valley", "Highlands"]


def smooth(a, b, v):
    t = np.clip((v - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def fbm(random, octaves, first=3, gain=0.5):
    out, weight, total = np.zeros((N, N)), 1.0, 0.0
    for o in range(octaves):
        cells = first * 2 ** o + 3
        fine = ndimage.zoom(random.standard_normal((cells, cells)), (N + 24) / cells, order=3)
        out += fine[12:12 + N, 12:12 + N] * weight
        total, weight = total + weight, weight * gain
    return out / total


class Land:
    def __init__(self, p):
        r = np.random.default_rng(p["seed"])
        axis = np.linspace(-1, 1, N)
        x, z = np.meshgrid(axis, axis)
        turn = r.uniform(0, 2 * np.pi)
        u, v = x * np.cos(turn) + z * np.sin(turn), z * np.cos(turn) - x * np.sin(turn)
        big, small = fbm(r, 5), fbm(r, 4, 12)
        wob = fbm(r, 3) * 0.28
        shape = p["shape"]
        if shape == "Bay":
            base = -0.16 + 0.62 * smooth(-0.55, 0.95, u + wob) - 0.16 * np.exp(-((u + 0.35) ** 2 + (v + wob) ** 2) / 0.16)
        elif shape == "Island":
            base = -0.2 + 0.62 * smooth(1.02, 0.12, np.hypot(x, z) + wob * 0.8)
        elif shape == "Valley":
            base = 0.04 + 0.52 * smooth(0.16, 0.85, np.abs(u + wob * 1.1)) - 0.05 * v
        else:
            base = 0.1 + 0.34 * smooth(-0.2, 0.9, np.hypot(u, v) + wob)
        rough = smooth(0.02, 0.34, base)
        h = (base + (big * 0.17 + small * 0.035) * (0.22 + rough)) * p["relief"]
        h = h - min(0.0, float(h.min()) + 24)                    # the sea bed is never deeper than 24 m
        self.h = self.carve(h, p["rivers"], p["relief"], r)
        self.town = None
        self.finish()

    def carve(self, h, rivers, relief, random):
        """Rivers on a wider map than the one shown, so no valley knows where the edge is."""
        m = 24
        M = N + 2 * m
        big = np.pad(h, m, mode="reflect", reflect_type="odd")
        # broken ground first: on a smooth slope water would run dead straight along the grid
        crumble = ndimage.gaussian_filter(random.standard_normal((M, M)), 1.1) * 2.4 + ndimage.gaussian_filter(random.standard_normal((M, M)), 4) * 16
        big = big + crumble * relief * .028 * smooth(-.02, .22, big / relief)
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            from landlab import RasterModelGrid
            from landlab.components import FastscapeEroder, FlowAccumulator, LinearDiffuser, SinkFillerBarnes
            grid = RasterModelGrid((M, M), xy_spacing=STEP)
            z = grid.add_field("topographic__elevation", big.ravel().copy(), at="node")
            grid.status_at_node[z <= 0] = grid.BC_NODE_IS_FIXED_VALUE           # the sea takes the rivers
            SinkFillerBarnes(grid, method="D8", fill_flat=False).run_one_step()
            flow = FlowAccumulator(grid, flow_director="FlowDirectorD8")
            # ground resists unevenly: that is what makes a river wander
            hard = np.exp(ndimage.gaussian_filter(random.standard_normal((M, M)), 3) * 5.0)
            grid.add_field("K", (0.0021 * rivers * hard).ravel(), at="node")
            cut = FastscapeEroder(grid, K_sp="K", m_sp=0.5, n_sp=1.0)
            creep = LinearDiffuser(grid, linear_diffusivity=0.045)
            core = grid.core_nodes
            lift = np.clip(big.ravel() / relief, 0, .7) * relief * .03
            for i in range(20):
                z[core] += lift[core]
                if i < 14:
                    z[core] += random.normal(0, relief * .001, len(core))
                flow.run_one_step()
                cut.run_one_step(14.0)
                creep.run_one_step(6.0)
            flow.run_one_step()
            view = np.s_[m:m + N, m:m + N]
            self.water = grid.at_node["drainage_area"].reshape(M, M)[view].copy()
            return ndimage.gaussian_filter(z.reshape(M, M), .55)[view].copy()

    def finish(self):
        self.gz, self.gx = np.gradient(self.h, STEP)
        self.slope = np.hypot(self.gx, self.gz)

    def settle(self, radius):
        """The best place for a town: flat, dry, near the middle. The ground there is eased level."""
        k = int(radius / STEP)
        mean = ndimage.uniform_filter(self.h, 2 * k + 1, mode="nearest")
        rough = np.sqrt(np.maximum(ndimage.uniform_filter(self.h ** 2, 2 * k + 1, mode="nearest") - mean ** 2, 0)) / radius
        wet = ndimage.uniform_filter((self.h < 2.5).astype(float), 2 * k + 1, mode="nearest")
        axis = np.linspace(-1, 1, N)
        x, z = np.meshgrid(axis, axis)
        sea = ndimage.distance_transform_edt(self.h > 0) * STEP if (self.h < 0).mean() > .03 else np.zeros_like(self.h)
        cost = rough * 3.2 + wet * 2.6 + .30 * np.hypot(x, z) + np.clip(sea / radius - 1.3, 0, 2) * .16   # by the water, when there is any
        cost = cost + (np.maximum(np.abs(x), np.abs(z)) > 1 - (radius + 55) / HALF) * 9
        iz, ix = np.unravel_index(np.argmin(cost), cost.shape)
        cx, cz = ix * STEP - HALF, iz * STEP - HALF
        dist = np.hypot(x * HALF - cx, z * HALF - cz)
        inside = dist < radius
        level = max(4.0, float(np.median(self.h[inside])))
        # keep the lie of the land, but gentle enough to build on
        wide = ndimage.gaussian_filter(self.h, radius / STEP * .55)
        gentle = level + np.tanh((wide - level) / 26) * 13
        blend = smooth(radius * 1.95, radius * .92, dist + fbm(np.random.default_rng(int(cx + cz) & 0xffff), 3, 6) * radius * .22)
        level_in = np.maximum(gentle, 3.2)
        dry = smooth(-1.5, 2.5, self.h + blend * 2)              # a harbour keeps its water outside the streets
        blend = np.maximum(blend * dry, smooth(radius * 1.06, radius * .98, dist))
        self.h = self.h * (1 - blend) + level_in * blend
        self.town = (cx, cz, radius)
        self.finish()

    def sample(self, grid, x, z):
        x, z = np.asarray(x, float), np.asarray(z, float)
        at = [(z.reshape(-1) + HALF) / STEP, (x.reshape(-1) + HALF) / STEP]
        return ndimage.map_coordinates(grid, at, order=1, mode="nearest").reshape(x.shape)

    def at(self, x, z):
        return self.sample(self.h, x, z)
