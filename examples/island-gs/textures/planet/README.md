# Planet terrain textures

These repeat textures are derived from the island's existing [Poly Haven](https://polyhaven.com/license) CC0 sources:

- [Aerial Rocks 02](https://polyhaven.com/a/aerial_rocks_02), Rob Tuytel: cliff surface and normal.
- [Dense Sand](https://polyhaven.com/a/dense_sand), Dimitrios Savva: grain albedo and normal.

`WorldTerrainMaterials` binds these as independent repeating images, so mipmapped filtering never crosses into a different atlas material. The original island atlases and cave textures remain unchanged.

| Texture | Channels | Size |
| --- | --- | --- |
| `cliff-surface.png` | encoded linear luminance, roughness, height, AO | 2048² |
| `cliff-normal.png` | tangent normal X/Y, height, AO | 2048² |
| `grain-albedo.png` | sRGB RGB, roughness | 4096² |
| `grain-normal.png` | tangent normal X/Y, height, AO | 4096² |

The cliff's luminance channel uses the inverse of `Isl.ToLinear`; decode it with that polynomial before shading. The other channels remain linear data. Native textures use RGBA8 UNORM with repeat and mipmap filtering. The normal map is needed only while mapped-normal detail is visible; the packed surface retains colour, joints, roughness and occlusion farther away.

Rebuild from the repository root, after obtaining the existing island source atlases:

```powershell
node examples/island/tools/fetch-textures.mjs
node examples/island-gs/tools/build-planet-materials.mjs
```

The second command performs CPU image processing only, using the native toolchain's ffmpeg. It preserves source images and writes these four derived PNG files plus `manifest.json`. The manifest records source and output SHA256 hashes, crop coordinates, channel packing and attribution. Re-running with identical source images and toolchain produces byte-identical outputs. Optional `--source`, `--project` and `--ffmpeg` arguments support isolated builds.

## Biome ground atlases

The climate biomes add two 2×2 atlases of [Poly Haven](https://polyhaven.com/license) CC0 ground materials, packed exactly like the island's atlases. Each is 2048² with four 1024² tiles; tile `t` sits at x = `(t & 1) * 1024`, y = `(t >> 1) * 1024`.

| Texture | Channels | Size |
| --- | --- | --- |
| `biome-cold-albedo.png`, `biome-dry-albedo.png` | sRGB RGB, roughness | 2048² |
| `biome-cold-normal.png`, `biome-dry-normal.png` | tangent normal X/Y (OpenGL), height, AO | 2048² |

| Tile | Cold | Dry |
| --- | --- | --- |
| 0 | fresh snow, close up | warm desert sand |
| 1 | snow field from above | cracked dry mud |
| 2 | tundra moss over stony ground | dry steppe / savanna grass |
| 3 | boreal floor, pine needles | red laterite soil |

- [Snow 02](https://polyhaven.com/a/snow_02), Rob Tuytel: cold tile 0.
- [Snow Field Aerial](https://polyhaven.com/a/snow_field_aerial), Rob Tuytel: cold tile 1.
- [Aerial Grass Rock](https://polyhaven.com/a/aerial_grass_rock), Rob Tuytel: cold tile 2.
- [Forest Ground 03](https://polyhaven.com/a/forrest_ground_03), Rob Tuytel: cold tile 3.
- [Sandy Gravel 02](https://polyhaven.com/a/sandy_gravel_02), Dario Barresi: dry tile 0.
- [Mud Cracked Dry 03](https://polyhaven.com/a/mud_cracked_dry_03), Dario Barresi and Dimitrios Savva: dry tile 1.
- [Withered Grass](https://polyhaven.com/a/withered_grass), Charlotte Baglioni: dry tile 2.
- [Red Laterite Soil Stones](https://polyhaven.com/a/red_laterite_soil_stones), Amal Kumar: dry tile 3.

`biome-manifest.json` records per tile the asset, authors, real-world size, mean linear albedo (exact sRGB decode, averaged over the tile) and mean roughness, height and AO, plus source and output SHA256 hashes. The shader's far-distance averages come from those means.

Rebuild from the repository root:

```powershell
node examples/island-gs/tools/build-biome-materials.mjs --force
```

It downloads the 1k maps (about 70 MB, verified against the API's MD5) into the ignored `src-biome/` folder, packs them with the native toolchain's ffmpeg, and deletes the downloads afterwards unless `--keep-src` is given. Without `--force` it does nothing while the outputs exist. Re-running with the same sources and toolchain produces byte-identical outputs.
