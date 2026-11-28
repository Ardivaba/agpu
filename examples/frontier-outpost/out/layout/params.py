# Fitted numbers (written by hand from fit.py's output). Camera first.
EYE = 2.088; PITCH = 0.248          # camfit.py: joint chamfer fit with the trike, hover bike, gun robot and hand at true scale
# hero: [pixel column of its ground point, horizontal distance m, yaw deg, scale, (sink m)]
HERO = {
 'trike': [275.78, 9.786, -126.26, 1.0],
 'rider': [490.0, 9.2, -47, 1.0],
 'hover': [748.30, 12.209, 46.50, 1.0],
 'drifter': [680.0, 12.3, -15, 1.04],
 'gunner': [1214.1, 20.29, -98.5, 1.0],
 'hand': [202.2, 45.7, 170.0, 1.0],
 'rig': [1144.97, 34.764, -59.18, 1.0],      # fit.py rig: 0.87 px mean outline-to-edge, true scale, wheels on the ground
 'rig2': [583.50, 95.28, 59.76, 1.0],
 'rig3': [492.15, 107.70, -7.31, 1.0],
 'truck': [101.9, 54.5, 166.3, 1.0],     # fit.py truck (x, yaw); distance between the fit (57) and the container's size (52.6)

 'drone': [0, 0, 0, 0.68],
}
TRUCK_SCALE = [1.0, 1.0, 1.0]
DRIFTER_PITCH = -8.0

# image.glsl constants changed from the sky teammate's stand-in values (setglsl.py writes them)
KNOBS = {
 # tonefit.py: grade and haze density by band statistics of the untinted hardware and figures (band error 18.2 -> 11.3 of 255, with a pull towards a plain grade)
 'GRADE_GAMMA': 'vec3(0.912, 0.949, 0.885)',
 'GRADE_GAIN': 'vec3(1.054, 1.070, 0.976)',
 'GRADE_CONTRAST': '0.124',
 'GRADE_SATURATION': '1.529',
 'GRADE_LIFT': 'vec3(0.037, 0.013, 0.046)',
 'HAZE_DENSITY': '0.0075',    # tonefit gives 0.013 from the near hardware; the middle rig (95 m) and the hauler say less
 'HAZE_MAX': '0.92',
 'HAZE_SHADE': '0.10',
 # by eye against the art
 'MIST_STRENGTH': '1.00',
 'MIST_SPREAD': '0.90',
 'SMOKE_WIDTH': '0.50',
 'SMOKE_STRENGTH': '1.00',
}
