using System.Numerics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Assets;
using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse.UE4.Assets.Exports.Material;
using CUE4Parse.UE4.Assets.Exports.SkeletalMesh;
using CUE4Parse.UE4.Assets.Exports.Texture;
using CUE4Parse.UE4.Assets.Exports.StaticMesh;
using CUE4Parse.UE4.Assets.Exports.Animation;
using CUE4Parse.UE4.Assets.Objects;
using CUE4Parse.UE4.Objects.MovieScene;
using CUE4Parse.UE4.Objects.UObject;
using CUE4Parse.UE4.Versions;

/// <summary>
/// The importers: one raw .uasset in, engine-native files out.
///
/// Unreal is left-handed, +Z up, in centimetres; the engine is right-handed, +Y up, in metres. A point (x, y, z)
/// becomes (x, z, y) / 100: swapping two axes is the mirror that changes the handedness, so triangles are turned
/// over, and a rotation quaternion (x, y, z, w) becomes (-x, -z, -y, w).
///
/// Skeletal meshes are not written as glTF here: the parsed mesh goes to agpu-importers-common as a "rig dump"
/// (the same files its own FBX reader produces) and `import-common.rig` writes the .glb, so one glTF writer, one
/// set of options (clips, retargeting, attachments, bone folding) serves FBX, Unity and Unreal alike.
/// </summary>
public sealed class Convert( Unreal plugin )
{
	static readonly Dictionary<EGame, DefaultFileProvider> Providers = new();

	public static string Hash( string text ) => System.Convert.ToHexString( SHA1.HashData( Encoding.UTF8.GetBytes( text ) ) )[..20].ToLowerInvariant();

	/// <summary>In words, for the browser: what an import of this class of asset gives today.</summary>
	public static string Reachable( string cls, bool cooked ) => (cls, cooked) switch
	{
		(_, true) => "no: cooked packages are not converted yet (untested: no sample)",
		("SkeletalMesh", _) => "yes: a skinned .glb (skeleton, weights, material slots)",
		("StaticMesh", _) => "yes: a .glb from the editor's mesh description (LOD 0, materials from the slots' instances)",
		("Texture2D", _) => "yes: the source art (decoded with the open Oodle decoder; the option `oodle` may name your own Unreal install's Oodle library)",
		("MaterialInstanceConstant", _) => "yes: base colour and its texture as a scene material (graphs are not converted)",
		("AnimSequence", _) => "yes: a .clips.glb from the sequencer data model's control rig keys, for a character's `clips` option",
		("Material" or "MaterialFunction", _) => "no: a material graph has no counterpart",
		("World", _) => "no: levels are not converted",
		("Blueprint", _) => "a character Blueprint: its skeletal mesh with the static meshes on its sockets, as one .glb; other Blueprints: no",
		_ => "no",
	};

	/// <summary>The importer option `oodle`: the Oodle library of the user's own Unreal install, or null (the open decoder).</summary>
	static string? Oodle( JsonNode? p ) { var path = Unreal.Text( p?["options"], "oodle" ).Trim(); return path.Length == 0 ? null : path.StartsWith( "~/" ) ? Path.Combine( Environment.GetFolderPath( Environment.SpecialFolder.UserProfile ), path[2..] ) : path; }

	static Vector3 Point( CUE4Parse.UE4.Objects.Core.Math.FVector v ) => new( (float)v.X / 100f, (float)v.Z / 100f, (float)v.Y / 100f );
	static Vector3 Direction( float x, float y, float z ) { var d = new Vector3( x, z, y ); var l = d.Length(); return l > 1e-12f ? d / l : new Vector3( 0, 1, 0 ); }
	static Quaternion Turn( CUE4Parse.UE4.Objects.Core.Math.FQuat q ) => Quaternion.Normalize( new Quaternion( -(float)q.X, -(float)q.Z, -(float)q.Y, (float)q.W ) );

	static (Package package, EGame game) Load( string file, JsonNode? siblings )
	{
		var game = EGame.GAME_UE5_3;
		var info = file + ".agpu.json";
		if ( !File.Exists( info ) && siblings is JsonArray list )
			info = list.Select( s => Unreal.Text( s, "path" ) ).FirstOrDefault( s => s.EndsWith( ".agpu.json" ) && File.Exists( s ) ) ?? info;
		try { if ( File.Exists( info ) ) game = Project.ParseGame( Unreal.Text( JsonNode.Parse( File.ReadAllText( info ) ), "game" ) ); } catch { /* the default */ }
		DefaultFileProvider provider;
		lock ( Providers )
			if ( !Providers.TryGetValue( game, out provider! ) )
				Providers[game] = provider = Project.MakeProvider( Directory.CreateDirectory( Path.Combine( Path.GetTempPath(), "agpu-unreal-provider" ) ).FullName, game );
		return (new Package( Path.GetFileNameWithoutExtension( file ), File.ReadAllBytes( file ), null, null, null, provider, true ), game);
	}

	public static UObject? Main( Package package, string name ) =>
		((IPackage)package).GetExports().FirstOrDefault( e => string.Equals( e.Name, name, StringComparison.OrdinalIgnoreCase ) ) ?? ((IPackage)package).GetExports().FirstOrDefault();

	/// <summary>The name of the object a reference points at, without loading the package it lives in.</summary>
	static string NameOf( Package package, FPackageIndex? index )
	{
		if ( index == null || index.IsNull ) return "";
		try
		{
			if ( index.IsImport ) return package.ImportMap[-index.Index - 1].ObjectName.Text;
			if ( index.IsExport ) return package.ExportMap[index.Index - 1].ObjectName.Text;
		}
		catch { /* an index outside the tables */ }
		return "";
	}

	// ---- probe -------------------------------------------------------------------------------------------------------

	public object? Probe( JsonNode? p )
	{
		var file = Unreal.Text( p, "file" );
		if ( !File.Exists( file ) ) return new JsonObject { ["ok"] = false, ["reason"] = $"no such file: {file}" };
		try
		{
			using var stream = File.OpenRead( file );
			var tag = new byte[4];
			if ( stream.Read( tag ) < 4 || BitConverter.ToUInt32( tag ) != 0x9E2A83C1 )
				return new JsonObject { ["ok"] = false, ["reason"] = "not an Unreal package (no package tag at the start of the file)" };
		}
		catch ( IOException error ) { return new JsonObject { ["ok"] = false, ["reason"] = error.Message }; }
		try
		{
			var (package, _) = Load( file, p?["siblings"] );
			var name = Path.GetFileNameWithoutExtension( file );
			var main = package.ExportMap.FirstOrDefault( e => string.Equals( e.ObjectName.Text, name, StringComparison.OrdinalIgnoreCase ) ) ?? package.ExportMap.FirstOrDefault();
			var cls = main?.ClassName ?? "";
			var cooked = package.Summary.PackageFlags.HasFlag( EPackageFlags.PKG_FilterEditorOnly );
			var wanted = Unreal.Text( p, "importer" ) switch { "skeletal-mesh" => "SkeletalMesh", "static-mesh" => "StaticMesh", "texture" => "Texture2D", "material" => "MaterialInstanceConstant", "animation" => "AnimSequence", "blueprint" => "Blueprint", _ => "" };
			var details = new JsonObject { ["class"] = cls, ["cooked"] = cooked, ["importable"] = Reachable( cls, cooked ) };
			if ( wanted.Length > 0 && cls != wanted ) return new JsonObject { ["ok"] = false, ["reason"] = $"the package holds a {cls}, not a {wanted}", ["details"] = details };
			return new JsonObject { ["ok"] = true, ["type"] = Unreal.Kind( cls ).type, ["details"] = details };
		}
		catch ( Exception error ) { return new JsonObject { ["ok"] = false, ["reason"] = $"CUE4Parse cannot read the package: {error.Message.Split( '\n' )[0]}" }; }
	}

	// ---- import ------------------------------------------------------------------------------------------------------

	public async Task<object?> Import( JsonNode? p, Job job )
	{
		var file = Unreal.Text( p, "file" );
		var into = Unreal.Text( p, "into" );
		if ( file.Length == 0 || into.Length == 0 ) throw new BusException( "bad-params", "import needs file and into" );
		if ( !File.Exists( file ) ) throw new BusException( "not-found", $"no such file: {file}" );
		Directory.CreateDirectory( into );
		var name = Unreal.Text( p?["item"], "name", Path.GetFileNameWithoutExtension( file ) );
		var (package, _) = await Task.Run( () => Load( file, p?["siblings"] ) );
		if ( package.Summary.PackageFlags.HasFlag( EPackageFlags.PKG_FilterEditorOnly ) )
			throw new BusException( "plugin-error", "this is a cooked package: cooked meshes and textures are not converted yet (untested for lack of a sample)" );
		var main = await Task.Run( () => Main( package, Path.GetFileNameWithoutExtension( file ) ) );
		var warnings = new JsonArray();
		switch ( main )
		{
			case USkeletalMesh mesh: return await SkeletalMesh( p, job, package, mesh, into, name, warnings );
			case UTexture2D texture: return await Task.Run( () => Texture( p, job, file, texture, into, name, warnings ) );
			case UMaterialInstanceConstant material: return MaterialInstance( p, job, package, material, into, name, warnings );
			case UStaticMesh staticMesh: return await StaticMesh( p, job, file, staticMesh, into, name, warnings );
			case UObject { ExportType: "Blueprint" }: return await Blueprint( p, job, package, into, name, warnings );
			case UAnimSequence sequence: return await Animation( p, job, file, package, sequence, into, name, warnings );
			default:
				throw new BusException( "plugin-error", $"a {main?.ExportType ?? "package without exports"} cannot be imported: {Reachable( main?.ExportType ?? "", false )}" );
		}
	}

	// ---- dependencies as the registry hands them over -----------------------------------------------------------------

	sealed record Dep( string Id, string Name, string Type, string? Raw, string? Asset, JsonArray RawAll );

	static List<Dep> Deps( JsonNode? p )
	{
		var result = new List<Dep>();
		foreach ( var dep in p?["deps"] as JsonArray ?? [] )
		{
			var raw = (dep?["raw"] as JsonArray)?.FirstOrDefault( r => Unreal.Text( r, "role", "main" ) == "main" );
			var type = Unreal.Text( dep, "type" );
			var asset = (dep?["assets"] as JsonArray)?.FirstOrDefault( a => Unreal.Text( a, "type" ) == type ) ?? (dep?["assets"] as JsonArray)?.FirstOrDefault();
			result.Add( new Dep( Unreal.Text( dep, "id" ), Unreal.Text( dep, "name" ), type, raw == null ? null : Unreal.Text( raw, "path" ), asset == null ? null : Unreal.Text( asset, "path" ),
				(dep?["raw"] as JsonArray)?.DeepClone() as JsonArray ?? new JsonArray() ) );
		}
		return result;
	}

	/// <summary>
	/// A material instance's parameters as the renderer sees them: its own overrides on top of the defaults of the parent
	/// material's parameter expressions (the parent comes along as a sidecar). Texture values are (object name, package
	/// path) so engine resources (/Engine/...: Black, DefaultNormal) can be told apart.
	/// </summary>
	public sealed class MaterialParameters
	{
		public readonly Dictionary<string, (string name, string path)> Textures = new( StringComparer.OrdinalIgnoreCase );
		public readonly Dictionary<string, float> Scalars = new( StringComparer.OrdinalIgnoreCase );
		public readonly Dictionary<string, float[]> Vectors = new( StringComparer.OrdinalIgnoreCase );
		public readonly Dictionary<string, bool> Switches = new( StringComparer.OrdinalIgnoreCase );
		public readonly HashSet<string> Overridden = new( StringComparer.OrdinalIgnoreCase );
		public string Parent = "";
	}

	/// <summary>The package path an import or export lives in (/Game/..., /Engine/...).</summary>
	static string PathOf( Package package, FPackageIndex? index )
	{
		try
		{
			if ( index is not { IsImport: true } ) return "";
			var import = package.ImportMap[-index.Index - 1];
			var outer = import.OuterIndex;
			while ( outer is { IsImport: true } )
			{
				var next = package.ImportMap[-outer.Index - 1];
				if ( next.OuterIndex is not { IsImport: true } ) return next.ObjectName.Text;
				outer = next.OuterIndex;
			}
		}
		catch { /* outside the tables */ }
		return "";
	}

	static MaterialParameters Parameters( Package package, UMaterialInstanceConstant instance, IEnumerable<string> sidecars ) =>
		Parameters( package, instance, sidecars.Select( f => { try { return Load( f, null ).package; } catch { return null; } } ).Where( x => x != null ).Select( x => x! ) );

	public static MaterialParameters Parameters( Package package, UMaterialInstanceConstant instance, IEnumerable<Package> parents )
	{
		var result = new MaterialParameters { Parent = NameOf( package, instance.Parent ) };
		// the parent material's defaults (the Material at the top of the chain; intermediate instances' overrides are not read)
		foreach ( var material in parents )
		{
			try
			{
				foreach ( var e in ((IPackage)material).GetExports() )
				{
					var parameter = e.GetOrDefault<FName>( "ParameterName" ).Text;
					if ( string.IsNullOrEmpty( parameter ) || parameter == "None" ) continue;
					switch ( e.ExportType )
					{
						case "MaterialExpressionTextureSampleParameter2D" or "MaterialExpressionTextureObjectParameter":
							var texture = e.GetOrDefault<FPackageIndex?>( "Texture", null );
							result.Textures.TryAdd( parameter, (NameOf( material, texture ), PathOf( material, texture )) );
							break;
						case "MaterialExpressionScalarParameter": result.Scalars.TryAdd( parameter, e.GetOrDefault( "DefaultValue", 0f ) ); break;
						case "MaterialExpressionVectorParameter":
							var c = e.GetOrDefault( "DefaultValue", new CUE4Parse.UE4.Objects.Core.Math.FLinearColor( 0, 0, 0, 1 ) );
							result.Vectors.TryAdd( parameter, [c.R, c.G, c.B, c.A] );
							break;
						case "MaterialExpressionStaticSwitchParameter" or "MaterialExpressionStaticBoolParameter":
							result.Switches.TryAdd( parameter, e.GetOrDefault( "DefaultValue", false ) );
							break;
					}
				}
			}
			catch { /* not a material package */ }
		}
		foreach ( var parameter in instance.TextureParameterValues )
		{
			var key = parameter.ParameterInfo?.Name.Text ?? parameter.Name ?? "";
			result.Textures[key] = (NameOf( package, parameter.ParameterValue ), PathOf( package, parameter.ParameterValue ));
			result.Overridden.Add( key );
		}
		foreach ( var parameter in instance.ScalarParameterValues ) { var key = parameter.ParameterInfo?.Name.Text ?? parameter.Name ?? ""; result.Scalars[key] = parameter.ParameterValue; result.Overridden.Add( key ); }
		foreach ( var parameter in instance.VectorParameterValues )
			if ( parameter.ParameterValue is { } c ) { var key = parameter.ParameterInfo?.Name.Text ?? parameter.Name ?? ""; result.Vectors[key] = [c.R, c.G, c.B, c.A]; result.Overridden.Add( key ); }
		foreach ( var parameter in instance.StaticParameters?.StaticSwitchParameters ?? [] )
			if ( parameter.ParameterInfo?.Name.Text is { Length: > 0 } key ) { result.Switches[key] = parameter.Value; result.Overridden.Add( key ); }
		return result;
	}

	/// <summary>
	/// What of the parameters the engine has a place for, by the names Unreal projects give them: base colour, normal,
	/// ORM and emissive textures (engine resources such as /Engine/.../Black are no texture), roughness, metallic,
	/// an emissive tint. Textures by OBJECT name; the caller looks the imported files up among the dependencies.
	/// </summary>
	public static (string? baseTexture, string? normal, string? orm, string? emissive, float? roughness, float? metallic, float[]? emissiveColor, List<string> unused) Meaning( MaterialParameters parameters )
	{
		string? Pick( Func<string, bool> wanted ) => parameters.Textures.Where( t => wanted( t.Key.ToLowerInvariant() ) && t.Value.name.Length > 0 && !t.Value.path.StartsWith( "/Engine/", StringComparison.OrdinalIgnoreCase ) )
			.OrderByDescending( t => parameters.Overridden.Contains( t.Key ) ).Select( t => t.Value.name ).FirstOrDefault();
		var normal = Pick( k => k.Contains( "normal" ) );
		var orm = Pick( k => !k.Contains( "normal" ) && (System.Text.RegularExpressions.Regex.IsMatch( k, "(^|[^a-z])orm([^a-z]|$)" ) || k.Contains( "occlusionroughnessmetal" )) );
		var emissiveOn = parameters.Switches.Where( s => s.Key.ToLowerInvariant().Contains( "emissi" ) ).Select( s => (bool?)s.Value ).FirstOrDefault() ?? true;
		var emissive = emissiveOn ? Pick( k => k.Contains( "emissi" ) ) : null;
		var baseTexture = Pick( k => !k.Contains( "emissi" ) && !k.Contains( "normal" ) && !k.Contains( "mask" ) && !k.Contains( "rough" ) && !k.Contains( "metal" ) && !k.Contains( "grunge" ) && !k.Contains( "orm" )
			&& (k.Contains( "base" ) || k.Contains( "albedo" ) || k.Contains( "diffuse" ) || k.Contains( "color" ) || k.Contains( "colour" ) || k.Contains( "texture" ) || k.Contains( "main" )) );
		// a scalar is the final value only when no texture feeds the same channel (Synty's Metallic multiplies a metallic-smoothness map)
		bool Fed( params string[] words ) => parameters.Textures.Keys.Any( k => words.Any( w => k.Contains( w, StringComparison.OrdinalIgnoreCase ) ) );
		float? Scalar( string name ) => parameters.Scalars.TryGetValue( name, out var v ) && !Fed( name, "smooth" ) ? v : null;
		var tint = emissive != null ? parameters.Vectors.Where( v => v.Key.ToLowerInvariant().Contains( "emissi" ) ).Select( v => v.Value ).FirstOrDefault() : null;
		var used = new[] { baseTexture, normal, orm, emissive };
		var unused = parameters.Textures.Where( t => parameters.Overridden.Contains( t.Key ) && !used.Contains( t.Value.name ) ).Select( t => $"{t.Key} = {t.Value.name}" ).ToList();
		return (baseTexture, normal, orm, emissive, orm == null ? Scalar( "Roughness" ) : null, orm == null ? Scalar( "Metallic" ) : null, tint, unused);
	}

	/// <summary>A material instance (the raw file and its sidecars) as {name, color, roughness, metallic, texture?, normal?, orm?, emissiveTexture?, emissive?} with project paths of the imported textures.</summary>
	static JsonObject Describe( Package package, UMaterialInstanceConstant instance, IEnumerable<string> sidecars, string label, List<Dep> deps, JsonArray warnings, bool sceneKeys )
	{
		var parameters = Parameters( package, instance, sidecars );
		var (baseTexture, normal, orm, emissive, roughness, metallic, tint, _) = Meaning( parameters );
		var description = new JsonObject { ["name"] = label, ["color"] = new JsonArray( 1.0, 1.0, 1.0, 1.0 ), ["roughness"] = Math.Clamp( roughness ?? 0.8f, 0f, 1f ), ["metallic"] = Math.Clamp( metallic ?? 0f, 0f, 1f ) };
		foreach ( var (key, sceneKey, textureName, what) in new[] { ("texture", "texture", baseTexture, "base colour"), ("normal", "normalTexture", normal, "normal"), ("orm", "ormTexture", orm, "ORM"), ("emissiveTexture", "emissiveTexture", emissive, "emissive") } )
		{
			if ( textureName == null ) continue;
			var texture = deps.FirstOrDefault( d => d.Type == "texture" && string.Equals( d.Name, textureName, StringComparison.OrdinalIgnoreCase ) );
			if ( texture?.Asset != null ) description[sceneKeys ? sceneKey : key] = texture.Asset;
			else warnings.Add( $"material {label}: its {what} texture {textureName} was not imported: left out" );
		}
		if ( description["emissiveTexture"] != null )
			description["emissive"] = tint is { } c ? new JsonArray( c[0], c[1], c[2] ) : new JsonArray( 1.0, 1.0, 1.0 );
		if ( baseTexture == null ) warnings.Add( $"material {label}: no texture parameter that looks like a base colour: a plain material" );
		if ( parameters.Textures.Count == 0 && parameters.Parent.Length > 0 ) warnings.Add( $"material {label}: the parent material {parameters.Parent} did not come along: only the instance's own parameters are known" );
		return description;
	}

	/// <summary>The texture OBJECT names a material instance's scene material uses (base, normal, ORM, emissive).</summary>
	public static List<string> TexturesUsed( Package package, string name, IEnumerable<Package> parents )
	{
		if ( Main( package, name ) is not UMaterialInstanceConstant instance ) return [];
		var (baseTexture, normal, orm, emissive, _, _, _, _) = Meaning( Parameters( package, instance, parents ) );
		return new[] { baseTexture, normal, orm, emissive }.Where( t => t != null ).Select( t => t! ).Distinct().ToList();
	}

	// ---- material instances ------------------------------------------------------------------------------------------

	object? MaterialInstance( JsonNode? p, Job job, Package package, UMaterialInstanceConstant material, string into, string name, JsonArray warnings )
	{
		var sidecars = (p?["siblings"] as JsonArray ?? []).Select( s => Unreal.Text( s, "path" ) ).Where( f => f.EndsWith( ".uasset", StringComparison.OrdinalIgnoreCase ) && File.Exists( f ) ).ToList();
		var entry = Describe( package, material, sidecars, name, Deps( p ), warnings, true );
		var (_, _, _, _, _, _, _, unused) = Meaning( Parameters( package, material, sidecars ) );
		var dropped = new List<string>();
		if ( unused.Count > 0 ) dropped.Add( "texture parameters " + string.Join( ", ", unused.Take( 6 ) ) );
		dropped.Add( $"the parent material's node graph (only its parameter defaults are used)" );
		warnings.Add( "dropped: " + string.Join( "; ", dropped ) );
		var output = name + ".material.json";
		File.WriteAllText( job.Wrote( Path.Combine( into, output ) ), entry.ToJsonString( new JsonSerializerOptions { WriteIndented = true } ) + "\n" );
		return new JsonObject { ["assets"] = new JsonArray( new JsonObject { ["path"] = output, ["type"] = "material", ["main"] = true } ), ["warnings"] = warnings };
	}

	// ---- textures ----------------------------------------------------------------------------------------------------

	object? Texture( JsonNode? p, Job job, string file, UTexture2D texture, string into, string name, JsonArray warnings )
	{
		var data = File.ReadAllBytes( file );
		var header = ((Package)texture.Owner!).Summary.TotalHeaderSize;
		// 1. the source art as the editor keeps it when it is not packed: a PNG stream in the export data
		ReadOnlySpan<byte> magic = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
		byte[]? png = null;
		for ( var at = Math.Max( 0, header ); at < data.Length; )
		{
			var next = data.AsSpan( at ).IndexOf( magic );
			if ( next < 0 ) break;
			var found = Project.PngAt( data, at + next );
			if ( found != null && (png == null || found.Length > png.Length) ) png = found;
			at += next + 8;
		}
		// 2. the editor bulk data in the package trailer (UE 5.2+), usually Oodle-compressed
		if ( png == null )
		{
			try { png = TextureSource.Unpack( data, texture, Oodle( p ), warnings ); }
			catch ( NeedsOodle error )
			{
				throw new BusException( "unavailable", $"{name}: needs Oodle: {error.Message}. Set the importer option `oodle` to the Oodle library of your own "
					+ "Unreal Engine install (see the library's README), or export the texture from the Unreal editor." );
			}
		}
		if ( png == null ) throw new BusException( "plugin-error", $"{name}: the package holds no source art this importer can read" );
		if ( png[0] == 0x89 && Png.Recompress( png ) is { } smaller )
		{
			warnings.Add( $"the source PNG was barely compressed ({png.Length / 1048576.0:F1} MB): deflated again to {smaller.Length / 1048576.0:F1} MB, pixels unchanged" );
			png = smaller;
		}
		var output = name + (png[0] == 0xFF ? ".jpg" : ".png");
		File.WriteAllBytes( job.Wrote( Path.Combine( into, output ) ), png );
		return new JsonObject { ["assets"] = new JsonArray( new JsonObject { ["path"] = output, ["type"] = "texture", ["main"] = true } ), ["warnings"] = warnings };
	}

	// ---- skeletal meshes ---------------------------------------------------------------------------------------------

	/// <summary>A static mesh riding on a bone of the character: what a Blueprint's StaticMeshComponent on a socket is.</summary>
	sealed record Attachment( string Label, string File, string Bone, Matrix4x4 Local );

	async Task<object?> SkeletalMesh( JsonNode? p, Job job, Package package, USkeletalMesh mesh, string into, string name, JsonArray warnings, List<Attachment>? attachments = null )
	{
		if ( mesh.LODModels is not { Length: > 0 } ) throw new BusException( "plugin-error", "the skeletal mesh has no LOD model" );
		var lod = mesh.LODModels[0];
		var skeletonPose = SkeletonOf( p );
		if ( skeletonPose == null ) warnings.Add( "the mesh's Skeleton asset did not come along: clips of that skeleton are retargeted instead of played as Unreal plays them" );
		var skeleton = mesh.ReferenceSkeleton;
		var bones = skeleton.FinalRefBoneInfo;
		var dump = Directory.CreateTempSubdirectory( "agpu-unreal-rig-" ).FullName;
		try
		{
			// ---- the skeleton: node 0 is the file's root (not a joint), bone i is node i + 1
			var rotations = new Quaternion[bones.Length];
			var positions = new Vector3[bones.Length];
			var nodes = new JsonArray { Node( "", -1, false, Vector3.Zero, Quaternion.Identity, Vector3.Zero, Quaternion.Identity ) };
			for ( var i = 0; i < bones.Length; i++ )
			{
				var pose = skeleton.FinalRefBonePose[i];
				var localPosition = Point( pose.Translation );
				var localRotation = Turn( pose.Rotation );
				var parent = bones[i].ParentIndex;
				rotations[i] = parent >= 0 ? Quaternion.Normalize( rotations[parent] * localRotation ) : localRotation;
				positions[i] = parent >= 0 ? positions[parent] + Vector3.Transform( localPosition, rotations[parent] ) : localPosition;
				nodes.Add( Node( bones[i].Name.Text, parent + 1, true, localPosition, localRotation, positions[i], rotations[i], skeletonPose?.zero.GetValueOrDefault( bones[i].Name.Text ) is { } z && z != default ? z : null ) );
			}
			// ---- the materials: each slot's material instance, when it came along as a dependency, gives the textures
			var deps = Deps( p );
			var materials = new JsonArray();
			var given = new JsonObject();
			var attached = new List<string>();
			for ( var i = 0; i < mesh.SkeletalMaterials.Length; i++ )
			{
				var slot = mesh.SkeletalMaterials[i];
				var materialName = NameOf( package, slot.MaterialInterface );
				var label = materialName.Length > 0 ? materialName : slot.MaterialSlotName.Text;
				materials.Add( PlainMaterial( label ) );
				if ( materialName.Length > 0 && SlotMaterial( materialName, label, deps, warnings ) is { } description ) given[label] = description;
			}

			// ---- the vertices, section by section, three per triangle (turned over: the mirror changed the handedness)
			var parts = new JsonArray();
			long written = 0;
			using ( var vertexFile = new BinaryWriter( File.Create( Path.Combine( dump, "vertices.bin" ) ) ) )
			using ( var skinFile = new BinaryWriter( File.Create( Path.Combine( dump, "skin.bin" ) ) ) )
			{
				var most = 0;
				foreach ( var section in lod.Sections )
				{
					if ( section.bDisabled || section.SoftVertices is not { Length: > 0 } ) continue;
					var first = written;
					for ( var triangle = 0; triangle < section.NumTriangles; triangle++ )
						foreach ( var corner in (ReadOnlySpan<int>)[0, 2, 1] )
						{
							var index = (int)lod.Indices![section.BaseIndex + triangle * 3 + corner] - (int)section.BaseVertexIndex;
							if ( index < 0 || index >= section.SoftVertices.Length ) throw new BusException( "plugin-error", "the mesh's index buffer points outside its section" );
							var vertex = section.SoftVertices[index];
							var position = Point( vertex.Pos );
							var normal = Direction( vertex.Normal[2].X, vertex.Normal[2].Y, vertex.Normal[2].Z );
							vertexFile.Write( position.X ); vertexFile.Write( position.Y ); vertexFile.Write( position.Z );
							vertexFile.Write( normal.X ); vertexFile.Write( normal.Y ); vertexFile.Write( normal.Z );
							vertexFile.Write( vertex.UVs.Length > 0 ? vertex.UVs[0].U : 0f ); vertexFile.Write( vertex.UVs.Length > 0 ? vertex.UVs[0].V : 0f );
							// the four strongest influences, as node indices
							var influences = vertex.Infs.BoneIndex.Zip( vertex.Infs.BoneWeight, ( bone, weight ) => (bone, weight: (float)weight) )
								.Where( x => x.weight > 0 ).OrderByDescending( x => x.weight ).ToList();
							most = Math.Max( most, influences.Count );
							var sum = influences.Take( 4 ).Sum( x => x.weight );
							for ( var k = 0; k < 4; k++ )
								skinFile.Write( k < influences.Count && sum > 0 ? (uint)(section.BoneMap[influences[k].bone] + 1) : 0u );
							for ( var k = 0; k < 4; k++ )
								skinFile.Write( k < influences.Count && sum > 0 ? influences[k].weight / sum : (k == 0 && sum <= 0 ? 1f : 0f) );
							written++;
						}
					parts.Add( new JsonObject { ["node"] = name, ["mesh"] = name, ["material"] = (int)section.MaterialIndex, ["slot"] = (int)section.MaterialIndex,
						["first"] = first, ["count"] = written - first, ["nodeIndex"] = 0, ["skinned"] = true } );
				}
				if ( most > 4 ) warnings.Add( $"up to {most} bone influences per vertex: the four strongest are kept" );

				// ---- rigid attachments: every vertex fully on its bone, placed at the bind pose (bone x socket x component)
				foreach ( var attachment in attachments ?? [] )
				{
					var bone = Array.FindIndex( bones, b => string.Equals( b.Name.Text, attachment.Bone, StringComparison.OrdinalIgnoreCase ) );
					if ( bone < 0 ) { warnings.Add( $"attachment {attachment.Label}: no bone '{attachment.Bone}' in the skeleton: left out" ); continue; }
					MeshDescription description;
					try { description = ReadDescription( File.ReadAllBytes( attachment.File ), p, attachment.Label, job, warnings ); }
					catch ( BusException error ) { warnings.Add( $"attachment {attachment.Label}: {error.Message}" ); continue; }
					var (count, ps, ns, uvs, _, _, groups) = Geometry( description, attachment.Label, warnings );
					var matrix = attachment.Local * Matrix4x4.CreateFromQuaternion( rotations[bone] ) * Matrix4x4.CreateTranslation( positions[bone] );
					Matrix4x4.Invert( matrix, out var inverse );
					var normalMatrix = Matrix4x4.Transpose( inverse );
					var mirrored = matrix.GetDeterminant() < 0;
					var (attachmentMesh, _) = Load( attachment.File, null );
					var staticMesh = Main( attachmentMesh, Path.GetFileNameWithoutExtension( attachment.File ) ) as UStaticMesh;
					foreach ( var (group, indices) in groups )
					{
						var first = written;
						var slot = materials.Count;
						var (label, description2) = staticMesh != null ? GroupMaterial( staticMesh, description, group, Deps( p ), warnings ) : ($"{attachment.Label}{group}", null);
						materials.Add( PlainMaterial( label ) );
						if ( description2 != null ) given[label] = description2;
						for ( var k = 0; k < indices.Count; k += 3 )
							foreach ( var corner in mirrored ? (ReadOnlySpan<int>)[0, 2, 1] : [0, 1, 2] )
							{
								var i = indices[k + corner];
								var position = Vector3.Transform( new Vector3( ps[i * 3], ps[i * 3 + 1], ps[i * 3 + 2] ), matrix );
								var normal = Vector3.Normalize( Vector3.TransformNormal( new Vector3( ns[i * 3], ns[i * 3 + 1], ns[i * 3 + 2] ), normalMatrix ) );
								vertexFile.Write( position.X ); vertexFile.Write( position.Y ); vertexFile.Write( position.Z );
								vertexFile.Write( normal.X ); vertexFile.Write( normal.Y ); vertexFile.Write( normal.Z );
								vertexFile.Write( uvs[i * 2] ); vertexFile.Write( uvs[i * 2 + 1] );
								skinFile.Write( (uint)(bone + 1) ); skinFile.Write( 0u ); skinFile.Write( 0u ); skinFile.Write( 0u );
								skinFile.Write( 1f ); skinFile.Write( 0f ); skinFile.Write( 0f ); skinFile.Write( 0f );
								written++;
							}
						parts.Add( new JsonObject { ["node"] = name, ["mesh"] = name, ["material"] = slot, ["slot"] = slot,
							["first"] = first, ["count"] = written - first, ["nodeIndex"] = 0, ["skinned"] = true } );
					}
					attached.Add( $"{attachment.Label} on {attachment.Bone}" );
				}
			}
			if ( attached.Count > 0 ) warnings.Add( "attachments: " + string.Join( ", ", attached ) );
			if ( written == 0 ) throw new BusException( "plugin-error", "the skeletal mesh has no triangles in its first LOD" );

			var meta = new JsonObject
			{
				["sourceUnitMeters"] = 1, ["skins"] = 1, ["animations"] = 0, ["blendShapes"] = 0, ["materials"] = materials, ["textures"] = new JsonArray(),
				["parts"] = parts, ["skippedNodes"] = 0, ["nodes"] = nodes, ["takes"] = new JsonArray(),
			};
			File.WriteAllText( Path.Combine( dump, "meta.json" ), meta.ToJsonString() );

			// ---- the .glb is written by the common importers, with the user's options (clips, bone folding...) on top
			var options = (p?["options"] as JsonObject)?.DeepClone() as JsonObject ?? new JsonObject();
			if ( given.Count > 0 && options["materials"] == null ) options["materials"] = given;
			var result = await CallCommon( "rig", new JsonObject { ["dir"] = dump, ["into"] = into, ["name"] = name, ["options"] = options }, job );
			foreach ( var warning in result?["warnings"] as JsonArray ?? [] ) warnings.Add( warning?.DeepClone() );
			var answer = new JsonObject { ["assets"] = result?["assets"]?.DeepClone() ?? new JsonArray(), ["warnings"] = warnings };
			if ( result?["details"] is { } details ) answer["details"] = details.DeepClone();
			foreach ( var asset in answer["assets"] as JsonArray ?? [] ) job.Wrote( Path.Combine( into, Unreal.Text( asset, "path" ) ) );
			return answer;
		}
		finally { try { Directory.Delete( dump, true ); } catch { /* a temp folder */ } }
	}

	static JsonObject PlainMaterial( string label ) => new()
	{
		["name"] = label, ["color"] = new JsonArray( 0.8, 0.8, 0.8 ), ["emissive"] = new JsonArray( 0, 0, 0 ),
		["roughness"] = 0.8, ["metallic"] = 0, ["opacity"] = 1, ["albedo"] = null, ["normal"] = null,
	};

	/// <summary>A slot's material instance (a fetched dependency, its parent material a sidecar of it) for the common importers.</summary>
	static JsonObject? SlotMaterial( string materialName, string label, List<Dep> deps, JsonArray warnings )
	{
		var dep = deps.FirstOrDefault( d => d.Type == "material" && string.Equals( d.Name, materialName, StringComparison.OrdinalIgnoreCase ) );
		if ( dep?.Raw == null || !File.Exists( dep.Raw ) ) { warnings.Add( $"material {label}: not among the dependencies; a plain material is used" ); return null; }
		try
		{
			var (materialPackage, _) = Load( dep.Raw, null );
			if ( Main( materialPackage, materialName ) is not UMaterialInstanceConstant instance ) { warnings.Add( $"material {label} is a material graph, not an instance: a plain material is used" ); return null; }
			var sidecars = dep.RawAll.Where( r => Unreal.Text( r, "role", "main" ) == "sidecar" ).Select( r => Unreal.Text( r, "path" ) ).Where( f => f.EndsWith( ".uasset", StringComparison.OrdinalIgnoreCase ) && File.Exists( f ) );
			return Describe( materialPackage, instance, sidecars, label, deps, warnings, false );
		}
		catch ( Exception error ) { warnings.Add( $"material {label}: cannot be read ({error.Message.Split( '\n' )[0]})" ); return null; }
	}

	// ---- static meshes -----------------------------------------------------------------------------------------------

	/// <summary>LOD 0's mesh description of an uncooked static mesh package (the first trailer payload that reads as one).</summary>
	static MeshDescription ReadDescription( byte[] data, JsonNode? p, string name, Job job, JsonArray warnings )
	{
		var entries = Payloads.Trailer( data, out var start );
		MeshDescription? description = null;
		var problems = new List<string>();
		foreach ( var entry in entries )
		{
			job.Token.ThrowIfCancellationRequested();
			byte[] raw;
			try { raw = Payloads.Unpack( data.AsSpan( (int)(start + entry.Offset), (int)entry.Size ), Oodle( p ) ); }
			catch ( NeedsOodle error ) { throw new BusException( "unavailable", $"{name}: needs Oodle: {error.Message}. Set the importer option `oodle` (see the library's README)." ); }
			try { description = MeshDescription.Read( raw ); break; }
			catch ( InvalidDataException error ) { problems.Add( error.Message ); }
		}
		if ( description == null )
			throw new BusException( "plugin-error", entries.Count == 0
				? $"{name}: the package has no mesh description payload (a static mesh saved before UE 5.2 keeps it elsewhere: not read yet)"
				: $"{name}: no payload reads as a mesh description: {string.Join( "; ", problems.Take( 2 ) )}" );
		if ( description.UvChannels > 1 ) warnings.Add( $"{description.UvChannels} UV channels: channel 0 is kept (the others are usually lightmap UVs)" );

		return description;
	}

	/// <summary>Engine-space vertices (one per vertex instance) and, per polygon group, its triangles turned over.</summary>
	static (int count, float[] positions, float[] normals, float[] uvs, Vector3 lo, Vector3 hi, SortedDictionary<int, List<int>> groups) Geometry( MeshDescription description, string name, JsonArray warnings )
	{
		var count = description.InstanceVertex.Length;
		var positions = new float[count * 3];
		var normals = new float[count * 3];
		var uvs = new float[count * 2];
		var lo = new Vector3( float.MaxValue ); var hi = new Vector3( float.MinValue );
		var missingNormals = description.Normals.Length < count * 3;
		for ( var i = 0; i < count; i++ )
		{
			var v = description.InstanceVertex[i];
			if ( v < 0 || v * 3 + 2 >= description.Positions.Length ) continue;
			var position = new Vector3( description.Positions[v * 3], description.Positions[v * 3 + 2], description.Positions[v * 3 + 1] ) / 100f;
			positions[i * 3] = position.X; positions[i * 3 + 1] = position.Y; positions[i * 3 + 2] = position.Z;
			lo = Vector3.Min( lo, position ); hi = Vector3.Max( hi, position );
			var normal = missingNormals ? new Vector3( 0, 1, 0 ) : Direction( description.Normals[i * 3], description.Normals[i * 3 + 1], description.Normals[i * 3 + 2] );
			normals[i * 3] = normal.X; normals[i * 3 + 1] = normal.Y; normals[i * 3 + 2] = normal.Z;
			if ( description.Uvs.Length >= (i + 1) * 2 ) { uvs[i * 2] = description.Uvs[i * 2]; uvs[i * 2 + 1] = description.Uvs[i * 2 + 1]; }
		}
		if ( missingNormals ) warnings.Add( "the mesh description has no normals: flat up-facing normals were written" );
		var groups = new SortedDictionary<int, List<int>>();
		for ( var t = 0; t < description.TrianglePolygonGroup.Length; t++ )
		{
			if ( !description.TriangleValid[t] ) continue;
			var corners = description.TriangleInstances.AsSpan( t * 3, 3 );
			if ( corners[0] < 0 || corners[1] < 0 || corners[2] < 0 || corners[0] >= count || corners[1] >= count || corners[2] >= count ) continue;
			if ( !groups.TryGetValue( description.TrianglePolygonGroup[t], out var list ) ) groups[description.TrianglePolygonGroup[t]] = list = [];
			list.Add( corners[0] ); list.Add( corners[2] ); list.Add( corners[1] );        // turned over: the axis swap mirrored it
		}
		if ( groups.Count == 0 ) throw new BusException( "plugin-error", $"{name}: the mesh description has no triangles" );

		return (count, positions, normals, uvs, lo, hi, groups);
	}

	/// <summary>A polygon group's slot -> the mesh's static material -> its material instance (a dependency).</summary>
	static (string label, JsonObject? given) GroupMaterial( UStaticMesh mesh, MeshDescription description, int group, List<Dep> deps, JsonArray warnings )
	{
		// an uncooked mesh keeps its slots as a tagged property (the typed field is filled for cooked meshes)
		var statics = mesh.StaticMaterials is { Length: > 0 } typed ? typed : mesh.GetOrDefault<FStaticMaterial[]>( "StaticMaterials", [] ) ?? [];
		var slotName = group < description.GroupSlotNames.Length ? description.GroupSlotNames[group] : "";
		var slot = statics.FirstOrDefault( s => string.Equals( s.ImportedMaterialSlotName?.Text, slotName, StringComparison.OrdinalIgnoreCase ) )
			?? (group < statics.Length ? statics[group] : null);
		var materialName = slot == null ? "" : NameOf( (Package)mesh.Owner!, slot.MaterialInterface );
		var label = materialName.Length > 0 ? materialName : slotName.Length > 0 ? slotName : $"material{group}";
		return (label, materialName.Length > 0 ? SlotMaterial( materialName, label, deps, warnings ) : null);
	}


	/// <summary>
	/// An uncooked static mesh: its MeshDescription (LOD 0, from the package trailer) as a .gltf + .bin in a temporary
	/// folder, materials naming the imported textures by file name; `import-common` packs it into the self-contained
	/// .glb (one glTF writer and validator for every route).
	/// </summary>
	async Task<object?> StaticMesh( JsonNode? p, Job job, string file, UStaticMesh mesh, string into, string name, JsonArray warnings )
	{
		var description = ReadDescription( await File.ReadAllBytesAsync( file ), p, name, job, warnings );
		var (count, positions, normals, uvs, lo, hi, groups) = Geometry( description, name, warnings );
		// ---- materials: the polygon group's slot -> the mesh's static material -> its material instance
		var deps = Deps( p );
		var materials = new JsonArray();
		var images = new JsonArray();
		var textures = new JsonArray();
		var imageOf = new Dictionary<string, int>();
		int Image( string projectPath )
		{
			if ( imageOf.TryGetValue( projectPath, out var index ) ) return index;
			images.Add( new JsonObject { ["uri"] = Path.GetFileName( projectPath ) } );
			textures.Add( new JsonObject { ["source"] = images.Count - 1 } );
			return imageOf[projectPath] = textures.Count - 1;
		}
		var materialOfGroup = new Dictionary<int, int>();
		foreach ( var group in groups.Keys )
		{
			var (label, given) = GroupMaterial( mesh, description, group, deps, warnings );
			var material = new JsonObject
			{
				["name"] = label,
				["pbrMetallicRoughness"] = new JsonObject
				{
					["baseColorFactor"] = given == null ? new JsonArray( 0.8, 0.8, 0.8, 1.0 ) : new JsonArray( 1.0, 1.0, 1.0, 1.0 ),
					["metallicFactor"] = given?["metallic"]?.GetValue<float>() ?? 0f, ["roughnessFactor"] = given?["roughness"]?.GetValue<float>() ?? 0.8f,
				},
			};
			if ( given?["texture"] is JsonValue baseTexture ) material["pbrMetallicRoughness"]!["baseColorTexture"] = new JsonObject { ["index"] = Image( baseTexture.GetValue<string>() ) };
			if ( given?["normal"] is JsonValue normalTexture ) material["normalTexture"] = new JsonObject { ["index"] = Image( normalTexture.GetValue<string>() ) };
			if ( given?["orm"] is JsonValue ormTexture )
			{
				material["pbrMetallicRoughness"]!["metallicRoughnessTexture"] = new JsonObject { ["index"] = Image( ormTexture.GetValue<string>() ) };
				material["occlusionTexture"] = new JsonObject { ["index"] = Image( ormTexture.GetValue<string>() ) };
			}
			if ( given?["emissiveTexture"] is JsonValue emissiveTexture )
			{
				material["emissiveTexture"] = new JsonObject { ["index"] = Image( emissiveTexture.GetValue<string>() ) };
				material["emissiveFactor"] = given["emissive"]?.DeepClone() ?? new JsonArray( 1.0, 1.0, 1.0 );
			}
			materials.Add( material );
			materialOfGroup[group] = materials.Count - 1;
		}

		// ---- the .gltf + .bin
		var work = Directory.CreateTempSubdirectory( "agpu-unreal-mesh-" ).FullName;
		try
		{
			var bin = new MemoryStream();
			var views = new JsonArray();
			var accessors = new JsonArray();
			int View( ReadOnlySpan<byte> bytes, int? target )
			{
				while ( bin.Length % 4 != 0 ) bin.WriteByte( 0 );
				var view = new JsonObject { ["buffer"] = 0, ["byteOffset"] = bin.Length, ["byteLength"] = bytes.Length };
				if ( target != null ) view["target"] = target;
				bin.Write( bytes );
				views.Add( view );
				return views.Count - 1;
			}
			int Accessor( int view, int componentType, int elements, string type, JsonArray? min = null, JsonArray? max = null )
			{
				var accessor = new JsonObject { ["bufferView"] = view, ["componentType"] = componentType, ["count"] = elements, ["type"] = type };
				if ( min != null ) { accessor["min"] = min; accessor["max"] = max; }
				accessors.Add( accessor );
				return accessors.Count - 1;
			}
			var positionAccessor = Accessor( View( System.Runtime.InteropServices.MemoryMarshal.AsBytes( positions.AsSpan() ), 34962 ), 5126, count, "VEC3", new JsonArray( lo.X, lo.Y, lo.Z ), new JsonArray( hi.X, hi.Y, hi.Z ) );
			var normalAccessor = Accessor( View( System.Runtime.InteropServices.MemoryMarshal.AsBytes( normals.AsSpan() ), 34962 ), 5126, count, "VEC3" );
			var uvAccessor = Accessor( View( System.Runtime.InteropServices.MemoryMarshal.AsBytes( uvs.AsSpan() ), 34962 ), 5126, count, "VEC2" );
			var primitives = new JsonArray();
			foreach ( var (group, indices) in groups )
			{
				var indexAccessor = Accessor( View( System.Runtime.InteropServices.MemoryMarshal.AsBytes( indices.ToArray().AsSpan() ), 34963 ), 5125, indices.Count, "SCALAR" );
				primitives.Add( new JsonObject
				{
					["attributes"] = new JsonObject { ["POSITION"] = positionAccessor, ["NORMAL"] = normalAccessor, ["TEXCOORD_0"] = uvAccessor },
					["indices"] = indexAccessor, ["material"] = materialOfGroup[group],
				} );
			}
			var document = new JsonObject
			{
				["asset"] = new JsonObject { ["version"] = "2.0", ["generator"] = "agpu-unreal (MeshDescription of an uncooked UE 5 static mesh)" },
				["scene"] = 0,
				["scenes"] = new JsonArray( new JsonObject { ["nodes"] = new JsonArray( 0 ) } ),
				["nodes"] = new JsonArray( new JsonObject { ["name"] = name, ["mesh"] = 0 } ),
				["meshes"] = new JsonArray( new JsonObject { ["name"] = name, ["primitives"] = primitives } ),
				["materials"] = materials,
				["buffers"] = new JsonArray( new JsonObject { ["uri"] = name + ".bin", ["byteLength"] = bin.Length } ),
				["bufferViews"] = views,
				["accessors"] = accessors,
			};
			if ( images.Count > 0 ) { document["images"] = images; document["textures"] = textures; }
			await File.WriteAllBytesAsync( Path.Combine( work, name + ".bin" ), bin.ToArray() );
			var gltf = Path.Combine( work, name + ".gltf" );
			await File.WriteAllTextAsync( gltf, document.ToJsonString() );
			var result = await CallCommon( "import", new JsonObject
			{
				["importer"] = "model", ["file"] = gltf, ["format"] = "gltf", ["into"] = into, ["target"] = Unreal.Text( p, "target" ),
				["options"] = new JsonObject(), ["item"] = p?["item"]?.DeepClone(), ["source"] = p?["source"]?.DeepClone(),
				["siblings"] = new JsonArray(), ["deps"] = p?["deps"]?.DeepClone() ?? new JsonArray(),
			}, job );
			foreach ( var warning in result?["warnings"] as JsonArray ?? [] ) warnings.Add( warning?.DeepClone() );
			var answer = new JsonObject { ["assets"] = result?["assets"]?.DeepClone() ?? new JsonArray(), ["warnings"] = warnings };
			var details = result?["details"]?.DeepClone() as JsonObject ?? new JsonObject();
			details["meshDescription"] = $"{description.Positions.Length / 3} vertices, {count} vertex instances, {description.Triangles} triangles, {groups.Count} material groups";
			answer["details"] = details;
			foreach ( var asset in answer["assets"] as JsonArray ?? [] ) job.Wrote( Path.Combine( into, Unreal.Text( asset, "path" ) ) );
			return answer;
		}
		finally { try { Directory.Delete( work, true ); } catch { /* a temp folder */ } }
	}

	// ---- Blueprints: a character with its attachments ------------------------------------------------------------

	/// <summary>An Unreal transform (cm, rotator, scale) as an engine-space matrix (row vectors: scale, rotate, move).</summary>
	static Matrix4x4 Local( CUE4Parse.UE4.Objects.Core.Math.FVector location, CUE4Parse.UE4.Objects.Core.Math.FRotator rotation, CUE4Parse.UE4.Objects.Core.Math.FVector scale )
	{
		var q = Rotator( (float)rotation.Roll, (float)rotation.Pitch, (float)rotation.Yaw );
		return Matrix4x4.CreateScale( (float)scale.X, (float)scale.Z, (float)scale.Y )
			* Matrix4x4.CreateFromQuaternion( Quaternion.Normalize( new Quaternion( -q.X, -q.Z, -q.Y, q.W ) ) )
			* Matrix4x4.CreateTranslation( Point( location ) );
	}

	static CUE4Parse.UE4.Objects.Core.Math.FVector One => new( 1, 1, 1 );

	/// <summary>Sockets of a skeletal mesh and of its Skeleton asset (the mesh's win): name -> (bone, local matrix).</summary>
	static Dictionary<string, (string bone, Matrix4x4 local)> Sockets( Package mesh, IEnumerable<string> skeletonFiles )
	{
		var sockets = new Dictionary<string, (string, Matrix4x4)>( StringComparer.OrdinalIgnoreCase );
		void From( Package package )
		{
			foreach ( var socket in ((IPackage)package).GetExports().Where( e => e.ExportType == "SkeletalMeshSocket" ) )
			{
				var name = socket.GetOrDefault<FName>( "SocketName" ).Text;
				if ( string.IsNullOrEmpty( name ) || name == "None" ) continue;
				sockets[name] = (socket.GetOrDefault<FName>( "BoneName" ).Text,
					Local( socket.GetOrDefault( "RelativeLocation", new CUE4Parse.UE4.Objects.Core.Math.FVector( 0, 0, 0 ) ),
						socket.GetOrDefault( "RelativeRotation", new CUE4Parse.UE4.Objects.Core.Math.FRotator( 0, 0, 0 ) ),
						socket.GetOrDefault( "RelativeScale", One ) ));
			}
		}
		foreach ( var file in skeletonFiles ) try { From( Load( file, null ).package ); } catch { /* not a package */ }
		From( mesh );
		return sockets;
	}

	/// <summary>
	/// A character Blueprint: its SkeletalMeshComponent's mesh, with every StaticMeshComponent of its construction
	/// script that hangs on that component (on a socket or a bone) as a rigid attachment, in one skinned .glb named
	/// after the Blueprint. What the Unity route gets from a prefab. Logic, physics and other components are left out.
	/// </summary>
	async Task<object?> Blueprint( JsonNode? p, Job job, Package package, string into, string name, JsonArray warnings )
	{
		var exports = ((IPackage)package).GetExports().ToList();
		UObject? Export( FPackageIndex? index ) { var n = NameOf( package, index ); return n.Length == 0 ? null : exports.FirstOrDefault( e => e.Name == n ); }
		var meshComponent = exports.FirstOrDefault( e => e.ExportType == "SkeletalMeshComponent" && NameOf( package, e.GetOrDefault<FPackageIndex?>( "SkeletalMesh", null ) ).Length > 0 )
			?? throw new BusException( "plugin-error", $"{name}: no skeletal mesh component with a mesh: only character Blueprints are converted (other Blueprints are logic or a set of static meshes)" );
		var meshName = NameOf( package, meshComponent.GetOrDefault<FPackageIndex?>( "SkeletalMesh", null ) );
		var deps = Deps( p );
		var meshDep = deps.FirstOrDefault( d => d.Type == "model" && string.Equals( d.Name, meshName, StringComparison.OrdinalIgnoreCase ) && d.Raw != null )
			?? throw new BusException( "plugin-error", $"{name}: its mesh {meshName} did not come along (it must be in the same source)" );
		var (meshPackage, _) = Load( meshDep.Raw!, null );
		if ( Main( meshPackage, meshName ) is not USkeletalMesh mesh ) throw new BusException( "plugin-error", $"{name}: {meshName} is not a skeletal mesh" );
		var sidecars = new JsonArray( meshDep.RawAll.Where( r => Unreal.Text( r, "role", "main" ) == "sidecar" ).Select( r => r!.DeepClone() ).ToArray() );
		var sockets = Sockets( meshPackage, sidecars.Select( r => Unreal.Text( r, "path" ) ).Where( f => f.EndsWith( ".uasset", StringComparison.OrdinalIgnoreCase ) ) );

		var attachments = new List<Attachment>();
		foreach ( var node in exports.Where( e => e.ExportType == "SCS_Node" ) )
		{
			var template = Export( node.GetOrDefault<FPackageIndex?>( "ComponentTemplate", null ) );
			if ( template == null || template.ExportType != "StaticMeshComponent" ) continue;
			var parent = node.GetOrDefault<FName>( "ParentComponentOrVariableName" ).Text;
			if ( parent != meshComponent.Name && parent != "Mesh" ) { warnings.Add( $"{template.Name}: hangs on {parent}, not on the character mesh: left out" ); continue; }
			var staticName = NameOf( package, template.GetOrDefault<FPackageIndex?>( "StaticMesh", null ) );
			var staticDep = deps.FirstOrDefault( d => d.Type == "model" && string.Equals( d.Name, staticName, StringComparison.OrdinalIgnoreCase ) && d.Raw != null );
			if ( staticDep == null ) { warnings.Add( $"{template.Name}: its mesh {staticName} did not come along: left out" ); continue; }
			var at = node.GetOrDefault<FName>( "AttachToName" ).Text;
			var component = Local( template.GetOrDefault( "RelativeLocation", new CUE4Parse.UE4.Objects.Core.Math.FVector( 0, 0, 0 ) ),
				template.GetOrDefault( "RelativeRotation", new CUE4Parse.UE4.Objects.Core.Math.FRotator( 0, 0, 0 ) ),
				template.GetOrDefault( "RelativeScale3D", One ) );
			if ( sockets.TryGetValue( at, out var socket ) ) attachments.Add( new Attachment( staticName, staticDep.Raw!, socket.bone, component * socket.local ) );
			else if ( at.Length > 0 && at != "None" ) attachments.Add( new Attachment( staticName, staticDep.Raw!, at, component ) );        // straight on a bone
			else warnings.Add( $"{template.Name}: attached to the mesh's origin, not to a socket or bone: left out" );
		}
		var meshParams = (p as JsonObject)?.DeepClone() as JsonObject ?? new JsonObject();
		meshParams["siblings"] = sidecars;
		return await SkeletalMesh( meshParams, job, meshPackage, mesh, into, name, warnings, attachments );
	}

	// ---- animations --------------------------------------------------------------------------------------------------

	/// <summary>
	/// An uncooked UE 5 animation sequence: its keys live in the AnimationSequencerDataModel's movie scene, a
	/// control rig section with one transform control per bone (`<bone>_CONTROL`: translation, rotation as Euler
	/// degrees, scale; nine float channels with keys at the tick resolution). FK control rig in Direct mode: the
	/// values are the bone's local transform. The rotation is Unreal's rotator order (roll X, then pitch Y, then
	/// yaw Z; roll and pitch turn the other way round than the right-hand rule), established from the data (the best
	/// of all 48 axis orders and signs against the Mannequin's reference pose) and matching FRotator's public
	/// behaviour. The skeleton comes along as a sidecar (fetch); the result is `<name>.clips.glb` for the `clips` option
	/// of a character's import.
	/// </summary>
	async Task<object?> Animation( JsonNode? p, Job job, string file, Package package, UAnimSequence sequence, string into, string name, JsonArray warnings )
	{
		var section = ((IPackage)package).GetExports().FirstOrDefault( e => e.ExportType == "MovieSceneControlRigParameterSection" )
			?? throw new BusException( "plugin-error", $"{name}: no control rig section in the sequence's data model (a sequence saved before UE 5.2 keeps raw tracks: not read yet)" );
		var skeletonFile = (p?["siblings"] as JsonArray ?? []).Select( s => Unreal.Text( s, "path" ) ).FirstOrDefault( s => s.EndsWith( ".uasset", StringComparison.OrdinalIgnoreCase ) && File.Exists( s ) )
			?? throw new BusException( "plugin-error", $"{name}: the sequence's skeleton did not come along (it must be in the same source)" );
		var (skeletonPackage, _) = Load( skeletonFile, null );
		var skeleton = ((IPackage)skeletonPackage).GetExports().OfType<USkeleton>().FirstOrDefault()?.ReferenceSkeleton
			?? throw new BusException( "plugin-error", $"{name}: {Path.GetFileName( skeletonFile )} is not a skeleton" );
		var bones = skeleton.FinalRefBoneInfo;
		var byName = new Dictionary<string, int>( StringComparer.OrdinalIgnoreCase );
		for ( var i = 0; i < bones.Length; i++ ) byName[bones[i].Name.Text] = i;

		// ---- the skeleton as rig dump nodes (no mesh)
		var rotations = new Quaternion[bones.Length];
		var positions = new Vector3[bones.Length];
		var nodes = new JsonArray { Node( "", -1, false, Vector3.Zero, Quaternion.Identity, Vector3.Zero, Quaternion.Identity ) };
		for ( var i = 0; i < bones.Length; i++ )
		{
			var pose = skeleton.FinalRefBonePose[i];
			var localPosition = Point( pose.Translation );
			var localRotation = Turn( pose.Rotation );
			var parent = bones[i].ParentIndex;
			rotations[i] = parent >= 0 ? Quaternion.Normalize( rotations[parent] * localRotation ) : localRotation;
			positions[i] = parent >= 0 ? positions[parent] + Vector3.Transform( localPosition, rotations[parent] ) : localPosition;
			nodes.Add( Node( bones[i].Name.Text, parent + 1, true, localPosition, localRotation, positions[i], rotations[i] ) );
		}

		// ---- the keys
		var rate = 30.0;
		var frames = sequence.GetOrDefault<FStructFallback?>( "SamplingFrameRate", null );
		if ( frames != null && frames.GetOrDefault( "Numerator", 0 ) is var numerator and > 0 ) rate = numerator / (double)Math.Max( 1, frames.GetOrDefault( "Denominator", 1 ) );
		var array = section.Properties.FirstOrDefault( t => t.Name.Text == "TransformParameterNamesAndCurves" )?.Tag?.GenericValue as UScriptArray
			?? throw new BusException( "plugin-error", $"{name}: the control rig section has no transform controls" );
		var keys = new BinaryWriter( new MemoryStream() );
		long floats = 0;
		var takeNodes = new JsonArray();
		var unknown = new List<string>();
		var duration = 0.0;
		var modes = SkeletonOf( p )?.mode ?? new Dictionary<string, int>();
		var skeletonModeBones = 0;
		foreach ( var element in array.Properties )
		{
			if ( (element.GenericValue as FScriptStruct)?.StructType is not FStructFallback control ) continue;
			var parameter = control.Properties.FirstOrDefault( t => t.Name.Text == "ParameterName" )?.Tag?.GenericValue?.ToString() ?? "";
			var boneName = parameter.EndsWith( "_CONTROL" ) ? parameter[..^8] : parameter;
			if ( !byName.TryGetValue( boneName, out var bone ) ) { unknown.Add( parameter ); continue; }
			FMovieSceneChannel<float>? Channel( string what, int index ) =>
				(control.Properties.FirstOrDefault( t => t.Name.Text == what && t.ArrayIndex == index )?.Tag?.GenericValue as FScriptStruct)?.StructType is FMovieSceneChannel<float> c ? c : null;
			var channels = new[] { Channel( "Translation", 0 ), Channel( "Translation", 1 ), Channel( "Translation", 2 ), Channel( "Rotation", 0 ), Channel( "Rotation", 1 ), Channel( "Rotation", 2 ), Channel( "Scale", 0 ), Channel( "Scale", 1 ), Channel( "Scale", 2 ) };
			// the frames any channel of this control has a key on (the data model keys every frame: no interpolation needed in practice)
			var times = channels.Where( c => c.HasValue ).SelectMany( c => c!.Value.Times.Select( t => t.Value ) ).Distinct().OrderBy( t => t ).ToList();
			var tick = channels.FirstOrDefault( c => c.HasValue && c.Value.TickResolution.Numerator > 0 )?.TickResolution;
			var ticksPerSecond = tick is { } r ? r.Numerator / (double)Math.Max( 1, r.Denominator ) : rate;
			float Sample( FMovieSceneChannel<float>? channel, int time, float fallback )
			{
				if ( channel is not { } c ) return fallback;
				if ( c.Times.Length == 0 ) return c.bHasDefaultValue ? c.DefaultValue : fallback;
				var at = Array.FindIndex( c.Times, t => t.Value >= time );
				if ( at < 0 ) return c.Values[^1].Value;
				if ( at == 0 || c.Times[at].Value == time ) return c.Values[at].Value;
				var a = c.Times[at - 1].Value; var b = c.Times[at].Value;
				return c.Values[at - 1].Value + (c.Values[at].Value - c.Values[at - 1].Value) * (time - a) / (float)(b - a);
			}
			if ( times.Count == 0 ) times.Add( 0 );
			var entry = new JsonObject { ["node"] = bone + 1 };
			// translation retargeting "Skeleton": the mesh keeps its own bone length, as Unreal does
			var keepMeshTranslation = modes.GetValueOrDefault( boneName ) == 1;
			if ( keepMeshTranslation ) { entry["t"] = new JsonArray( (JsonNode)floats, (JsonNode)0, (JsonNode)0 ); skeletonModeBones++; }
			var write = keepMeshTranslation ? new (string key, int width)[] { ("r", 5), ("s", 4) } : new (string key, int width)[] { ("t", 4), ("r", 5), ("s", 4) };
			foreach ( var (key, width) in write )
			{
				entry[key] = new JsonArray( (JsonNode)floats, (JsonNode)times.Count, (JsonNode)(times.Count == 1 ? 1 : 0) );
				foreach ( var time in times )
				{
					var seconds = time / ticksPerSecond;
					duration = Math.Max( duration, seconds );
					keys.Write( (float)seconds );
					if ( key == "t" )
					{
						var v = Point( new CUE4Parse.UE4.Objects.Core.Math.FVector( Sample( channels[0], time, 0 ), Sample( channels[1], time, 0 ), Sample( channels[2], time, 0 ) ) );
						keys.Write( v.X ); keys.Write( v.Y ); keys.Write( v.Z );
					}
					else if ( key == "r" )
					{
						var q = Rotator( Sample( channels[3], time, 0 ), Sample( channels[4], time, 0 ), Sample( channels[5], time, 0 ) );
						var turned = Quaternion.Normalize( new Quaternion( -q.X, -q.Z, -q.Y, q.W ) );
						keys.Write( turned.X ); keys.Write( turned.Y ); keys.Write( turned.Z ); keys.Write( turned.W );
					}
					else
					{
						keys.Write( Sample( channels[6], time, 1 ) ); keys.Write( Sample( channels[8], time, 1 ) ); keys.Write( Sample( channels[7], time, 1 ) );
					}
					floats += width;
				}
			}
			takeNodes.Add( entry );
		}
		if ( takeNodes.Count == 0 ) throw new BusException( "plugin-error", $"{name}: no control of the section names a bone of the skeleton" );
		if ( skeletonModeBones > 0 ) warnings.Add( $"{skeletonModeBones} bones take their translation from the character (the skeleton's retargeting mode Skeleton), as in Unreal" );
		if ( unknown.Count > 0 ) warnings.Add( $"{unknown.Count} controls name no bone of the skeleton (curves or virtual bones): {string.Join( ", ", unknown.Take( 4 ) )}" );

		var dump = Directory.CreateTempSubdirectory( "agpu-unreal-anim-" ).FullName;
		try
		{
			keys.Flush();
			await File.WriteAllBytesAsync( Path.Combine( dump, "anim.bin" ), ((MemoryStream)keys.BaseStream).ToArray() );
			await File.WriteAllBytesAsync( Path.Combine( dump, "vertices.bin" ), [] );
			await File.WriteAllBytesAsync( Path.Combine( dump, "skin.bin" ), [] );
			var meta = new JsonObject
			{
				["sourceUnitMeters"] = 1, ["skins"] = 0, ["animations"] = 1, ["blendShapes"] = 0, ["materials"] = new JsonArray(), ["textures"] = new JsonArray(),
				["parts"] = new JsonArray(), ["skippedNodes"] = 0, ["nodes"] = nodes,
				["takes"] = new JsonArray( new JsonObject { ["name"] = name, ["begin"] = 0.0, ["duration"] = duration, ["nodes"] = takeNodes } ),
			};
			await File.WriteAllTextAsync( Path.Combine( dump, "meta.json" ), meta.ToJsonString() );
			var result = await CallCommon( "rig", new JsonObject { ["dir"] = dump, ["into"] = into, ["name"] = name, ["options"] = (p?["options"] as JsonObject)?.DeepClone() ?? new JsonObject() }, job );
			foreach ( var warning in result?["warnings"] as JsonArray ?? [] ) warnings.Add( warning?.DeepClone() );
			var answer = new JsonObject { ["assets"] = result?["assets"]?.DeepClone() ?? new JsonArray(), ["warnings"] = warnings };
			var details = result?["details"]?.DeepClone() as JsonObject ?? new JsonObject();
			details["keys"] = $"{takeNodes.Count} bones, {duration:F3} s at {rate:F2} frames per second";
			answer["details"] = details;
			foreach ( var asset in answer["assets"] as JsonArray ?? [] ) job.Wrote( Path.Combine( into, Unreal.Text( asset, "path" ) ) );
			return answer;
		}
		finally { try { Directory.Delete( dump, true ); } catch { /* a temp folder */ } }
	}

	/// <summary>Unreal's rotator (roll about X, then pitch about Y, then yaw about Z; degrees) in Unreal's own axes.</summary>
	static Quaternion Rotator( float roll, float pitch, float yaw ) =>
		Quaternion.Normalize( Quaternion.Concatenate( Quaternion.Concatenate(
			Quaternion.CreateFromAxisAngle( Vector3.UnitX, -roll * MathF.PI / 180 ),
			Quaternion.CreateFromAxisAngle( Vector3.UnitY, -pitch * MathF.PI / 180 ) ),
			Quaternion.CreateFromAxisAngle( Vector3.UnitZ, yaw * MathF.PI / 180 ) ) );

	/// <summary>
	/// The Skeleton asset that came along as a sidecar: each bone's reference rotation (engine axes) and its translation
	/// retargeting mode (BoneTree: 0 Animation, 1 Skeleton, 2 AnimationScaled, 3 AnimationRelative, 4 OrientAndScale).
	/// Unreal plays an animation's LOCAL rotations unchanged on every mesh of its skeleton; giving both the mesh and the
	/// clip the skeleton's reference pose as their neutral ("zero") pose makes the common retargeter copy them as they are.
	/// </summary>
	static (Dictionary<string, Quaternion> zero, Dictionary<string, int> mode)? SkeletonOf( JsonNode? p )
	{
		var file = (p?["siblings"] as JsonArray ?? []).Where( s => Unreal.Text( s, "format" ) == "unreal.skeleton" || Unreal.Text( s, "path" ).EndsWith( ".uasset", StringComparison.OrdinalIgnoreCase ) )
			.Select( s => Unreal.Text( s, "path" ) ).FirstOrDefault( File.Exists );
		if ( file == null ) return null;
		try
		{
			var (package, _) = Load( file, null );
			if ( ((IPackage)package).GetExports().OfType<USkeleton>().FirstOrDefault() is not { } skeleton ) return null;
			var reference = skeleton.ReferenceSkeleton;
			var zero = new Dictionary<string, Quaternion>( StringComparer.OrdinalIgnoreCase );
			var mode = new Dictionary<string, int>( StringComparer.OrdinalIgnoreCase );
			for ( var i = 0; i < reference.FinalRefBoneInfo.Length; i++ )
			{
				var name = reference.FinalRefBoneInfo[i].Name.Text;
				zero[name] = Turn( reference.FinalRefBonePose[i].Rotation );
				if ( skeleton.BoneTree != null && i < skeleton.BoneTree.Length ) mode[name] = (int)skeleton.BoneTree[i];
			}
			return (zero, mode);
		}
		catch { return null; }
	}

	static JsonObject Node( string name, int parent, bool bone, Vector3 t, Quaternion r, Vector3 worldPosition, Quaternion worldRotation, Quaternion? zero = null )
	{
		var m = Matrix4x4.CreateFromQuaternion( worldRotation );      // row vectors: row i is the image of axis i
		return new JsonObject
		{
			["name"] = name, ["parent"] = parent, ["bone"] = bone, ["mesh"] = false,
			["t"] = new JsonArray( t.X, t.Y, t.Z ), ["r"] = new JsonArray( r.X, r.Y, r.Z, r.W ), ["s"] = new JsonArray( 1, 1, 1 ),
			["zero"] = zero is { } z ? new JsonArray( z.X, z.Y, z.Z, z.W ) : new JsonArray( r.X, r.Y, r.Z, r.W ),   // the Skeleton asset's reference pose, else this file's
			["world"] = new JsonArray( m.M11, m.M12, m.M13, 0, m.M21, m.M22, m.M23, 0, m.M31, m.M32, m.M33, 0, worldPosition.X, worldPosition.Y, worldPosition.Z, 1 ),
		};
	}

	/// <summary>A call to the common importers, waited for as the registry waits (poll while pending, cancel forwarded).</summary>
	async Task<JsonNode?> CallCommon( string method, JsonObject parameters, Job job )
	{
		var result = await plugin.CallEditor( "agpu-importers-common/import-common", method, parameters );
		while ( result is JsonObject pending && pending["pending"]?.GetValue<bool>() == true )
		{
			var id = Unreal.Text( pending, "job" );
			if ( job.Token.IsCancellationRequested ) { await plugin.CallEditor( "agpu-importers-common/import-common", "cancel", new { job = id } ); job.Token.ThrowIfCancellationRequested(); }
			await Task.Delay( 150 );
			var state = await plugin.CallEditor( "agpu-importers-common/import-common", "poll", new { job = id } );
			if ( state?["done"]?.GetValue<bool>() == true ) return state["result"];
			result = pending;
		}
		return result;
	}
}

/// <summary>
/// The source art of an uncooked texture: the editor bulk payload (Payloads.cs), which is the imported file as the
/// editor keeps it: a PNG when the texture's Source says so (PNG-compressed), else raw pixels (BGRA8, G8, RGBA16,
/// G16), written here as a PNG.
/// </summary>
public static class TextureSource
{
	public static byte[]? Unpack( byte[] data, UTexture2D texture, string? oodle, JsonArray warnings )
	{
		var payloads = Payloads.Trailer( data, out var start );
		if ( payloads.Count == 0 ) return null;
		var entry = payloads.OrderByDescending( e => e.RawSize ).First();       // a texture has one source payload
		var raw = Payloads.Unpack( data.AsSpan( (int)(start + entry.Offset), (int)entry.Size ), oodle );
		if ( raw.Length >= 8 && raw[0] == 0x89 && raw[1] == 'P' && raw[2] == 'N' && raw[3] == 'G' ) return raw;
		if ( raw.Length >= 3 && raw[0] == 0xFF && raw[1] == 0xD8 && raw[2] == 0xFF ) return raw;      // a JPEG source, kept as it is
		var source = texture.GetOrDefault<FStructFallback?>( "Source", null );
		int width = source?.GetOrDefault( "SizeX", 0 ) ?? 0, height = source?.GetOrDefault( "SizeY", 0 ) ?? 0;
		var slices = source?.GetOrDefault( "NumSlices", 1 ) ?? 1;
		var format = source?.GetOrDefault<FName>( "Format" ).Text ?? "";
		if ( format.Contains( "::" ) ) format = format[(format.LastIndexOf( ':' ) + 1)..];
		if ( width <= 0 || height <= 0 ) throw new InvalidDataException( "the texture's source has no size" );
		if ( slices > 1 ) warnings.Add( $"{slices} slices (a cube or array texture): the first is kept" );
		var (channels, bytes) = format switch
		{
			"TSF_BGRA8" or "TSF_BGRE8" => (4, 1),
			"TSF_G8" => (1, 1),
			"TSF_RGBA16" => (4, 2),
			"TSF_G16" => (1, 2),
			_ => throw new InvalidDataException( $"source pixel format {format} is not converted yet" ),
		};
		var row = width * channels * bytes;
		if ( raw.Length < (long)row * height ) throw new InvalidDataException( $"source art of {raw.Length} bytes is smaller than {width} x {height} {format}" );
		return Png.Encode( raw, width, height, format );
	}
}

/// <summary>A plain PNG writer (8-bit RGBA or grey; 16-bit sources are reduced to 8 bits).</summary>
public static class Png
{
	public static byte[] Encode( byte[] raw, int width, int height, string format )
	{
		var grey = format is "TSF_G8" or "TSF_G16";
		var wide = format is "TSF_RGBA16" or "TSF_G16";
		var channels = grey ? 1 : 4;
		var scan = new byte[(width * channels + 1) * height];
		for ( var y = 0; y < height; y++ )
		{
			var o = y * (width * channels + 1);
			scan[o++] = 0;
			for ( var x = 0; x < width; x++ )
			{
				var i = (y * width + x) * channels * (wide ? 2 : 1);
				byte At( int c ) => wide ? raw[i + c * 2 + 1] : raw[i + c];      // the high byte of a 16-bit value
				if ( grey ) scan[o++] = At( 0 );
				else if ( format == "TSF_RGBA16" ) { scan[o++] = At( 0 ); scan[o++] = At( 1 ); scan[o++] = At( 2 ); scan[o++] = At( 3 ); }
				else { scan[o++] = At( 2 ); scan[o++] = At( 1 ); scan[o++] = At( 0 ); scan[o++] = At( 3 ); }   // BGRA -> RGBA
			}
		}
		using var output = new MemoryStream();
		output.Write( [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A] );
		var header = new byte[13];
		System.Buffers.Binary.BinaryPrimitives.WriteInt32BigEndian( header, width );
		System.Buffers.Binary.BinaryPrimitives.WriteInt32BigEndian( header.AsSpan( 4 ), height );
		header[8] = 8; header[9] = (byte)(grey ? 0 : 6);
		Chunk( output, "IHDR", header );
		using ( var packed = new MemoryStream() )
		{
			using ( var z = new System.IO.Compression.ZLibStream( packed, System.IO.Compression.CompressionLevel.Fastest, true ) ) z.Write( scan );
			Chunk( output, "IDAT", packed.ToArray() );
		}
		Chunk( output, "IEND", [] );
		return output.ToArray();
	}

	/// <summary>
	/// A PNG whose image data is barely compressed (some tools write level 0: Synty's 4096 x 4096 sources are 67 MB),
	/// with its filtered scanlines deflated again: the same pixels, every other chunk kept. Null when it is fine.
	/// </summary>
	public static byte[]? Recompress( byte[] png )
	{
		var chunks = new List<(string type, int start, int length)>();
		for ( var at = 8; at + 12 <= png.Length; )
		{
			var length = System.Buffers.Binary.BinaryPrimitives.ReadInt32BigEndian( png.AsSpan( at ) );
			if ( length < 0 || at + 12L + length > png.Length ) return null;
			chunks.Add( (Encoding.ASCII.GetString( png, at + 4, 4 ), at, length) );
			at += 12 + length;
		}
		var idat = chunks.Where( c => c.type == "IDAT" ).ToList();
		var header = chunks.FirstOrDefault( c => c.type == "IHDR" );
		if ( idat.Count == 0 || header.length != 13 ) return null;
		long width = System.Buffers.Binary.BinaryPrimitives.ReadUInt32BigEndian( png.AsSpan( header.start + 8 ) );
		long height = System.Buffers.Binary.BinaryPrimitives.ReadUInt32BigEndian( png.AsSpan( header.start + 12 ) );
		var packed = idat.Sum( c => (long)c.length );
		if ( packed < width * height / 2 ) return null;                    // already compressed (under half a byte per pixel)
		using var inflated = new MemoryStream();
		using ( var joined = new MemoryStream() )
		{
			foreach ( var c in idat ) joined.Write( png, c.start + 8, c.length );
			joined.Position = 0;
			using var z = new System.IO.Compression.ZLibStream( joined, System.IO.Compression.CompressionMode.Decompress );
			z.CopyTo( inflated );
		}
		using var deflated = new MemoryStream();
		using ( var z = new System.IO.Compression.ZLibStream( deflated, System.IO.Compression.CompressionLevel.Optimal, true ) ) inflated.WriteTo( z );
		if ( deflated.Length >= packed ) return null;
		using var output = new MemoryStream();
		output.Write( png, 0, 8 );
		var written = false;
		foreach ( var c in chunks )
		{
			if ( c.type == "IDAT" ) { if ( !written ) { Chunk( output, "IDAT", deflated.ToArray() ); written = true; } continue; }
			output.Write( png, c.start, c.length + 12 );
		}
		return output.ToArray();
	}

	static void Chunk( Stream output, string type, byte[] data )
	{
		Span<byte> word = stackalloc byte[4];
		System.Buffers.Binary.BinaryPrimitives.WriteInt32BigEndian( word, data.Length );
		output.Write( word );
		var typed = new byte[4 + data.Length];
		Encoding.ASCII.GetBytes( type ).CopyTo( typed, 0 );
		data.CopyTo( typed, 4 );
		output.Write( typed );
		System.Buffers.Binary.BinaryPrimitives.WriteUInt32BigEndian( word, System.IO.Hashing.Crc32.HashToUInt32( typed ) );
		output.Write( word );
	}
}
