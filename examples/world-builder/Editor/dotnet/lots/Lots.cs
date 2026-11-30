using System.Text.Json.Nodes;
using NetTopologySuite.Algorithm;
using NetTopologySuite.Geometries;
using NetTopologySuite.Operation.Buffer;
using NetTopologySuite.Operation.Union;
using NetTopologySuite.Simplify;

/// <summary>Town planning with NetTopologySuite: streets in; pavements, blocks, building lots and gardens out.</summary>
public class Lots : Plugin
{
	static readonly GeometryFactory G = new();
	static readonly BufferParameters Mitre = new( 4, EndCapStyle.Flat, JoinStyle.Mitre, 2.5 );

	[Service( "lots" )]
	object Divide( JsonNode @params )
	{
		double D( string name ) => (double)@params[name]!;
		var lines = @params["streets"]!.AsArray().Select( s => (Geometry)G.CreateLineString( Points( s! ) ) ).ToList();
		var edge = G.CreatePolygon( Closed( Points( @params["edge"]! ) ) );
		double lot = D( "lot" ), setback = D( "setback" );
		var road = UnaryUnionOp.Union( lines.Select( l => l.Buffer( D( "road" ) / 2, 5 ) ).ToList() ).Buffer( 3 ).Buffer( -3 );
		var pavement = road.Buffer( D( "pavement" ), 4 );
		var random = new Random( (int)D( "seed" ) );

		JsonArray lots = [], gardens = [];
		foreach ( var block in Polygons( edge.Difference( pavement ) ) )
			foreach ( var piece in Split( block, lot, random, 0 ) )
			{
				var house = Polygons( piece.Buffer( -setback, Mitre ) ).OrderByDescending( p => p.Area ).FirstOrDefault();
				house = house is null ? null : DouglasPeuckerSimplifier.Simplify( house, 0.35 ) as Polygon;
				// a house needs a street close by, and a shape somebody would build
				bool fits = house is { IsEmpty: false } && house.Area > 38 && house.NumInteriorRings == 0
					&& piece.Distance( pavement ) < 1.5 && Width( house ) > 5
					&& house.Area / house.ConvexHull().Area > 0.82 && house.Area / new MinimumDiameter( house ).GetMinimumRectangle().Area > 0.62;
				if ( fits ) lots.Add( new JsonObject { ["ring"] = Ring( house! ), ["area"] = house!.Area } );
				else if ( piece.Area > 25 ) gardens.Add( Ring( piece ) );
			}
		return new { lots, gardens, road = Shapes( road ), pavement = Shapes( pavement ) };
	}

	/// <summary>Cuts a block across its longest side, near the middle, until the pieces are lot sized.</summary>
	static IEnumerable<Polygon> Split( Polygon p, double target, Random random, int depth )
	{
		if ( p.Area < target * (1.15 + random.NextDouble() * 0.7) || depth > 9 ) return [p];
		var box = new MinimumDiameter( p ).GetMinimumRectangle().Coordinates;
		if ( box.Length < 5 ) return [p];
		var (a, b, c) = (box[0], box[1], box[2]);
		if ( a.Distance( b ) < b.Distance( c ) ) (a, b, c) = (b, c, box[3]);
		double t = 0.42 + random.NextDouble() * 0.16, ux = b.X - a.X, uy = b.Y - a.Y, vx = c.X - b.X, vy = c.Y - b.Y;
		Coordinate At( double u, double v ) => new( a.X + ux * u + vx * v, a.Y + uy * u + vy * v );
		Polygon Half( double from, double to ) => G.CreatePolygon( [At( from, -1 ), At( to, -1 ), At( to, 2 ), At( from, 2 ), At( from, -1 )] );
		return Polygons( p.Intersection( Half( -1, t ) ) ).Concat( Polygons( p.Intersection( Half( t, 2 ) ) ) )
			.SelectMany( half => Split( half, target, random, depth + 1 ) );
	}

	static double Width( Geometry g ) => new MinimumDiameter( g ).Length;
	static IEnumerable<Polygon> Polygons( Geometry g ) => Enumerable.Range( 0, g.NumGeometries ).Select( g.GetGeometryN ).OfType<Polygon>().Where( p => p.Area > 1 );
	static Coordinate[] Points( JsonNode n ) => n.AsArray().Select( p => new Coordinate( (double)p![0]!, (double)p[1]! ) ).ToArray();
	static Coordinate[] Closed( Coordinate[] c ) => [.. c, c[0].Copy()];
	static JsonArray Ring( Polygon p ) => Line( NetTopologySuite.Algorithm.Orientation.IsCCW( p.Shell.CoordinateSequence ) ? p.Shell : (LineString)p.Shell.Reverse() );
	static JsonArray Line( LineString l ) => new( l.Coordinates.SkipLast( 1 ).Select( c => (JsonNode)new JsonArray( Math.Round( c.X, 3 ), Math.Round( c.Y, 3 ) ) ).ToArray() );
	static JsonArray Shapes( Geometry g ) => new( Polygons( g ).Select( p => (JsonNode)new JsonArray( p.InteriorRings.Prepend( p.Shell ).Select( r => (JsonNode)Line( r ) ).ToArray() ) ).ToArray() );
}
