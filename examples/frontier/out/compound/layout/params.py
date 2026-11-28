# Compound: a LEVEL camera with a lens shift (scene "camera": {"shift": [sx, sy]}), so uprights stay upright.
# Horizon row and vanishing column: where the side walls' edges meet (only there are the two side walls parallel).
# Lens, round six: 27 degrees, the joint best of every big object's edge fit and the crates' drawn lids (NOTES.md "The lens").
# Under this kind of camera the lens only stretches the world's depth (z = f * eye / (row - horizon)); columns, rows and heights
# of everything placed by its foot pixel stay put. params.fov30.py is the 30.3 degree state.
EYE = 24.2; PITCH = 0.0; FOV = 27.0; CAM_X = 0.0; CAM_Z = 0.0
HORIZON_ROW = -200.0; VP_X = 666.0
SHIFT = ((VP_X - 644.0) / 644.0, 1.0 - 2.0 * HORIZON_ROW / 725.0)

# walls, read off the drawing (pixel column, row): the far wall's inner foot corners, a second point on each side wall's inner
# foot, heights, the columns of the posts (at the wall's top), the gates (columns of the block's sides, row of its top, the share of the block the pack's arch panel takes: the rest is plain wall either side, since the panel's opening is wider than the drawn one)
BACK_L = (240, 243); BACK_R = (1092, 243); LEFT_PT = (120, 358); RIGHT_PT = (1262, 447)
WALL_H = 3.5; WALL_T = 1.2
BACK_GATES = [(473, 578, 165, 0.82), (900, 1002, 164, 0.82)]; BACK_POSTS = [350, 445, 600, 870, 1012]
LEFT_POSTS = [170, 105, 43]; RIGHT_POSTS = [1160, 1215, 1272]
# CHEAT of the drawing: its side walls keep about one height in PIXELS, so they get lower towards the camera; height profile (ground row, m) of each: rows, so it holds under any lens
LEFT_H = [(243, 3.5), (298, 3.3), (340, 3.1), (389, 2.7), (590, 2.7)]; RIGHT_H = [(243, 3.6), (359, 3.6), (423, 3.0), (553, 2.75)]
ROW_FRONT_FOOT = 674; ROW_FRONT_TOP = 607; FRONT_T = 0.6; FRONT_GATE = (458, 600, 578, 0.82); FRONT_GATE_T = 0.8; FRONT_POSTS = [436, 777, 989]
# chamfers at the near wall's ends: the outer and the inner edge of their top face, each two (column, row) points, near wall end first
CHAMFER_L = (((65, 598), (0, 578)), ((110, 598), (0, 563))); CHAMFER_R = (((1185, 600), (1288, 545)), ((1130, 598), (1288, 505)))
# edge fits (fitc.py): [ground pixel x, ground row, yaw, scale]
FIT = {
 'pad':   [623.2, 380.4, 36.7, 1.045],     # edge fit 1.025; 2 % more so its drawn depth is split (box +7 -6 rows at 1.025)
 'tower': [284.1, 279.2, 34.0, 0.652],
 'dome':  [721.0, 261.5, 8.5, 0.875, 0.90],   # fifth number: height ratio (a CHEAT, see NOTES)
 'rover': [248.6, 368.5, 59.0, 0.878],
 'hut_r': [1155.5, 398.5, 12.0, 0.988],
 'hut_l': [82.1, 486.3, 3.0, 0.911],          # the drawing shrinks it against the right hut
}

# floodlights: (left column, right column, top row, foot row)
LIGHTS = [(407, 455, 203, 267), (1021, 1070, 205, 272), (139, 210, 503, 597), (1127, 1204, 493, 590)]
# poles: (column, row of the top, ground row or None = just behind the far wall)
POLES = [(457, 100, None), (624, 143, None), (877, 103, None), (1112, 113, 266)]
# cables: ((column, row[, ground row]) of each end, [(pack cable number, sag m), ...])
CABLES = [((459, 106), (634, 119), [(15, 1.05), (16, 0.75)]), ((800, 141), (874, 109), [(16, 0.3), (15, 0.45)]), ((880, 109), (1110, 123, 266), [(15, 1.15), (16, 0.8)])]
# boulder piles: (left column, right column, top row, base row, how many blocks, seed) of each drawn mass; the three front piles' top rows are
# set 25-30 px above the drawn 598 / 628 / 603 because the tilted blocks' visible tops end up that much lower
MASSES = [(-25, 118, 572, 742, 3, 1), (92, 255, 606, 752, 3, 2),            # bottom left: the big pile and the one in front of the wall
          (1072, 1300, 574, 748, 4, 3),                                      # bottom right
          (834, 906, 680, 724, 1, 4),                                        # the lone boulder
          (52, 216, 95, 190, 3, 5), (-12, 146, 195, 292, 3, 6),              # upper left
          (1170, 1305, 125, 242, 3, 7)]                                      # upper right
ROCKS = []                                                                    # single blocks by hand: (flat block number, column, ground row, scale, yaw, pitch, roll, height ratio, turned over, extra sink m, depth ratio)
# far cliffs: (cliff column number, column, ground row, height m, width scale, yaw): none now, the terraces below replace the plain columns
CLIFFS = []
# terraces of the far cliffs: (flat block number, column, ground row, width m, row of its top, yaw); the back ones first
TERRACES = [(3, 20, 101, 15, -40, 10), (1, 120, 100, 12, -25, 40), (3, 45, 106, 14, 22, -15), (1, 150, 104, 11, 40, 20), (3, 60, 120, 15, 66, 5), (1, 185, 116, 9, 82, -20),
            (3, 1310, 106, 12, -40, 10), (1, 1255, 112, 10, 8, -25), (3, 1295, 124, 10, 40, 15), (1, 1232, 128, 8, 72, 0), (2, 1185, 126, 5, 96, 20)]
# cacti: (left column, right column, top row, foot row)
CACTI = [(263, 320, 656, 722), (995, 1060, 633, 695), (85, 127, 150, 197), (28, 77, 257, 298), (1165, 1203, 123, 178), (1200, 1245, 208, 252)]
# small stones: (column, row, width px)
STONES = [(378, 288, 22), (143, 198, 22), (20, 303, 18), (862, 246, 20), (890, 258, 18), (1015, 168, 26), (1240, 258, 22), (1270, 272, 18), (1265, 290, 20),
          (195, 420, 14), (212, 438, 20), (412, 556, 18), (427, 559, 20), (372, 573, 22), (345, 690, 22), (373, 694, 24), (416, 690, 20),
          (565, 546, 22), (595, 537, 10), (583, 468, 14), (570, 463, 8), (655, 570, 20), (640, 571, 12), (665, 683, 28), (692, 680, 34), (715, 688, 18),
          (745, 705, 22), (775, 698, 18), (892, 465, 24), (872, 460, 14), (1100, 462, 22), (1085, 468, 14), (1125, 463, 12)]
# crates, crate by crate from the drawing: (kind, P0, P1, P2, row of the top at P0, how many stacked). P0 = the foot of the
# nearest upright edge, P1 = the foot of the right end of the face right of it, P2 = the foot of the far end of the face left of it.
# kinds: 'c' cream X-lid (light strip on the right face), 'cl' cream with its strip face to the left, 'g' grey with green lights, 'o' orange bin
CRATE_FRONT_WEIGHT = 2.5; CRATE_BODY = {'c': 1.1, 'g': 1.12, 'o': 1.08}; CRATE_YAW = 32.0     # one turn for every crate, as drawn (their least-squares turns average 31)
CRATES = {
 'crates_a': [('c', (853.6, 336.4), (894.3, 330.7), (832.1, 333.6), 298.6, 1), ('c', (897.9, 324.3), (917.9, 320.7), (875, 313.6), 291.4, 1),
              ('cl', (887.1, 360), (905.7, 356.4), (855.7, 349.3), 322, 1), ('g', (928.6, 365), (964.3, 355), (906.4, 355.7), 332.9, 1), ('o', (968.6, 354.3), (992.9, 349.3), (925, 336.4), 322, 1)],
 'crates_b': [('c', (280.8, 477), (337.5, 471.5), (262, 471.7), 431.7, 1), ('c', (342.5, 460.8), (393.3, 456.7), (323.3, 445.8), 425.8, 1),
              ('cl', (305, 505), (345, 500), (275.8, 491.7), 467, 1), ('o', (350, 521.7), (392.5, 513.7), (321.7, 509.2), 480.8, 1), ('g', (414.2, 500.8), (458.3, 490), (383.3, 485.8), 460.8, 1)],
 'crates_c': [('c', (809, 552), (876, 540), (783, 536), 485, 2), ('c', (898, 501), (953, 488), (859, 493), 468, 1),
              ('g', (908, 559), (948, 548), (871, 542), 521, 1), ('o', (960, 547), (998, 539), (922, 533), 502, 1)],
}
