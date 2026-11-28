using System.Buffers.Binary;
using System.Text;

/// <summary>
/// An uncooked static mesh's geometry: the editor's MeshDescription, as UE 5.3 serialises it into the package
/// trailer payload of a StaticMeshDescriptionBulkData (decompressed by Payloads). Layout read off real packages:
///
///   int32 containers; per container: FString name ("Vertices", "VertexInstances", "UVs", "Edges", "Triangles",
///   "Polygons", "PolygonGroups"), int32 channels (UVs: one per UV channel); per channel: the sparse array's bit array
///   (int32 bits, uint32 words), int32 0, int32 element count, int32 attributes; per attribute: FString name, int32 type
///   (0 Vector4f, 1 Vector3f, 2 Vector2f, 3 float, 4 int32 / element id, 5 bool, 6 FName), int32 extent (values per
///   element), int32 elements, int32 index channels; per index channel: int32 extent, [int32 stride], int32 values,
///   the values (FName: one FString each), then the default value (bool: 4 bytes; FName: an FString) and int32 flags.
///
/// Everything an engine mesh needs is read: vertex positions, per vertex instance the vertex, normal, tangent and UV
/// channel 0 (UV channel 1 is usually the lightmap), triangles as three vertex instances and a polygon group, and the
/// material slot name of every polygon group. A layout that does not match fails with the byte offset.
/// </summary>
public sealed class MeshDescription
{
	public float[] Positions = [];          // x y z per vertex, Unreal space (cm, +Z up, left-handed)
	public int[] InstanceVertex = [];
	public float[] Normals = [];            // x y z per instance (may be empty: then computed)
	public float[] Uvs = [];                // u v per instance, channel 0
	public int UvChannels;
	public int[] TriangleInstances = [];    // three per triangle
	public int[] TrianglePolygonGroup = [];
	public bool[] TriangleValid = [];
	public string[] GroupSlotNames = [];
	public int Triangles => TriangleValid.Count( v => v );

	sealed class Reader( byte[] data )
	{
		public int At;
		public int I32() { var v = BinaryPrimitives.ReadInt32LittleEndian( data.AsSpan( At ) ); At += 4; return v; }
		public string Str()
		{
			var n = I32();
			string s;
			if ( n < 0 ) { s = Encoding.Unicode.GetString( data, At, -2 * n ); At += -2 * n; }
			else { s = Encoding.Latin1.GetString( data, At, n ); At += n; }
			return s.TrimEnd( '\0' );
		}
		public ReadOnlySpan<byte> Bytes( int n ) { var s = data.AsSpan( At, n ); At += n; return s; }
	}

	sealed record Attribute( string Container, int Channel, string Name, int Type, int Extent, int Elements, List<byte[]> Channels, List<string[]> Names, bool[] Valid );

	public static MeshDescription Read( byte[] data )
	{
		var r = new Reader( data );
		var attributes = new List<Attribute>();
		try
		{
			var containers = r.I32();
			if ( containers is < 1 or > 32 ) throw new InvalidDataException( $"{containers} element containers" );
			for ( var c = 0; c < containers; c++ )
			{
				var container = r.Str();
				var channels = r.I32();
				for ( var channel = 0; channel < channels; channel++ )
				{
					var bits = r.I32();
					var words = r.Bytes( (bits + 31) / 32 * 4 );
					var valid = new bool[bits];
					for ( var i = 0; i < bits; i++ ) valid[i] = (words[i >> 3] & (1 << (i & 7))) != 0;
					r.I32();
					r.I32();
					var count = r.I32();
					for ( var a = 0; a < count; a++ )
					{
						var name = r.Str();
						int type = r.I32(), extent = r.I32(), elements = r.I32(), indexChannels = r.I32();
						var blobs = new List<byte[]>();
						var names = new List<string[]>();
						for ( var k = 0; k < indexChannels; k++ )
						{
							r.I32();
							if ( type == 6 ) { var n = r.I32(); names.Add( Enumerable.Range( 0, n ).Select( _ => r.Str() ).ToArray() ); continue; }
							var stride = r.I32();
							var values = r.I32();
							if ( stride is < 1 or > 64 || values < 0 ) throw new InvalidDataException( $"attribute {container}.{name}: stride {stride}, {values} values" );
							blobs.Add( r.Bytes( stride * values ).ToArray() );
						}
						if ( type == 6 ) r.Str();
						else r.Bytes( type == 5 ? 4 : type switch { 0 => 16, 1 => 12, 2 => 8, 3 => 4, 4 => 4, _ => throw new InvalidDataException( $"attribute {container}.{name}: unknown type {type}" ) } );
						r.I32();
						attributes.Add( new Attribute( container, channel, name.Trim(), type, extent, elements, blobs, names, valid ) );
					}
				}
			}
		}
		catch ( Exception error ) when ( error is not InvalidDataException )
		{
			throw new InvalidDataException( $"the mesh description does not read as UE 5.3 lays it out (at byte {r.At} of {data.Length}): {error.Message}" );
		}
		catch ( InvalidDataException error )
		{
			throw new InvalidDataException( $"the mesh description does not read as UE 5.3 lays it out (at byte {r.At} of {data.Length}): {error.Message}" );
		}

		Attribute Need( string container, string name ) =>
			attributes.FirstOrDefault( a => a.Container == container && a.Name == name && a.Channel == 0 )
			?? throw new InvalidDataException( $"the mesh description has no {container}.{name}" );
		static float[] Floats( byte[] b ) { var f = new float[b.Length / 4]; Buffer.BlockCopy( b, 0, f, 0, f.Length * 4 ); return f; }
		static int[] Ints( byte[] b ) { var f = new int[b.Length / 4]; Buffer.BlockCopy( b, 0, f, 0, f.Length * 4 ); return f; }

		var mesh = new MeshDescription();
		mesh.Positions = Floats( Need( "Vertices", "Position" ).Channels[0] );
		mesh.InstanceVertex = Ints( Need( "VertexInstances", "VertexIndex" ).Channels[0] );
		var normal = attributes.FirstOrDefault( a => a.Container == "VertexInstances" && a.Name == "Normal" );
		if ( normal != null && normal.Channels.Count > 0 ) mesh.Normals = Floats( normal.Channels[0] );
		var uv = attributes.FirstOrDefault( a => a.Container == "VertexInstances" && a.Name == "TextureCoordinate" );
		if ( uv != null && uv.Channels.Count > 0 ) { mesh.Uvs = Floats( uv.Channels[0] ); mesh.UvChannels = uv.Channels.Count; }
		var triangles = Need( "Triangles", "VertexInstanceIndex" );
		mesh.TriangleInstances = Ints( triangles.Channels[0] );
		mesh.TrianglePolygonGroup = Ints( Need( "Triangles", "PolygonGroupIndex" ).Channels[0] );
		mesh.TriangleValid = triangles.Valid.Length == mesh.TrianglePolygonGroup.Length ? triangles.Valid : Enumerable.Repeat( true, mesh.TrianglePolygonGroup.Length ).ToArray();
		var slots = attributes.FirstOrDefault( a => a.Container == "PolygonGroups" && a.Name == "ImportedMaterialSlotName" );
		mesh.GroupSlotNames = slots?.Names.FirstOrDefault() ?? [];
		if ( mesh.TriangleInstances.Length != mesh.TrianglePolygonGroup.Length * 3 ) throw new InvalidDataException( "triangles and their polygon groups disagree" );
		return mesh;
	}
}
