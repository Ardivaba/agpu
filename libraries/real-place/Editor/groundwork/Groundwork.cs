using System.Text.Json.Nodes;
using NetTopologySuite.Geometries;
using NetTopologySuite.Geometries.Utilities;
using NetTopologySuite.Index.Strtree;
using NetTopologySuite.Operation.Buffer;
using NetTopologySuite.Operation.Union;
using NetTopologySuite.Simplify;

/// <summary>
/// Maps are drawn by people: footprints cross themselves, overlap and double up. NetTopologySuite makes them sound, clips
/// everything to the square, and turns street lines into surfaces that stop at the houses.
/// </summary>
public class Groundwork : Plugin
{
	static readonly GeometryFactory G = new();
	static readonly BufferParameters Round = new( 4, EndCapStyle.Round );

	[Service( "groundwork" )]
	object Clean( string file, string @out )
	{
		var input = JsonNode.Parse( File.ReadAllText( file ) )!;
		double half = (double)input["half"]!;
		var square = G.ToGeometry( new Envelope( -half, half, -half, half ) );

		// the larger of two footprints that mostly cover each other stays
		var found = input["buildings"]!.AsArray()
			.SelectMany( ( b, i ) => Polygons( Sound( b! ) ).Select( p => (p, i) ) )
			.Where( x => x.p.Area > 9 && square.Covers( x.p ) )
			.OrderByDescending( x => x.p.Area ).ToList();
		var taken = new STRtree<Polygon>();
		var kept = new List<(Polygon p, int i)>();
		foreach ( var (shape, i) in found )
		{
			Geometry left = shape;
			foreach ( var other in kept.Where( k => k.p.EnvelopeInternal.Intersects( shape.EnvelopeInternal ) ) )
				if ( left.Intersects( other.p ) ) left = Try( () => left.Difference( other.p ) ) ?? left;
			foreach ( var piece in Polygons( left ) )
				if ( piece.Area > 9 && piece.Area > shape.Area * 0.35 && piece.Buffer( -0.8 ).Area > 1 ) kept.Add( (piece, i) );
		}
		foreach ( var (p, _) in kept ) taken.Insert( p.EnvelopeInternal, p );

		var houses = kept.Count > 0 ? UnaryUnionOp.Union( kept.Select( k => (Geometry)k.p ).ToList() ) : G.CreatePolygon();
		Geometry Surface( string kind )
		{
			var parts = input["streets"]!.AsArray().Where( s => (string)s!["kind"]! == kind )
				.Select( s => (Geometry)G.CreateLineString( Points( s!["line"]! ) ).Buffer( (double)s["width"]! / 2, Round ) )
				.Concat( input["squares"]!.AsArray().Where( s => (string)s!["kind"]! == kind ).Select( s => Sound( s!["rings"]! ) ) ).ToList();
			return parts.Count == 0 ? G.CreatePolygon() : UnaryUnionOp.Union( parts ).Intersection( square );
		}
		var road = Surface( "road" );
		var walk = ( (bool?)input["pavements"] ?? true ? Surface( "walk" ).Union( road.Buffer( 1.7, Round ) ) : Surface( "walk" ) ).Intersection( square ).Difference( houses ).Difference( road );
		road = road.Difference( houses );

		var areas = new JsonArray();
		foreach ( var a in input["areas"]!.AsArray() )
			foreach ( var p in Polygons( Sound( a!["rings"]! ).Intersection( square ) ) )
				if ( p.Area > 8 ) areas.Add( new JsonObject { ["kind"] = (string)a["kind"]!, ["rings"] = Rings( p ) } );

		File.WriteAllText( @out, new JsonObject
		{
			["buildings"] = new JsonArray( kept.Select( k => (JsonNode)new JsonObject { ["of"] = k.i, ["rings"] = Rings( Tidy( k.p ) ) } ).ToArray() ),
			["road"] = Shapes( road ), ["walk"] = Shapes( walk ), ["areas"] = areas,
		}.ToJsonString() );
		return new { buildings = kept.Count };
	}

	static T? Try<T>( Func<T> f ) where T : class { try { return f(); } catch ( TopologyException ) { return null; } }
	static Polygon Tidy( Polygon p ) => DouglasPeuckerSimplifier.Simplify( p, 0.22 ) is Polygon { IsEmpty: false, IsValid: true } s ? s : p;
	static Geometry Sound( JsonNode rings )
	{
		var r = rings.AsArray().Select( n => Points( n! ) ).Where( c => c.Length >= 3 ).Select( c => G.CreateLinearRing( [.. c, c[0].Copy()] ) ).ToArray();
		if ( r.Length == 0 ) return G.CreatePolygon();
		Geometry p = G.CreatePolygon( r[0], r[1..] );
		return p.IsValid ? p : GeometryFixer.Fix( p );
	}
	static IEnumerable<Polygon> Polygons( Geometry g ) => Enumerable.Range( 0, g.NumGeometries ).Select( g.GetGeometryN ).OfType<Polygon>().Where( p => !p.IsEmpty );
	static Coordinate[] Points( JsonNode n )
	{
		var c = n.AsArray().Select( p => new Coordinate( (double)p![0]!, (double)p[1]! ) ).ToList();
		for ( int i = c.Count - 1; i > 0; i-- ) if ( c[i].Equals2D( c[i - 1] ) ) c.RemoveAt( i );
		if ( c.Count > 3 && c[0].Equals2D( c[^1] ) ) c.RemoveAt( c.Count - 1 );
		if ( c.Count == 1 ) c.Add( new Coordinate( c[0].X + 0.01, c[0].Y ) );
		return c.ToArray();
	}
	/// <summary>The outer ring counter-clockwise, holes clockwise, none closed.</summary>
	static JsonArray Rings( Polygon p ) => new( p.InteriorRings.Prepend( p.Shell ).Select( ( r, i ) => (JsonNode)Line(
		NetTopologySuite.Algorithm.Orientation.IsCCW( r.CoordinateSequence ) == ( i == 0 ) ? r : (LineString)r.Reverse() ) ).ToArray() );
	static JsonArray Line( LineString l ) => new( l.Coordinates.SkipLast( 1 ).Select( c => (JsonNode)new JsonArray( Math.Round( c.X, 3 ), Math.Round( c.Y, 3 ) ) ).ToArray() );
	static JsonArray Shapes( Geometry g ) => new( Polygons( g ).Where( p => p.Area > 0.5 ).Select( p => (JsonNode)Rings( p ) ).ToArray() );
}
