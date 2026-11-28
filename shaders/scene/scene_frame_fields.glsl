/* Fields of the per-frame constants block (std140 == std430 here: only vec4/mat4/uvec4). Included inside a block
   declaration by scene_common.glsl (uniform) and camera.comp (storage). Must match scene_frame in scene_internal.h. */
    mat4  view;
    mat4  proj;
    mat4  viewProj;
    mat4  invViewProj;
    mat4  shadowViewProj;
    vec4  cameraPos;      /* xyz, w = time */
    vec4  sunDir;         /* xyz towards the sun (normalized), w = 1 if shadows enabled */
    vec4  sunColor;       /* rgb * intensity, w = cos(sun disk angular radius) */
    vec4  skyZenith;      /* rgb, w = sky intensity */
    vec4  skyHorizon;
    vec4  skyGround;
    vec4  ambient;        /* rgb * intensity */
    vec4  fogColor;       /* rgb, w = density (1/m) */
    vec4  fogParams;      /* x = start distance, y = height falloff, z = exposure, w = shadow texel size */
    vec4  frustum[6];     /* camera planes (xyz normal pointing inside, w distance) */
    vec4  shadowFrustum[6];
    uvec4 counts;         /* x instances, y lights, z lines, w flags (SCENE_FLAG_*) */
    uvec4 selection[2];   /* up to 8 selected entity ids, 0 = unused */
    vec4  viewport;       /* w, h, 1/w, 1/h */
    vec4  grid;           /* x cell size, y major every n, z fade distance, w near plane */
    vec4  outline;        /* rgb outline color, w = far plane */
    vec4  shadowParams;   /* x depth bias, y normal bias (m), z pcf radius (texels), w strength */
    vec4  cameraParams;   /* x shadow distance, y shadow back distance, z shadow map size, w 1 = GPU camera in use */
    vec4  shadowConfig;   /* x depth bias (m), y normal bias (m): inputs for fitting the shadow on the GPU; zw = this render's
                             TAA jitter minus the previous render's (uv units; camera.comp): velocity - zw is the motion */
    vec4  skyParams;      /* x skybox texture layer (-1 none), y skybox intensity */
    /* frame history (motion vectors, temporal filters; scene README "Frame history"): this view's previous render */
    mat4  prevViewProj;   /* the previous render's viewProj (= viewProj when there is no history) */
    mat4  prevInvViewProj;
    vec4  prevCameraPos;  /* xyz, w = previous render's time */
    vec4  history;        /* x 1 = the previous render of this view exists (same size), y seconds since it, z render index, w 1 = G-buffer on */
    uvec4 historyAddr;    /* xy previous instances (SgInstance[], buffer address, 0 = none), zw previous skin matrices (mat4[]) */
