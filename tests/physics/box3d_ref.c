/*
 * box3d_ref.c — runs the physics_test scenes on the CPU Box3D reference library (Erin Catto, MIT;
 * ../shaders/References/Box3D) for a qualitative comparison with the GPU port.
 *   box3d_ref pyramid <rows> <gap> <sleep 0|1>     prints max displacement per second
 *   box3d_ref stack <n>
 */
#include "box3d/box3d.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int main(int argc, char** argv)
{
    const char* scene = argc > 1 ? argv[1] : "pyramid";
    int rows = argc > 2 ? atoi(argv[2]) : 20;
    float gap = argc > 3 ? (float)atof(argv[3]) : 0.02f;
    int sleep = argc > 4 ? atoi(argv[4]) : 1;
    b3WorldDef wd = b3DefaultWorldDef();
    wd.gravity = (b3Vec3){ 0, -9.81f, 0 };
    wd.enableSleep = sleep != 0;
    b3WorldId w = b3CreateWorld(&wd);
    b3BodyDef gd = b3DefaultBodyDef();
    gd.position = (b3Pos){ 0, -0.5f, 0 };
    b3BodyId g = b3CreateBody(w, &gd);
    b3ShapeDef sd = b3DefaultShapeDef();
    sd.baseMaterial.friction = 0.6f;
    b3BoxHull gh = b3MakeBoxHull(50, 0.5f, 50);
    b3CreateHullShape(g, &sd, &gh.base);
    b3BoxHull bh = b3MakeBoxHull(0.5f, 0.5f, 0.5f);
    b3BodyId ids[4096];
    float home[4096][3];
    int n = 0;
    if (strcmp(scene, "stack") == 0) {
        for (int i = 0; i < rows; i++, n++) {
            b3BodyDef bd = b3DefaultBodyDef();
            bd.type = b3_dynamicBody;
            bd.position = (b3Pos){ 0, 0.5f + i, 0 };
            home[n][0] = 0; home[n][1] = 0.5f + i; home[n][2] = 0;
            ids[n] = b3CreateBody(w, &bd);
            b3CreateHullShape(ids[n], &sd, &bh.base);
        }
    } else {
        for (int r = 0; r < rows; r++) {
            int cnt = rows - r;
            for (int i = 0; i < cnt; i++, n++) {
                b3BodyDef bd = b3DefaultBodyDef();
                bd.type = b3_dynamicBody;
                float x = (i - (cnt - 1) * 0.5f) * (1.0f + gap), y = 0.5f + r;
                bd.position = (b3Pos){ x, y, 0 };
                home[n][0] = x; home[n][1] = y; home[n][2] = 0;
                ids[n] = b3CreateBody(w, &bd);
                b3CreateHullShape(ids[n], &sd, &bh.base);
            }
        }
    }
    for (int sec = 1; sec <= 10; sec++) {
        for (int s = 0; s < 60; s++) b3World_Step(w, 1.0f / 60.0f, 4);
        float md = 0;
        int awake = 0;
        for (int i = 0; i < n; i++) {
            b3Pos p = b3Body_GetPosition(ids[i]);
            float dx = (float)p.x - home[i][0], dy = (float)p.y - home[i][1], dz = (float)p.z - home[i][2];
            float d = sqrtf(dx * dx + dy * dy + dz * dz);
            if (d > md) md = d;
            awake += b3Body_IsAwake(ids[i]);
        }
        printf("t=%ds maxd=%.4f awake=%d\n", sec, md, awake);
    }
    b3DestroyWorld(w);
    return 0;
}
