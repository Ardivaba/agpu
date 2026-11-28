# The camera the look is laid out for (the reference picture, 1288 x 725): constants and helpers.
# Replace these with the layout's final camera (layout/NOTES.md) and re-run tracks.py.
import math
W, H = 1288, 725
FOV = 60.0            # vertical, degrees
PITCH = -2.1          # degrees, negative looks down
YAW = 0.0             # degrees from -Z towards +X
POS = (0.0, 3.0, 0.0)
SHIFT = (0.0, 0.0)    # scene camera "shift"
GROUND_Y = 0.0
# the layout's own numbers win when they are there (layout/params.py)
try:
    import importlib.util, os
    _sp = importlib.util.spec_from_file_location('town_layout_params', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'layout', 'params.py'))
    _m = importlib.util.module_from_spec(_sp); _sp.loader.exec_module(_m)
    FOV, PITCH, POS, SHIFT = float(_m.FOV), float(_m.PITCH), (float(_m.CAM_X), float(_m.EYE), float(_m.CAM_Z)), tuple(float(v) for v in _m.SHIFT)
    HORIZON_ROW = float(_m.HORIZON_ROW)
except Exception as _e:
    HORIZON_ROW = 340.0

def ray(px, py):
    """world direction through picture pixel (px, py)"""
    t = math.tan(math.radians(FOV) / 2)
    cx = (px - W / 2 - (W / 2) * SHIFT[0]) / (H / 2) * t
    cy = ((H / 2 - py) / (H / 2) - SHIFT[1]) * t
    p, yw = math.radians(PITCH), math.radians(YAW)
    # camera axes: forward f, up u, right r
    f = (math.sin(yw) * math.cos(p), math.sin(p), -math.cos(yw) * math.cos(p))
    r = (math.cos(yw), 0.0, math.sin(yw))
    u = (-math.sin(yw) * math.sin(p), math.cos(p), math.cos(yw) * math.sin(p))
    d = [cx * r[i] + cy * u[i] + f[i] for i in range(3)]
    l = math.sqrt(sum(v * v for v in d))
    return [v / l for v in d]

def ground(px, py):
    """world point on the ground under picture pixel (px, py)"""
    d = ray(px, py)
    k = (GROUND_Y - POS[1]) / d[1]
    return (POS[0] + d[0] * k, GROUND_Y, POS[2] + d[2] * k)

if __name__ == '__main__':
    import sys
    a = [float(v) for v in sys.argv[1:3]]
    print('ray', [round(v, 4) for v in ray(*a)], 'ground', [round(v, 2) for v in ground(*a)])
