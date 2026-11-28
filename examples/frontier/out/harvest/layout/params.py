# Fitted numbers for the harvest scene (see NOTES.md). World: the camera stands at x = z = 0 looking down -Z; y = 0 is
# the level the woman, the red robot and the thin robot stand on.
EYE = 1.62          # eye height above that level: the standing figures' feet are 1.56 to 1.64 m under the eye
PITCH = 2.91        # degrees up (crawlerfit4.py; horizon row 412.6)
CAM_X = 0.0; CAM_Z = 0.0
# crawler (crawlerfit4.py r: edges of a player render of it against the reference's, fov 40):
# pixel column of its origin, horizontal distance, yaw, origin height relative to the eye, pitch (nose down), roll
CRAWLER = [471.98, 20.051, 32.65, -1.161, 2.38, -1.53]
# figures: [pixel column, horizontal distance, yaw, height of the feet relative to the eye, scale]
FIG = {
 'mech':   [171.2, 8.80, 87.8, -1.64, 1.35],      # fit4.py (column and yaw) on the third rebuild; distance and height by its feet and antenna rows
 'woman':  [379.65, 8.438, -17.7, -1.559, 1.0],   # fit4.py on the reworked model
 'digger': [623.4, 11.955, 33.0, -1.677, 1.1],    # fit4.py; the art's is a little larger in frame: 1.1
 'blower': [914.3, 16.14, 16.4, -1.623, 1.0],     # fit4.py
 'alien':  [1073.7, 12.72, -43.4, -2.159, 1.0],   # fit4.py for place and yaw; scale 1 puts its head on the art's row 478
}
TRUCK = [1092.4, 62.79, -64.65, -2.087]        # fit4.py truck2: pixel column, distance, yaw, wheels' height relative to the eye
BALLOON = [998.0, 157.0, 64.0, 20.0, 1.0]      # pixel of its origin (where the payload hangs from the envelope), view depth, yaw, scale
FIG_PITCH = {'alien': 12.0}                  # leaning forward a little, so the squat reads as a crouch
