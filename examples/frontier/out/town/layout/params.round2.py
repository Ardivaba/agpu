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
 'crate_n': [205, 667, 82, 0.44],
 'bin_n':   [340, 676, 42, 0.36],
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
NEAR_POLE = (92, 4.2, 1.0, 1.0, 0.25); POLE_BLOCK = (365, 465, 0.38)   # the cream block on it: top row, bottom row, width m            # column of its axis, depth m, stoutness, height scale
POLES = [(1, 572, 522, 47, 0.95), (1, 722, 410, 228, 1.2), (3, 632, 392, 268, 1.2), (1, 560, 400, 182, 1.0), (3, 618, 395, 232, 1.0), (1, 700, 388, 262, 1.0)]
# cables: ((column, row, foot row) of each end, sag m, strand model number)
CABLES = [((380, -10, 640), (572, 62, 522), 0.9, 15), ((330, -10, 640), (572, 78, 522), 1.3, 16), ((150, 10, 640), (572, 110, 522), 1.6, 16), ((160, 50, 640), (572, 128, 522), 1.9, 16),
          ((572, 70, 522), (800, 122, 391), 1.6, 15), ((572, 100, 522), (790, 150, 391), 2.0, 16), ((572, 120, 522), (722, 232, 410), 0.6, 16), ((572, 86, 522), (1000, 120, 420), 2.0, 15), ((572, 62, 522), (835, 118, 391), 1.3, 16), ((572, 150, 522), (722, 245, 410), 0.7, 15),
          ((150, 30, 640), (300, 230, 480), 1.0, 16), ((480, 180, 480), (572, 140, 522), 0.5, 15), ((632, 280, 372), (722, 262, 410), 0.9, 16)]
BANNER = ((640, 284, 385), (716, 268, 385), 1.0)   # the striped banner between the far poles: its two top corners (column, row, foot row), height ratio
# the plaster gate: pixel of its two front foot corners, row of its top, depth ratio; the wall running left from it: (column, foot row) of its ends, top row at the gate
ARCH = ((590, 446), (660, 444), 331, 5.0, 0.8); PLASTER = [1.0, 0.84, 0.62, 1]; ARCH_WALL = ((520, 452), (590, 446), 348)
# paving slabs (four tiles, 2.5 m): (column, row of the slab's near left corner, yaw, scale)
SLABS = [(300, 592, 32, 0.62), (405, 600, 32, 0.45), (262, 566, 32, 0.5), (640, 495, 20, 0.6), (622, 472, 10, 0.55), (940, 486, 15, 0.6), (812, 411, 0, 0.9)]
# yellow canisters (the pack's nub plants, tinted): (column, foot row, scale, yaw)
# yellow canisters: clusters of the pack's plain cylinder, tinted: (left column, right column, top row, foot row, count, seed)
CANS = [(396, 472, 628, 702, 9, 1), (1136, 1186, 604, 660, 6, 2), (742, 772, 378, 400, 6, 3), (878, 902, 371, 394, 5, 4), (595, 612, 426, 447, 4, 5)]
CACTI = [(1215, 568, 0.22), (495, 716, 0.14)]; CABLE_THICK = 0.07
# ---- rock and cliffs. Cliff columns in world metres: (model number, x, z, height of the top, width scale, yaw); all castShadows false
CLIFFS = [
 # walls outside the frame that close the canyon for the walk: left near, right near, behind the camera
 (1, -24, 22, 22, 1.0, 0), (4, -25, 5, 24, 1.0, 90), (3, -27, -9, 23, 1.0, 20),
 (4, 36, -18, 23, 1.0, 90), (2, 32, -3, 22, 1.0, 0), (3, 30, 12, 24, 1.0, 60),
 (4, -8, 30, 23, 1.5, 0), (1, 12, 32, 22, 1.4, 180), (5, 24, 26, 20, 1.5, 45), (3, -18, 27, 21, 1.3, 70), (2, 2, 36, 24, 1.5, 10), (1, 30, 14, 23, 1.3, 200),
]
# the canyon as drawn: stacked, set-back terraces, each a row of cliff columns filling the drawn silhouette:
# (left column, right column, row of its top, depth m, shade 0 near dark .. 2 far plain, top row at the right end or None = level)
MASSES = [
 # upper left behind the shop: the massive stepped cliff of x 0..330
 (-260, 212, -90, 24, 0, None), (150, 278, 50, 34, 0, 58), (255, 335, 108, 40, 0, 120), (300, 575, 122, 52, 1, 140), (468, 602, 190, 60, 1, 200),
 # middle: the two tall buttes and the layers under them
 (592, 704, 58, 130, 2, None), (686, 768, 104, 120, 2, 150), (478, 596, 106, 125, 2, None), (556, 772, 196, 85, 1, 210), (606, 762, 252, 70, 1, None),
 # behind the tower's right and the crane
 (925, 1012, 215, 90, 2, None), (958, 1092, 246, 75, 1, 262),
 # the right wall: top terrace, its steps down to the left, the nearer dark mass, the low mass behind the shelf
 (1188, 1420, 32, 60, 1, 28), (1102, 1204, 150, 56, 1, 106), (1060, 1120, 205, 52, 1, 180), (1188, 1420, 170, 32, 0, None), (1058, 1196, 286, 40, 0, 300),
]
MASS_TINT = [[0.74, 0.46, 0.46, 1], [0.9, 0.68, 0.66, 1], None]
# flat-topped blocks in world metres: (model number, x, z, top height, width, depth, yaw): the shelf the crane and the floodlight stand on, and its fill to the right wall
BLOCKS = [(1, 16.6, -23.6, 2.5, 5.0, 5.0, 10), (3, 20.2, -23.6, 1.37, 4.2, 4.6, 35), (2, 23.5, -26.5, 3.6, 6.0, 6.0, 0), (1, 24, -19.5, 2.2, 5.5, 5.0, 60), (3, 19, -28, 3.2, 5.0, 4.0, 20), (2, 14, -27.5, 1.6, 4.0, 3.5, 70)]
# foreground and street rocks by pixel: (model number, left column, right column, top row, foot row, yaw, depth ratio)
ROCKS = [
 # bottom right pile
 (1, 1190, 1310, 556, 728, 20, 0.8), (3, 1088, 1204, 572, 646, -15, 0.8), (2, 1228, 1310, 538, 604, 40, 1.0), (1, 1250, 1340, 620, 770, 0, 1.0), (3, 1056, 1112, 594, 628, 30, 1.0), (2, 1120, 1190, 650, 700, 10, 0.9),
 # bottom left pile around the crate, the bin and the canisters
 (2, -40, 62, 430, 598, 10, 1.0), (3, -30, 50, 560, 705, -20, 1.0), (1, 240, 330, 628, 712, 15, 0.3), (3, 120, 300, 700, 772, -10, 0.7), (2, -20, 110, 688, 800, 30, 1.0),
 (1, 318, 478, 706, 770, 5, 0.7), (2, 474, 566, 652, 696, 0, 1.0), (3, 520, 606, 678, 708, 0, 1.0),
 # by the hut, by the gate
 (2, 800, 886, 400, 441, 0, 1.0), (1, 846, 884, 394, 428, 30, 1.0), (3, 560, 626, 451, 501, 20, 0.9), (1, 592, 642, 456, 490, -30, 0.9),
 # stones on the road
 (1, 866, 902, 518, 536, 0, 1.0), (2, 950, 972, 558, 570, 0, 1.0), (3, 1070, 1100, 600, 616, 0, 1.0),
 (1, 822, 838, 476, 486, 0, 1.0), (2, 683, 699, 683, 692, 0, 1.0), (3, 1000, 1030, 478, 490, 0, 1.0), (1, 772, 790, 498, 508, 0, 1.0),
]
BALLOONS = [(1143, 82, 0.9), (957, 155, 0.5)]     # weather balloons far off: (column, row of the middle, scale), 400 m out
ROCK_TINT = [0.62, 0.33, 0.36, 1]
# the glowing doorway: a green screen card over the shop's panel door: shop-local (x, y, z) of its middle, width, height (m, before the shop's scale)
DOOR_GLOW = ((0.5, 1.05, 1.80), 1.0, 1.9)
# posters and notes on the shop's buttress, shop-local: (model, (x, y, z), scale)
POSTERS = [('SM_Prop_Board_01_Insert_02', (154, 422), 0.8), ('SM_Prop_Poster_01_Tex03', (212, 457), 0.62), ('SM_Prop_Board_01_Insert_01', (192, 506), 0.6), ('SM_Prop_Poster_03_Tex05', (148, 660), 0.75)]   # (model, pixel of its middle on the shop's front, scale)
# boxes read off the drawing (left, top, right, bottom), for measure.py: name -> (entity name, box)
DRAWN = {'Shop': (0, 197, 562, 575), 'Neon sign': (270, 15, 480, 262), 'Tower': (735, 10, 930, 403), 'Rusty Airlock sign': (760, 240, 880, 305), 'Hut': (885, 290, 1000, 430), 'Crane': (982, 165, 1165, 358),
         'Harvester': (995, 365, 1300, 532), 'Motorbike': (580, 538, 786, 652), 'Hover bike': (660, 410, 765, 468), 'Crate': (125, 562, 278, 692), 'Bin': (278, 590, 402, 702),
         'Floodlight': (1195, 290, 1276, 392), 'Gate': (597, 331, 653, 446), 'Stall counter': (333, 483, 550, 568), 'Stall canopy': (348, 403, 548, 457)}
# a rock pile off the frame's right edge that throws the drawn soft shadow over the bottom right of the road (the only block that casts): (model, x, z, top, width, depth, yaw)
SHADE_ROCKS = [(1, 11.0, -4.5, 6.0, 4.5, 4.5, 0), (3, 12.5, -2.5, 4.0, 4.0, 3.5, 60)]
DOOR_EMISSIVE = [0.5, 2.2, 0.3]
