# Compound, round four: a LEVEL camera with a lens shift (scene "camera": {"shift": [sx, sy]}), so uprights stay upright.
# Horizon row and vanishing column: where the side walls' edges meet. Lens: fitc.py on the landing pad with the lens free
# (two starts agree on fov 29.8 / 30.8). Height: the scale at which that pad is the pack's own size.
EYE = 24.2; PITCH = 0.0; FOV = 30.3; CAM_X = 0.0; CAM_Z = 0.0
HORIZON_ROW = -200.0; VP_X = 666.0
SHIFT = ((VP_X - 644.0) / 644.0, 1.0 - 2.0 * HORIZON_ROW / 725.0)

# far wall: inner foot row, top row, inner corners' columns at the foot; near wall: outer foot row, top inner edge row
ROW_BACK_FOOT = 243; ROW_BACK_TOP = 172; BACK_CORNERS_PX = (240, 1092); ROW_FRONT_FOOT = 672; ROW_FRONT_TOP = 606
# edge fits (fitc.py): [ground pixel x, ground row, yaw, scale]
FIT = {
 'pad':   [626.9, 377.4, 36.4, 1.008],
 'tower': [281.8, 282.2, 39.0, 0.669],
 'dome':  [721.0, 260.7, 5.8, 0.926],
 'rover': [246.6, 364.3, 63.9, 0.839],
 'hut_r': [1154.7, 395.6, 9.3, 0.963],
 'hut_l': [82.0, 482.0, 0.0, 0.85],        # by hand: at the right hut's 0.963 it is larger than drawn (the drawing shrinks it), see NOTES
}
