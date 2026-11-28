# skinning

Skinned glTF characters animated on the GPU from `scene.json` (`"animation": { "clip", "speed", "loop" }`): glTF skins
(JOINTS_0 / WEIGHTS_0, inverse binds, joint node TRS) and animations (resampled at 30 Hz) are uploaded once; clip
sampling, crossfades, the joint hierarchy and skinning run in compute / vertex shaders every frame.

Models from [KhronosGroup/glTF-Sample-Assets](https://github.com/KhronosGroup/glTF-Sample-Assets), licences next to them:

* `CesiumMan.glb` — CC-BY 4.0 (Cesium), `CesiumMan.LICENSE.md`
* `Fox.glb` — CC0 (model by PixelMannen) + CC-BY 4.0 (rigging and animation by tomkranis, glTF conversion by
  @AsoboStudio and @scurest), `Fox.LICENSE.md`
* `RiggedFigure.glb` — CC-BY 4.0 (Cesium), `RiggedFigure.LICENSE.md`
