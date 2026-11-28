using AtlasSharp;          // NuGet: rectangle packing with padding and mip-safe borders
using Bc7.Net;             // NuGet: BC7 block compression

/// <summary>
/// texture-packer: every material's textures into one compressed atlas, so a character is one draw call.
/// Offers one service method, <c>pack</c>, and a small panel showing the last atlas.
/// </summary>
public class Packer : Plugin<PackerState>
{
	public record Material( string Name, string? BaseColor, string? Normal, string? Roughness );
	public record Packed( string Material, string Atlas, long Bytes, float Coverage );

	[Service( "texture-packer" )]
	async Task<Packed> Pack( Material[] materials, string[] meshes, int size = 2048, string format = "bc7" )
	{
		var atlas = new Atlas( size, size, padding: 4 );

		// Largest first packs tightest.
		foreach ( var material in materials.OrderByDescending( m => Image.Area( m.BaseColor ) ) )
		{
			var slot = atlas.Add( material.Name, Image.Load( material.BaseColor ) );
			atlas.Layer( "normal" ).Draw( slot, Image.Load( material.Normal ) ?? Image.FlatNormal );
			atlas.Layer( "rough" ).Draw( slot, Image.Load( material.Roughness ) ?? Image.Grey( 0.5f ) );
		}

		// The meshes' UVs pointed into their own textures: move them into the atlas.
		foreach ( var mesh in meshes )
			await atlas.RemapUvs( mesh );

		var folder = Path.Combine( Project, ".cache", "import" );
		var file = Path.Combine( folder, "character.atlas" );
		var encoder = new Bc7Encoder( quality: Bc7Quality.Slow, mips: true );
		var bytes = await encoder.Write( file, atlas.Layers );

		State.Last = file;
		State.Coverage = atlas.Coverage;
		Editor.Invalidate( "main" );
		Editor.Log.Info( $"packed {materials.Length} materials into {size}x{size}, {atlas.Coverage:P0} used" );

		return new Packed( Material: await WriteMaterial( folder, file ), Atlas: file, Bytes: bytes, Coverage: atlas.Coverage );
	}

	public override Task<Node> RenderAsync( string view ) => Task.FromResult<Node>( Column(
		Text( "Texture packer" ).Title(),
		State.Last == "" ? Text( "Nothing packed yet" ).Dim() : Text( Path.GetFileName( State.Last ) ).Mono(),
		Text( $"{State.Coverage:P0} of the atlas used" ),
		Button( "open", "Show in Finder" ).OnClick( () => Editor.Commands.Run( "files.reveal", State.Last ) ) ) );

	static async Task<string> WriteMaterial( string folder, string atlas )
	{
		var path = Path.Combine( folder, "character.material.json" );
		await File.WriteAllTextAsync( path, $$"""{ "shader": "lit", "atlas": "{{atlas}}" }""" );
		return path;
	}
}

/// <summary>Kept across a hot reload.</summary>
public class PackerState
{
	public string Last = "";
	public float Coverage;
}
