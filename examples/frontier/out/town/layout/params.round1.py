# Town: a LEVEL camera with a lens shift (uprights stay upright). All numbers of the layout live here.
# Pixels are the reference's at 1288 x 725. A "foot" is the pixel that sees the model's origin on the ground (y = 0).
EYE = 3.2; PITCH = 0.0; FOV = 55.0; CAM_X = 0.0; CAM_Z = 0.0
HORIZON_ROW = 335.0; VP_X = 644.0
SHIFT = ((VP_X - 644.0) / 644.0, 1.0 - 2.0 * HORIZON_ROW / 725.0)

# big objects: [foot column, foot row, yaw, scale, (height ratio, length (z) ratio, lift m)]; yaws by eye (NOTES.md)
FIT = {
 'shop':    [255, 530, 32, 0.75, 1.27],
 'tower':   [835, 391, -8, 0.654, 1.5],
 'hut':     [935, 430, 22, 0.57, 1.25],
 'vehicle': [1175, 502, 12, 0.44, 0.96, 0.75],
 'crane':   [1140, 431, -92, 0.60, 1.0, 1.0, 2.5],
 'hover':   [720, 466, 115, 0.8, 1.0, 1.0, 0.3],
 'crate_n': [207, 661, 82, 0.42],
 'bin_n':   [342, 668, 58, 0.32],
 'crate_f': [875, 462, 80, 0.33],
 'bin_f':   [938, 466, 68, 0.38],
 'light':   [1235, 431, None, 1.2, 1.42, 1.0, 1.37],
}
# parts placed by two landmarks: (group, name, model, local (x, z) a, pixel a, local (x, z) b, pixel b, height of that pixel plane m, [height ratio, z ratio, origin lift m])
TWO = [
 ('bike', 'Motorbike', 'SM_Veh_Bike_01_Alt02B', (0, -1.6), (603, 623), (0, 1.7), (765, 649), 0.0, 1.0, 1.0, 0.0),
 ('stall', 'Stall counter', 'SM_Bld_Bar_Table_01_Alt02B+SM_Bld_Bar_Table_End_01_Alt02B', (-1.25, 1.25), (340, 565), (2.5, 1.25), (548, 540), 0.0, 1.05, 1.0, 0.0),
]
# the shop's dressing by pixel: (name, model, pixel of the origin, height of the origin m, yaw, scale)
SHOP_PARTS = [
 ('Neon sign', 'SM_Prop_Sign_04_Neon', (402, 249), 5.14, 40, 0.93),
]
STOOLS = [(467, 578), (513, 566), (548, 555)]; STOOL_S = 0.81
TOWER_SIGN = ((-2.4, 4.1, 7.3), 0, 3.0); CLAW_SCALE = 0.9
# stall: canopy and roast over the counter: (height of the canopy's underside m, canopy scale, roast scale)
CANOPY = (1.5, 0.73, 0.5)
# awning over the stall: pixel of the fabric's two wall corners, their height, z ratio, height ratio
AWNING = ((392, 349, 527), (522, 356, 506), 14.0, 0.48, 1.0)   # wall corners of the fabric (column, row, foot row), pitch, z ratio, height ratio
# poles: (model number, pixel column, foot row, top row, stoutness); the near one is given by its depth instead
NEAR_POLE = (88, 4.2, 1.75, 1.0, 0.75)            # column of its axis, depth m, stoutness, height scale
POLES = [(1, 572, 522, 47, 0.95), (1, 722, 410, 228, 1.2), (3, 632, 392, 268, 1.2), (1, 560, 400, 182, 1.0), (3, 618, 395, 232, 1.0), (1, 700, 388, 262, 1.0)]
# cables: ((column, row, foot row) of each end, sag m, strand model number)
CABLES = [((380, -10, 700), (572, 62, 522), 0.9, 15), ((572, 62, 522), (835, 118, 391), 1.3, 16), ((572, 150, 522), (722, 245, 410), 0.7, 15),
          ((84, 20, 866), (300, 230, 480), 1.0, 16), ((480, 180, 480), (572, 140, 522), 0.5, 15), ((632, 280, 372), (722, 262, 410), 0.9, 16)]
BANNER = ((640, 284, 385), (716, 268, 385), 1.0)   # the striped banner between the far poles: its two top corners (column, row, foot row), height ratio
# the plaster gate: pixel of its two front foot corners, row of its top, depth ratio; the wall running left from it: (column, foot row) of its ends, top row at the gate
ARCH = ((590, 446), (660, 444), 331, 5.0, 0.8); PLASTER = [1.0, 0.84, 0.62, 1]; ARCH_WALL = ((520, 452), (590, 446), 348)
# paving slabs (four tiles, 2.5 m): (column, row of the slab's near left corner, yaw, scale)
SLABS = [(300, 592, 32, 0.62), (405, 600, 32, 0.45), (262, 566, 32, 0.5), (640, 495, 20, 0.6), (622, 472, 10, 0.55), (940, 486, 15, 0.6), (812, 411, 0, 0.9)]
# yellow canisters (the pack's nub plants, tinted): (column, foot row, scale, yaw)
CANS = [(432, 700, 0.6, 20), (462, 712, 0.45, 200), (1158, 652, 0.55, 0), (757, 399, 1.5, 0), (890, 393, 1.2, 90), (603, 446, 0.55, 0), (600, 520, 0.0, 0)]
CACTI = [(1215, 568, 0.22), (495, 716, 0.14)]; CABLE_THICK = 0.18
# ---- rock and cliffs. Cliff columns in world metres: (model number, x, z, height of the top, width scale, yaw); all castShadows false
CLIFFS = [
 # left wall, from behind the camera to the far end
 (1, -24, 22, 22, 1.0, 0), (4, -25, 5, 24, 1.0, 90), (3, -25, -11, 23, 1.0, 20), (1, -25, -27, 21, 1.0, 180), (2, -27, -43, 20.1, 1.0, 0), (2, -17, -50, 17.9, 0.8, 90), (4, -30, -60, 17, 1.2, 90),
 # the canyon's far end and the mesas in the middle distance
 (3, -12, -72, 16.8, 0.9, 40), (5, 3, -92, 14.2, 1.3, 0), (2, -10, -125, 29, 1.2, 0), (1, -22, -110, 30, 1.6, 30), (4, 28, -120, 26, 1.8, 0), (1, 55, -100, 15.1, 0.9, 200),
 # right wall
 (3, 60, -62, 20, 1.3, 0), (1, 41, -42, 21.6, 1.0, 100), (5, 40, -40, 15, 0.9, 0), (2, 36, -36, 9, 0.8, 0), (3, 33, -30, 5, 0.7, 0), (4, 34, -22, 23, 1.0, 90), (2, 32, -5, 22, 1.0, 0), (3, 30, 12, 24, 1.0, 60),
 # behind the camera
 (4, -8, 30, 23, 1.5, 0), (1, 12, 32, 22, 1.4, 180), (5, 24, 26, 20, 1.5, 45), (3, -18, 27, 21, 1.3, 70), (2, 2, 36, 24, 1.5, 10), (1, 30, 14, 23, 1.3, 200),
]
# flat-topped blocks in world metres: (model number, x, z, top height, width, depth, yaw): the shelf the crane and the floodlight stand on, and its fill to the right wall
BLOCKS = [(1, 16.6, -23.6, 2.5, 5.0, 5.0, 10), (3, 20.2, -23.6, 1.37, 4.2, 4.6, 35), (2, 23.5, -26.5, 3.6, 6.0, 6.0, 0), (1, 24, -19.5, 2.2, 5.5, 5.0, 60), (3, 19, -28, 3.2, 5.0, 4.0, 20), (2, 14, -27.5, 1.6, 4.0, 3.5, 70)]
# foreground and street rocks by pixel: (model number, left column, right column, top row, foot row, yaw, depth ratio)
ROCKS = [
 (1, 1180, 1300, 562, 722, 20, 0.8), (3, 1092, 1200, 574, 642, -15, 0.8), (2, 1236, 1300, 545, 602, 40, 1.0), (1, 1255, 1330, 610, 760, 0, 1.0),
 (2, -40, 62, 430, 598, 10, 1.0), (3, -30, 48, 575, 705, -20, 1.0), (1, 268, 398, 657, 745, 15, 0.7), (3, 128, 292, 692, 770, -10, 0.7), (2, -20, 70, 690, 800, 30, 1.0),
 (2, 800, 886, 400, 441, 0, 1.0), (1, 846, 884, 394, 428, 30, 1.0), (3, 560, 626, 451, 501, 20, 0.9), (1, 592, 642, 456, 490, -30, 0.9),
 (2, 510, 562, 660, 690, 0, 1.0), (3, 566, 602, 686, 702, 0, 1.0), (1, 866, 902, 518, 536, 0, 1.0), (2, 950, 972, 558, 570, 0, 1.0), (3, 1070, 1100, 600, 616, 0, 1.0),
 (1, 822, 838, 476, 486, 0, 1.0), (2, 683, 699, 683, 692, 0, 1.0), (3, 1000, 1030, 478, 490, 0, 1.0), (1, 772, 790, 498, 508, 0, 1.0), (2, 420, 440, 705, 716, 0, 1.0),
]
BALLOONS = [(1143, 82, 0.9), (957, 155, 0.5)]     # weather balloons far off: (column, row of the middle, scale), 400 m out
ROCK_TINT = [0.72, 0.42, 0.45, 1]
# the glowing doorway: a green screen card over the shop's panel door: shop-local (x, y, z) of its middle, width, height (m, before the shop's scale)
DOOR_GLOW = ((0.5, 1.05, 1.80), 1.0, 1.9)
# posters and notes on the shop's buttress, shop-local: (model, (x, y, z), scale)
POSTERS = [('SM_Prop_Poster_01_Tex03', (-0.75, 1.9, 1.75), 0.8), ('SM_Prop_Poster_03_Tex05', (-2.75, 1.0, 1.95), 0.8), ('SM_Prop_Board_01_Insert_02', (-2.6, 2.75, 1.66), 1.0), ('SM_Prop_Board_01_Insert_01', (-1.9, 1.75, 1.85), 0.8)]
# boxes read off the drawing (left, top, right, bottom), for measure.py: name -> (entity name, box)
DRAWN = {'Shop': (0, 197, 562, 575), 'Neon sign': (270, 15, 480, 262), 'Tower': (735, 10, 930, 403), 'Rusty Airlock sign': (760, 240, 880, 305), 'Hut': (885, 290, 1000, 430), 'Crane': (982, 165, 1165, 358),
         'Harvester': (995, 365, 1300, 532), 'Motorbike': (580, 538, 786, 652), 'Hover bike': (660, 410, 765, 468), 'Crate': (125, 562, 278, 692), 'Bin': (278, 590, 402, 702),
         'Floodlight': (1195, 290, 1276, 392), 'Gate': (597, 331, 653, 446), 'Stall counter': (333, 483, 550, 568), 'Stall canopy': (348, 403, 548, 457)}
# a rock pile off the frame's right edge that throws the drawn soft shadow over the bottom right of the road (the only block that casts): (model, x, z, top, width, depth, yaw)
SHADE_ROCKS = [(1, 11.0, -4.5, 6.0, 4.5, 4.5, 0), (3, 12.5, -2.5, 4.0, 4.0, 3.5, 60)]
DOOR_EMISSIVE = [0.5, 2.2, 0.3]
