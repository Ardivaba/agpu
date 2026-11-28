# Prints the road's centre line for town_pass.glsl: the tyre tracks' curve, traced on the picture (pixels of the
# 1288 x 725 reference) and put on the ground through the reference camera (refcam.py), smoothed to ROAD_N points.
import refcam as C
PIX = [(880, 725), (840, 650), (790, 600), (745, 555), (735, 510), (770, 470), (835, 440), (815, 415), (800, 400)]
P = [C.ground(x, y) for x, y in PIX]
P = [(p[0], p[2]) for p in P]
# carry it on straight behind the camera and past the tower
d0 = (P[0][0] - P[1][0], P[0][1] - P[1][1]); P = [(P[0][0] + d0[0] * 6, P[0][1] + d0[1] * 6)] + P
d1 = (P[-1][0] - P[-2][0], P[-1][1] - P[-2][1]); P = P + [(P[-1][0] + d1[0] * 0.5, P[-1][1] + d1[1] * 0.5)]
def cr(p0, p1, p2, p3, t):
    return tuple(0.5 * ((2 * p1[i]) + (-p0[i] + p2[i]) * t + (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * t * t + (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * t ** 3) for i in range(2))
out = []
Q = [P[0]] + P + [P[-1]]
for i in range(1, len(Q) - 2):
    for k in range(2): out.append(cr(Q[i - 1], Q[i], Q[i + 1], Q[i + 2], k / 2))
out.append(P[-1])
print('const int ROAD_N = %d;' % len(out))
print('const vec2 ROAD[ROAD_N] = vec2[](' + ', '.join('vec2(%.2f, %.2f)' % p for p in out) + ');')
