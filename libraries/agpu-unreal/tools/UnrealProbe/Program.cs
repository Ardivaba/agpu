// UnrealProbe: what an Unreal project's or pack's loose .uasset files hold, as far as CUE4Parse (Apache-2.0) reads
// them, and the two things that can be taken out of UNCOOKED (editor) assets today.
//
//   dotnet run -c Release -- list     <folder> [--game GAME_UE5_3] [--json]
//   dotnet run -c Release -- textures <folder> <out folder> [name filter]
//   dotnet run -c Release -- meshes   <folder> [name filter]
//
// list      every package: its main export's class, whether it is cooked, and what of it is readable
// textures  writes <out>/<name>.png for every Texture2D whose source art is stored as PNG inside the package
//           (how the editor keeps imported textures), and <out>/<name>.thumb.png for packages with a thumbnail
// meshes    skeletal meshes as the editor stores them: vertices, triangles, bones, influences, material slots
//
// The folder is read in place; nothing is written outside <out folder>.
using System.Text.Json;
using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Assets;
using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse.UE4.Assets.Exports.Animation;
using CUE4Parse.UE4.Assets.Exports.Material;
using CUE4Parse.UE4.Assets.Exports.SkeletalMesh;
using CUE4Parse.UE4.Assets.Exports.StaticMesh;
using CUE4Parse.UE4.Assets.Exports.Texture;
using CUE4Parse.UE4.Objects.UObject;
using CUE4Parse.UE4.Versions;

if (args.Length < 2) { Console.Error.WriteLine("usage: UnrealProbe list|textures|meshes <folder> ..."); return 2; }
var command = args[0];
var folder = Path.GetFullPath(args[1]);
var game = EGame.GAME_UE5_3;
var gameAt = Array.IndexOf(args, "--game");
if (gameAt >= 0 && !Enum.TryParse(args[gameAt + 1], out game)) { Console.Error.WriteLine($"unknown game version {args[gameAt + 1]}"); return 2; }
var json = args.Contains("--json");
var rest = args.Skip(2).Where((a, i) => !a.StartsWith("--") && (gameAt < 0 || i + 2 != gameAt + 1)).ToArray();

var provider = new DefaultFileProvider(folder, SearchOption.AllDirectories, true, new VersionContainer(game));
provider.Initialize();
var files = provider.Files.Values.Where(f => f.Path.EndsWith(".uasset", StringComparison.OrdinalIgnoreCase)).OrderBy(f => f.Path).ToList();

switch (command)
{
    case "list": return List();
    case "textures": return rest.Length < 1 ? Usage() : Textures(rest[0], rest.Length > 1 ? rest[1] : "");
    case "meshes": return Meshes(rest.Length > 0 ? rest[0] : "");
    default: return Usage();
}

int Usage() { Console.Error.WriteLine("usage: UnrealProbe list|textures|meshes <folder> ..."); return 2; }

// The export a package is named after (the asset itself; the others are its sub-objects).
UObject? MainExport(IPackage package, string name) =>
    package.GetExports().FirstOrDefault(e => string.Equals(e.Name, name, StringComparison.OrdinalIgnoreCase)) ?? package.GetExports().FirstOrDefault();

int List()
{
    var byClass = new SortedDictionary<string, int>();
    var readable = new SortedDictionary<string, int>();
    var rows = new List<object>();
    int failed = 0, cooked = 0;
    foreach (var file in files)
    {
        try
        {
            var package = provider.LoadPackage(file);
            var main = MainExport(package, file.NameWithoutExtension);
            var type = main?.ExportType ?? "?";
            var isCooked = package is Package p && p.Summary.PackageFlags.HasFlag(EPackageFlags.PKG_FilterEditorOnly);
            if (isCooked) cooked++;
            var what = main switch
            {
                UStaticMesh sm => sm.RenderData?.LODs?.Length > 0 ? "render data" : "no render data (geometry is in the editor's MeshDescription bulk data: not parsed)",
                USkeletalMesh sk => sk.LODModels?.Length > 0 ? $"LOD model: {sk.LODModels[0].NumVertices} vertices, {sk.LODModels[0].Indices?.Length / 3} triangles, {sk.ReferenceSkeleton.FinalRefBoneInfo.Length} bones" : "no LOD model",
                UTexture2D tex => tex.PlatformData?.Mips?.Length > 0 ? $"platform data {tex.PlatformData.SizeX}x{tex.PlatformData.SizeY} {tex.Format}" : "no platform data (pixels are in the editor's source art: PNG inside the package, see `textures`)",
                UAnimSequence anim => anim.CompressedDataStructure != null || anim.RawAnimationData?.Length > 0 ? "tracks" : $"no tracks ({anim.NumFrames} frames; the keys are in the editor's sequencer data model: not parsed)",
                UMaterialInstanceConstant mi => $"parameters: {mi.TextureParameterValues.Length} textures, {mi.ScalarParameterValues.Length} scalars",
                _ => "properties",
            };
            byClass[type] = byClass.GetValueOrDefault(type) + 1;
            var key = $"{type}: {(what.Contains(':') ? what[..what.IndexOf(':')] : what.Split('(')[0].Trim())}";
            readable[key] = readable.GetValueOrDefault(key) + 1;
            rows.Add(new { path = file.Path, type, cooked = isCooked, readable = what });
        }
        catch (Exception error)
        {
            failed++;
            rows.Add(new { path = file.Path, type = "?", cooked = false, readable = $"FAILED: {error.GetType().Name}: {error.Message.Split('\n')[0]}" });
        }
    }
    if (json) { Console.WriteLine(JsonSerializer.Serialize(rows)); return 0; }
    Console.WriteLine($"{files.Count} packages under {folder} ({cooked} cooked, {files.Count - cooked - failed} uncooked, {failed} unreadable)");
    foreach (var (type, count) in byClass) Console.WriteLine($"  {count,6}  {type}");
    Console.WriteLine("what is readable:");
    foreach (var (what, count) in readable) Console.WriteLine($"  {count,6}  {what}");
    return 0;
}

// An uncooked Texture2D keeps the imported picture as a PNG stream inside the package (FTextureSource with
// bPNGCompressed). CUE4Parse does not decode the source; the PNG itself is found by its signature and its IEND chunk.
// A package's first PNG, when small and before the exports, is its thumbnail.
static List<(int start, int length)> Pngs(byte[] data)
{
    var found = new List<(int, int)>();
    ReadOnlySpan<byte> magic = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
    for (var at = 0; at + 8 < data.Length;)
    {
        var next = data.AsSpan(at).IndexOf(magic);
        if (next < 0) break;
        var start = at + next;
        var cursor = start + 8;
        var ok = false;
        while (cursor + 12 <= data.Length)                         // walk the chunks: length, type, data, crc
        {
            var length = (data[cursor] << 24) | (data[cursor + 1] << 16) | (data[cursor + 2] << 8) | data[cursor + 3];
            var isEnd = data[cursor + 4] == 'I' && data[cursor + 5] == 'E' && data[cursor + 6] == 'N' && data[cursor + 7] == 'D';
            if (length < 0 || cursor + 12 + length > data.Length) break;
            cursor += 12 + length;
            if (isEnd) { ok = true; break; }
        }
        if (ok) found.Add((start, cursor - start));
        at = ok ? cursor : start + 8;
    }
    return found;
}

int Textures(string outFolder, string filter)
{
    Directory.CreateDirectory(outFolder);
    int written = 0, without = 0;
    foreach (var file in files.Where(f => f.Name.Contains(filter, StringComparison.OrdinalIgnoreCase)))
    {
        IPackage package;
        try { package = provider.LoadPackage(file); } catch { continue; }
        if (MainExport(package, file.NameWithoutExtension) is not UTexture2D) continue;
        var data = file.Read();
        // PNG streams before the end of the package's header are its thumbnail (the editor's 256 px preview); the
        // source art is in the export data after it
        var header = package is Package p ? p.Summary.TotalHeaderSize : 0;
        var pngs = Pngs(data);
        if (Environment.GetEnvironmentVariable("PROBE_DEBUG") != null && package is Package dp)
            Console.WriteLine($"  debug {file.NameWithoutExtension}: header {dp.Summary.TotalHeaderSize}, thumbnail table {dp.Summary.ThumbnailTableOffset}, bulk {dp.Summary.BulkDataStartOffset}, size {data.Length}, pngs {string.Join(" ", pngs.Select(x => $"{x.start}+{x.length}"))}");
        var thumbnail = pngs.Where(x => x.start < header).ToList();
        var sources = pngs.Where(x => x.start >= header).ToList();
        if (thumbnail.Count > 0)
            File.WriteAllBytes(Path.Combine(outFolder, file.NameWithoutExtension + ".thumb.png"), data.AsSpan(thumbnail[0].start, thumbnail[0].length).ToArray());
        if (sources.Count == 0) { without++; Console.WriteLine($"{file.NameWithoutExtension}: no PNG source in the package (a cooked texture, or source art kept as raw pixels or JPEG){(thumbnail.Count > 0 ? "; thumbnail written" : "")}"); continue; }
        var source = sources.MaxBy(x => x.length);
        File.WriteAllBytes(Path.Combine(outFolder, file.NameWithoutExtension + ".png"), data.AsSpan(source.start, source.length).ToArray());
        var width = (data[source.start + 16] << 24) | (data[source.start + 17] << 16) | (data[source.start + 18] << 8) | data[source.start + 19];
        var height = (data[source.start + 20] << 24) | (data[source.start + 21] << 16) | (data[source.start + 22] << 8) | data[source.start + 23];
        Console.WriteLine($"{file.NameWithoutExtension}: {width}x{height} PNG, {source.length} bytes{(thumbnail.Count > 0 ? " (+ thumbnail)" : "")}");
        written++;
    }
    Console.WriteLine($"{written} textures written to {outFolder}, {without} without a PNG source");
    return 0;
}

int Meshes(string filter)
{
    foreach (var file in files.Where(f => f.Name.Contains(filter, StringComparison.OrdinalIgnoreCase)))
    {
        UObject? main;
        try { main = MainExport(provider.LoadPackage(file), file.NameWithoutExtension); } catch { continue; }
        if (main is not USkeletalMesh mesh || mesh.LODModels is not { Length: > 0 }) continue;
        var lod = mesh.LODModels[0];
        var soft = lod.Sections.Sum(s => s.SoftVertices?.Length ?? 0);
        var influences = lod.Sections.Where(s => s.SoftVertices?.Length > 0).Select(s => s.MaxBoneInfluences).DefaultIfEmpty(0).Max();
        Console.WriteLine($"{file.NameWithoutExtension}: {lod.NumVertices} vertices ({soft} stored per section with position, tangents, UVs and bone weights), "
                          + $"{lod.Indices?.Length / 3} triangles, {lod.Sections.Length} sections, {mesh.ReferenceSkeleton.FinalRefBoneInfo.Length} bones, up to {influences} influences, "
                          + $"materials: {string.Join(", ", mesh.SkeletalMaterials.Select(m => m.MaterialSlotName.Text))}");
        if (filter.Length > 0)
            Console.WriteLine("  bones: " + string.Join(", ", mesh.ReferenceSkeleton.FinalRefBoneInfo.Select(b => b.Name.Text)));
    }
    return 0;
}
