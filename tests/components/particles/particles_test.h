/* particles_test.h — GPU particles (src/particles), included by components_test.c: the built-in ParticleEmitter
   component (scene data), a GPU component bursting an emitter (sgpu_particles.glsl), plane and physics collisions,
   die-on-collision, sg_game_reset, the editor's edit mode (a live entity, wall clock), and that a game without particles
   pays nothing (no pool). Counters through sg_game_particle_stats (a blocking readback). */
static sg_particle_stats particle_stats(sg_game* g)
{
    sg_particle_stats s = { .size = sizeof s };
    sg_game_particle_stats(g, &s);
    return s;
}

static void test_particles(sg_context* ctx)
{
    printf("particles: tests/components/particles (emitters, GPU component bursts, collisions)\n");
    char* schema = NULL;
    sg_result r = sg_particles_schema_json(&schema);
    CHECK(r == SG_OK && schema && strstr(schema, "\"Rate\"") && strstr(schema, "\"CollidePhysics\"") && strstr(schema, "\"Particle Emitter\""),
          "sg_particles_schema_json: the built-in ParticleEmitter's fields");
    sg_free(schema);

    char dir[1200];
    snprintf(dir, sizeof dir, "%s/tests/components/particles", g_native);
    sg_game* g = NULL;
    sg_game_desc gd = { .size = sizeof gd };
    r = sg_game_load(ctx, dir, &gd, &g);
    CHECK(r == SG_OK, "load (%s)", r ? sg_last_error() : "");
    if (r) { if (g) printf("%s\n", sg_game_diagnostics(g)); sg_game_destroy(g); return; }
    sg_view* v = NULL;
    sg_view_create_offscreen(ctx, 640, 360, &v);
    run_frames(g, v, 90);   /* 1.5 s */
    sg_particle_stats s = particle_stats(g);
    printf("    active %u, capacity %u, emitters %u, alive %u, drawn %u, spawned %u, starved %u, collisions %u, dropped %u\n",
           s.active, s.capacity, s.emitters, s.alive, s.drawn, s.spawned, s.starved, s.collisions, s.requests_dropped);
    CHECK(s.active && s.emitters == 3 && s.capacity >= 4096, "three emitters, a pool");
    /* rain 2000/s for 1.5 s, the burst of 777 at tick 30, the hose 500/s */
    uint32_t want = 2000 * 3 / 2 + 777 + 500 * 3 / 2;
    CHECK(s.spawned >= want * 95 / 100 && s.spawned <= want * 105 / 100, "spawned %u (expected about %u: rate, and the GPU component's burst)", s.spawned, want);
    /* alive: rain lives 1 s (2000), the burst 3 s (777), the hose's particles die on the wall after ~0.3 s (~170, not 750) */
    CHECK(s.alive > 2600 && s.alive < 3250, "alive %u (2000 rain + 777 burst + ~170 hose: they die on the physics wall)", s.alive);
    CHECK(s.collisions > 1000, "collisions %u (the rain bounces on the plane, the hose hits the wall)", s.collisions);
    CHECK(s.drawn > 1000 && s.drawn <= s.alive, "drawn %u of %u (frustum culled)", s.drawn, s.alive);
    CHECK(s.starved == 0 && s.requests_dropped == 0, "no starved spawns, no dropped requests");
    char png[1200];
    snprintf(png, sizeof png, "%s/particles.png", g_out);
    sg_view_screenshot(v, png);
    printf("    wrote %s\n", png);
    /* the picture: the burst's additive sparks brighten their corner, the rain is blue */
    sg_game_reset(g);
    run_frames(g, v, 2);
    s = particle_stats(g);
    CHECK(s.alive < 200, "sg_game_reset empties the pool (alive %u after 2 frames)", s.alive);
    sg_view_destroy(v);
    sg_game_destroy(g);

    /* a game without particles: the module stays off (no pool, nothing recorded) */
    snprintf(dir, sizeof dir, "%s/examples/components-basic", g_native);
    r = sg_game_load(ctx, dir, &gd, &g);
    if (r == SG_OK) {
        sg_view_create_offscreen(ctx, 320, 180, &v);
        run_frames(g, v, 5);
        s = particle_stats(g);
        CHECK(!s.active && s.capacity == 0, "a game without emitters or emitting code: no particle pool (active %u, capacity %u)", s.active, s.capacity);
        sg_view_destroy(v);
        sg_game_destroy(g);
    }

    /* the editor's edit mode: a live entity with a ParticleEmitter simulates on the wall clock and draws in its views */
    r = sg_game_create_scene(ctx, SG_GAME_EDITOR, &g);
    CHECK(r == SG_OK, "create scene game");
    if (r) return;
    sg_game_set_world_space(g, SG_WORLD_SBOX);
    sg_entity_desc e = { .size = sizeof e, .id = 5, .mesh = UINT32_MAX, .material_override = UINT32_MAX,
                         .position = { 0, 0, 40 }, .rotation = { 0, 0, 0, 1 }, .scale = { 1, 1, 1 }, .flags = SG_ENTITY_VISIBLE };
    sg_scene_set_entities(g, &e, 1);
    r = sg_game_set_entity_components(g, 5, "[{\"type\":\"ParticleEmitter\",\"Rate\":1000,\"Lifetime\":[2,2],\"Speed\":[50,80],\"ConeAngle\":30,\"Size\":[6,6,6,6]}]");
    CHECK(r == SG_OK, "set_entity_components(ParticleEmitter) (%s)", r ? sg_last_error() : "");
    sg_view_create_offscreen(ctx, 320, 180, &v);
    float view[16] = { 0, 0, -1, 0,   -1, 0, 0, 0,   0, 1, 0, 0,   0, -40, -150, 1 };
    float n = 1, z = 10000, sx = 1.0f, sy = sx * 320.0f / 180.0f;
    float proj[16] = { sx, 0, 0, 0,  0, sy, 0, 0,  0, 0, z / (n - z), -1,  0, 0, n * z / (n - z), 0 };
    for (int i = 0; i < 30; i++) { sg_game_render_view(g, v, view, proj, 0); Sleep(10); }
    s = particle_stats(g);
    CHECK(s.active && s.alive > 50 && s.drawn > 0, "edit mode: the emitter runs on the wall clock and draws (alive %u, drawn %u)", s.alive, s.drawn);
    snprintf(png, sizeof png, "%s/particles_editor.png", g_out);
    sg_view_screenshot(v, png);
    sg_game_set_entity_components(g, 5, NULL);
    for (int i = 0; i < 3; i++) sg_game_render_view(g, v, view, proj, 0);
    s = particle_stats(g);
    CHECK(!s.active, "removing the emitter turns the system off (active %u, emitters %u, alive %u)", s.active, s.emitters, s.alive);
    sg_view_destroy(v);
    sg_game_destroy(g);
}
