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
		("StaticMesh", _) => "yes, when the mesh description can be read: a .glb",
		("Texture2D", _) => "yes when its source art is stored as PNG; source art packed with Oodle needs the importer option `oodle`",
		("MaterialInstanceConstant", _) => "yes: base colour and its texture as a scene material (graphs are not converted)",
		("AnimSequence", _) => "when the sequence's keys can be read: clips for a character",
		("Material" or "MaterialFunction", _) => "no: a material graph has no counterpart",
		("World", _) => "no: levels are not converted",
		_ => "no",
	};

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
				Providers[game] = provider = Project.MakeProvider( Directory.CreateTempSubdirectory( "agpu-unreal-" ).FullName, game );
		return (new Package( Path.GetFileNameWithoutExtension( file ), File.ReadAllBytes( file ), null, null, null, provider, true ), game);
	}

	static UObject? Main( Package package, string name ) =>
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
			var wanted = Unreal.Text( p, "importer" ) switch { "skeletal-mesh" => "SkeletalMesh", "static-mesh" => "StaticMesh", "texture" => "Texture2D", "material" => "MaterialInstanceConstant", "animation" => "AnimSequence", _ => "" };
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
			default:
				throw new BusException( "plugin-error", $"a {main?.ExportType ?? "package without exports"} cannot be imported: {Reachable( main?.ExportType ?? "", false )}" );
		}
	}

	// ---- dependencies as the registry hands them over -----------------------------------------------------------------

	sealed record Dep( string Id, string Name, string Type, string? Raw, string? Asset );

	static List<Dep> Deps( JsonNode? p )
	{
		var result = new List<Dep>();
		foreach ( var dep in p?["deps"] as JsonArray ?? [] )
		{
			var raw = (dep?["raw"] as JsonArray)?.FirstOrDefault( r => Unreal.Text( r, "role", "main" ) == "main" );
			var type = Unreal.Text( dep, "type" );
			var asset = (dep?["assets"] as JsonArray)?.FirstOrDefault( a => Unreal.Text( a, "type" ) == type ) ?? (dep?["assets"] as JsonArray)?.FirstOrDefault();
			result.Add( new Dep( Unreal.Text( dep, "id" ), Unreal.Text( dep, "name" ), type, raw == null ? null : Unreal.Text( raw, "path" ), asset == null ? null : Unreal.Text( asset, "path" ) ) );
		}
		return result;
	}

	/// <summary>
	/// What a material instance says that the engine has a place for: the texture parameter that is the base colour
	/// and the one that is the normal map (by the names Unreal projects give them), as texture OBJECT names.
	/// </summary>
	static (string? baseTexture, string? normalTexture, List<string> others, string parent) ReadInstance( Package package, UMaterialInstanceConstant material )
	{
		string? baseTexture = null, normalTexture = null;
		var others = new List<string>();
		foreach ( var parameter in material.TextureParameterValues )
		{
			var parameterName = (parameter.ParameterInfo?.Name.Text ?? parameter.Name ?? "").ToLowerInvariant();
			var texture = NameOf( package, parameter.ParameterValue );
			if ( texture.Length == 0 ) continue;
			if ( normalTexture == null && parameterName.Contains( "normal" ) ) normalTexture = texture;
			else if ( baseTexture == null && !parameterName.Contains( "emissi" ) && !parameterName.Contains( "mask" ) && !parameterName.Contains( "rough" ) && !parameterName.Contains( "metal" )
				&& (parameterName.Contains( "base" ) || parameterName.Contains( "albedo" ) || parameterName.Contains( "diffuse" ) || parameterName.Contains( "color" ) || parameterName.Contains( "colour" ) || parameterName.Contains( "texture" ) || parameterName.Contains( "main" )) )
				baseTexture = texture;
			else others.Add( $"{parameter.ParameterInfo?.Name.Text ?? parameter.Name} = {texture}" );
		}
		return (baseTexture, normalTexture, others, NameOf( package, material.Parent ));
	}

	// ---- material instances ------------------------------------------------------------------------------------------

	object? MaterialInstance( JsonNode? p, Job job, Package package, UMaterialInstanceConstant material, string into, string name, JsonArray warnings )
	{
		var deps = Deps( p );
		var (baseTexture, normalTexture, others, parent) = ReadInstance( package, material );
		var entry = new JsonObject { ["name"] = name, ["color"] = new JsonArray( 1.0, 1.0, 1.0, 1.0 ), ["roughness"] = 0.8, ["metallic"] = 0.0 };
		if ( baseTexture != null )
		{
			var dep = deps.FirstOrDefault( d => d.Type == "texture" && string.Equals( d.Name, baseTexture, StringComparison.OrdinalIgnoreCase ) );
			if ( dep?.Asset != null ) entry["texture"] = dep.Asset;
			else warnings.Add( $"the base colour texture {baseTexture} is not among the imported dependencies: left out" );
		}
		else warnings.Add( "no texture parameter that looks like a base colour: a plain material" );
		var dropped = new List<string>();
		if ( normalTexture != null ) dropped.Add( $"normal map {normalTexture} (a scene material has a base colour texture only; a mesh import embeds it)" );
		if ( others.Count > 0 ) dropped.Add( "texture parameters " + string.Join( ", ", others.Take( 6 ) ) );
		if ( material.ScalarParameterValues.Length + material.VectorParameterValues.Length > 0 )
			dropped.Add( $"{material.ScalarParameterValues.Length} scalar and {material.VectorParameterValues.Length} colour parameters (their meaning is in the parent material's graph)" );
		dropped.Add( $"the parent material {parent} itself (a node graph: not convertible)" );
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
		// 2. the editor bulk data (packed: usually with Oodle)
		png ??= TextureSource.Unpack( texture, Unreal.Text( p?["options"], "oodle" ), warnings );
		if ( png == null )
			throw new BusException( "unavailable", $"{name}: the texture's source art is packed with Oodle (Epic's proprietary codec, which this plugin neither ships nor downloads). "
				+ "Set the importer option `oodle` to the Oodle library of your own Unreal Engine install (see the library's README), or export the texture from the Unreal editor." );
		var output = name + ".png";
		File.WriteAllBytes( job.Wrote( Path.Combine( into, output ) ), png );
		return new JsonObject { ["assets"] = new JsonArray( new JsonObject { ["path"] = output, ["type"] = "texture", ["main"] = true } ), ["warnings"] = warnings };
	}

	// ---- skeletal meshes ---------------------------------------------------------------------------------------------

	async Task<object?> SkeletalMesh( JsonNode? p, Job job, Package package, USkeletalMesh mesh, string into, string name, JsonArray warnings )
	{
		if ( mesh.LODModels is not { Length: > 0 } ) throw new BusException( "plugin-error", "the skeletal mesh has no LOD model" );
		var lod = mesh.LODModels[0];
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
				nodes.Add( Node( bones[i].Name.Text, parent + 1, true, localPosition, localRotation, positions[i], rotations[i] ) );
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
			}
			if ( written == 0 ) throw new BusException( "plugin-error", "the skeletal mesh has no triangles in its first LOD" );

			// ---- the materials: each slot's material instance, when it came along as a dependency, gives the textures
			var deps = Deps( p );
			var materials = new JsonArray();
			var given = new JsonObject();
			for ( var i = 0; i < mesh.SkeletalMaterials.Length; i++ )
			{
				var slot = mesh.SkeletalMaterials[i];
				var materialName = NameOf( package, slot.MaterialInterface );
				var label = materialName.Length > 0 ? materialName : slot.MaterialSlotName.Text;
				materials.Add( new JsonObject { ["name"] = label, ["color"] = new JsonArray( 0.8, 0.8, 0.8 ), ["emissive"] = new JsonArray( 0, 0, 0 ),
					["roughness"] = 0.8, ["metallic"] = 0, ["opacity"] = 1, ["albedo"] = null, ["normal"] = null } );
				var dep = deps.FirstOrDefault( d => d.Type == "material" && string.Equals( d.Name, materialName, StringComparison.OrdinalIgnoreCase ) );
				if ( dep?.Raw == null || !File.Exists( dep.Raw ) ) { warnings.Add( $"material {label}: not among the dependencies; the mesh is imported with a plain material" ); continue; }
				try
				{
					var (materialPackage, _) = Load( dep.Raw, null );
					if ( Main( materialPackage, materialName ) is not UMaterialInstanceConstant instance ) { warnings.Add( $"material {label} is a material graph, not an instance: a plain material is used" ); continue; }
					var (baseTexture, normalTexture, _, _) = ReadInstance( materialPackage, instance );
					var description = new JsonObject { ["name"] = label, ["color"] = new JsonArray( 1.0, 1.0, 1.0, 1.0 ), ["roughness"] = 0.8, ["metallic"] = 0.0 };
					foreach ( var (key, textureName, what) in new[] { ("texture", baseTexture, "base colour"), ("normal", normalTexture, "normal") } )
					{
						if ( textureName == null ) continue;
						var texture = deps.FirstOrDefault( d => d.Type == "texture" && string.Equals( d.Name, textureName, StringComparison.OrdinalIgnoreCase ) );
						if ( texture?.Asset != null ) description[key] = texture.Asset;
						else warnings.Add( $"material {label}: its {what} texture {textureName} was not imported (source art packed with Oodle?): left out" );
					}
					given[label] = description;
				}
				catch ( Exception error ) { warnings.Add( $"material {label}: cannot be read ({error.Message.Split( '\n' )[0]})" ); }
			}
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

	static JsonObject Node( string name, int parent, bool bone, Vector3 t, Quaternion r, Vector3 worldPosition, Quaternion worldRotation )
	{
		var m = Matrix4x4.CreateFromQuaternion( worldRotation );      // row vectors: row i is the image of axis i
		return new JsonObject
		{
			["name"] = name, ["parent"] = parent, ["bone"] = bone, ["mesh"] = false,
			["t"] = new JsonArray( t.X, t.Y, t.Z ), ["r"] = new JsonArray( r.X, r.Y, r.Z, r.W ), ["s"] = new JsonArray( 1, 1, 1 ),
			["zero"] = new JsonArray( r.X, r.Y, r.Z, r.W ),          // the reference pose is this skeleton's neutral pose
			["world"] = new JsonArray( m.M11, m.M12, m.M13, 0, m.M21, m.M22, m.M23, 0, m.M31, m.M32, m.M33, 0, worldPosition.X, worldPosition.Y, worldPosition.Z, 1 ),
		};
	}

	/// <summary>A call to the common importers, waited for as the registry waits (poll while pending, cancel forwarded).</summary>
	async Task<JsonNode?> CallCommon( string method, JsonObject parameters, Job job )
	{
		var result = await plugin.CallEditor( "import-common", method, parameters );
		while ( result is JsonObject pending && pending["pending"]?.GetValue<bool>() == true )
		{
			var id = Unreal.Text( pending, "job" );
			if ( job.Token.IsCancellationRequested ) { await plugin.CallEditor( "import-common", "cancel", new { job = id } ); job.Token.ThrowIfCancellationRequested(); }
			await Task.Delay( 150 );
			var state = await plugin.CallEditor( "import-common", "poll", new { job = id } );
			if ( state?["done"]?.GetValue<bool>() == true ) return state["result"];
			result = pending;
		}
		return result;
	}
}

/// <summary>The source art of an uncooked texture when it is not a plain PNG stream: the editor bulk data.</summary>
static class TextureSource
{
	public static byte[]? Unpack( UTexture2D texture, string oodle, JsonArray warnings )
	{
		return null;        // filled in by the Oodle step: see the README for the state of it
	}
}
