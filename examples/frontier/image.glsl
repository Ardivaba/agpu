// The project's Image pass. Each scene has its own sky, planets, haze and grade, written as a whole pass of its own
// (<scene>_pass.glsl: edit those); tools/scene_pass.py turns each into sky_<scene>.glsl, with its names suffixed so
// they can all be included here, and the loaded scene's is the one drawn (iScene: its index in project.json
// "sgpu.scenes"). After editing a pass: sh tools/build_passes.sh
#include "sky_camp.glsl"
#include "sky_outpost.glsl"
#include "sky_harvest.glsl"
#include "sky_compound.glsl"
#include "sky_town.glsl"

void mainImage(out vec4 fragColor, in vec2 fragCoord)
{
    if (iScene == 4) townImage(fragColor, fragCoord);
    else if (iScene == 3) compoundImage(fragColor, fragCoord);
    else if (iScene == 2) harvestImage(fragColor, fragCoord);
    else if (iScene == 1) outpostImage(fragColor, fragCoord);
    else campImage(fragColor, fragCoord);
}
