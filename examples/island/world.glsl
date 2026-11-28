// Helpers that read sg_state (included by the passes: common.glsl comes before the sg_state helpers).

// ---- the camera (shared by the cloud and image passes) --------------------------------------------------------------
vec3 viewForward(float yaw, float pitch) { return vec3(cos(pitch) * sin(yaw), sin(pitch), cos(pitch) * cos(yaw)); }

void cameraRay(vec2 uv01, vec2 res, vec3 eye, out vec3 rd)
{
    float yaw = sgStateF(S_YAW), pitch = sgStateF(S_PITCH);
    vec3 f = viewForward(yaw, pitch);
    vec3 r = normalize(cross(f, vec3(0, 1, 0)));
    vec3 u = cross(r, f);
    vec2 s = (uv01 * 2.0 - 1.0) * vec2(res.x / res.y, 1.0);
    float zoom = 1.0 / tan(radians(72.0) * 0.5);
    rd = normalize(f * zoom + r * s.x + u * s.y);
}

vec3 eyeBase()
{
    vec3 feet = sgStateV3(S_FEET);
    float bob = sgStateF(S_BOB);
    float swim = sgStateF(S_SWIM);
    return feet + vec3(0.0, EYE_H + (1.0 - swim) * 0.035 * sin(bob * 2.0), 0.0);
}

// ---- wind ------------------------------------------------------------------------------------------------------------
vec2  windDir()      { vec2 w = sgStateV2(S_WIND); return dot(w, w) > 0.0 ? normalize(w) : vec2(1.0, 0.0); }
float windSpeed()    { return sgStateF(S_WINDSTR); }
float rainAmount()   { return sgStateF(S_RAIN); }
// gusts: slow swells of the wind, travelling downwind
float gust(vec2 p, float t)
{
    vec2 w = windDir();
    float x = dot(p, w) * 0.05 - t * windSpeed() * 0.05;
    return 0.65 + 0.35 * sin(x * 3.1 + 1.7 * sin(t * 0.21)) * (0.6 + 0.4 * sin(t * 0.73 + p.y * 0.03));
}
