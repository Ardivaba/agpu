#ifndef ISLAND_PLANET_RENDER_BRIDGE
#define ISLAND_PLANET_RENDER_BRIDGE
void SetFrame(float bodyRadius, float renderRadius, vec3 right, vec3 up, vec3 forward, vec3 sun)
{
    sg_camera.params.w = max(renderRadius, 0.0);
    sg_camera.chartRight = vec4(right, max(bodyRadius, 0.0));
    sg_camera.chartUp = vec4(up, 0.0);
    sg_camera.chartForward = vec4(forward, 0.0);
    sg_camera.sunOverride = vec4(sun, 1.0);
}
#endif
