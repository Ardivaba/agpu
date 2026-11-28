/* what sgpu_ui.glsl takes from a component program (sgpu_gsharp.glsl), for the engine's passes, which have none:
   no keyboard (a deferred tree takes the pointer only), the frame count for a clock */
bool  sgKeyDown(int code)    { return false; }
float sgKeyPressed(int code) { return 0.0; }
float sgKey(int code)        { return 0.0; }
vec3  iResolution = vec3(1920.0, 1080.0, 1.0);
float iTime = 0.0;
float iTimeDelta = 1.0 / 60.0;
