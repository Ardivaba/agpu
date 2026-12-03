// gltf-reader: reads a model file with an npm package and offers the result as a service.
// No panel: this plugin only works for other plugins.
import { definePlugin } from "@agpu/editor";
import { open, type Document } from "gltf-forge";            // npm: glTF, GLB and FBX in one reader
import { writeFile, mkdir } from "node:fs/promises";
import { join, basename } from "node:path";

interface ReadResult {
  meshes: { name: string; vertices: number; triangles: number; buffer: string; material: number }[];
  materials: { name: string; baseColor?: string; normal?: string; roughness?: string }[];
  skeleton: { bones: { name: string; parent: number }[] };
}

export default definePlugin((plugin) => {
  const { editor } = plugin;

  plugin.service("gltf-reader", {
    // read({ path }) -> what is in the file, with the heavy parts written to the project's cache
    read: async ({ path }: { path: string }): Promise<ReadResult> => {
      const document: Document = await open(join(plugin.project, path));
      const cache = join(plugin.project, ".cache", "import", basename(path));
      await mkdir(cache, { recursive: true });

      const meshes = await Promise.all(document.meshes.map(async (mesh) => {
        const buffer = join(cache, `${mesh.name}.mesh`);
        await writeFile(buffer, mesh.interleaved({ position: true, normal: true, uv: true, skin: true }));
        return { name: mesh.name, vertices: mesh.vertexCount, triangles: mesh.triangleCount, buffer, material: mesh.material };
      }));

      const materials = await Promise.all(document.materials.map(async (material) => ({
        name: material.name,
        baseColor: await material.baseColor?.saveAs(join(cache, `${material.name}.color.png`)),
        normal:    await material.normal?.saveAs(join(cache, `${material.name}.normal.png`)),
        roughness: await material.roughness?.saveAs(join(cache, `${material.name}.rough.png`)),
      })));

      editor.log.info(`read ${path}: ${meshes.length} meshes, ${materials.length} materials`);
      return {
        meshes,
        materials,
        skeleton: { bones: document.skin?.joints.map((joint) => ({ name: joint.name, parent: joint.parentIndex })) ?? [] },
      };
    },

    // formats() -> which extensions this reader takes, for a file picker's filter
    formats: () => ({ extensions: [".glb", ".gltf", ".fbx"] }),
  });
});
