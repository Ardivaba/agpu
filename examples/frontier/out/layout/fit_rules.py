# colour rules that pick each hero's pixels out of the reference inside a box (used by measure.py; fit.py has the same)
import numpy as np
def _c(ref): return ref[..., 0], ref[..., 1], ref[..., 2], ref.sum(-1)
def tower(ref): R, G, B, S = _c(ref); return (G < 222) & (S < 640)
def turbine(ref):
    R, G, B, S = _c(ref); Y, X = np.mgrid[0:ref.shape[0], 0:ref.shape[1]]
    return (R > B + 25) & (S < 430) & ((Y < 400) | ((X > 228) & (X < 345)))
def pod(ref): R, G, B, S = _c(ref); return (S < 545) & (R > B + 20)
RULES = {  # name: (box, rule, models, is the bottom edge inside the box and clear of clutter)
    'tower': ((755, 225, 915, 392), tower, ['SM_Prop_Antenna_01'], False),
    'turbine': ((120, 60, 400, 520), turbine, ['SM_Prop_Windmill_01_Mast_Alt04C', 'SM_Prop_Windmill_01_Propeller_Alt04C'], False),
    'pod+awning': ((390, 300, 752, 528), pod, ['SM_Bld_Pod_01_Alt01B', 'SM_Bld_Pod_01_Insert_01'], False),
}
IGNORE = {'pod+awning': [(528, 300, 572, 398)]}   # the chimney the model lacks
