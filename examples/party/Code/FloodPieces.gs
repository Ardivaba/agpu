using static Sandbox.Gpu.Glsl;

/// <summary>One of the flood's models, put where the flood has it: a seat's hull in the seat's colour, a mine, a crate.</summary>
[Title( "Flood piece" ), Category( "Party" ), Icon( "directions_boat" ), Order( 23 )]
public sealed class FloodPiece : GpuComponent
{
	public const int Hull = 0, Bomb = 1, Box = 2;
	[Property] public int Kind { get; set; }
	[Property] public int Index { get; set; }
	[Property] public float Size { get; set; } = 1f;
	/// <summary>The model's own bow against +Z (degrees).</summary>
	[Property] public float Turn { get; set; }
	/// <summary>How high the model's origin rides over the water (metres).</summary>
	[Property] public float Rides { get; set; }
	/// <summary>The hull's height (model metres): turned over, it floats on what was its top.</summary>
	[Property] public float High { get; set; }
	[Local] public Vector3 Paint;
	[Local] public float Glow;

	[Glsl( "sgQuatToSbox({0})" )] static Rotation ToSbox( Vector4 q ) => default;

	void Hide()
	{
		WorldPosition = Isl.ToSbox( new Vector3( 0f, Party.Level( Party.Flood) - 600f, 0f ) );
		WorldScale = new Vector3( 0.004f, 0.004f, 0.004f );
	}

	void Put( Vector3 at, Vector4 pose, float size )
	{
		float fell = Scene.First<Flood>().Fell;
		at.y -= min( 4.9f * fell * fell, 60f );
		WorldPosition = Isl.ToSbox( at );
		WorldRotation = ToSbox( pose );
		WorldScale = new Vector3( size, size, size );
	}

	protected override void OnUpdate()
	{
		var flood = Scene.First<Flood>();
		if ( !flood.IsValid() || !flood.Live || !flood.Set ) { Hide(); return; }
		float now = flood.Now;
		var own = new Vector4( 0f, sin( radians( Turn ) * 0.5f ), 0f, cos( radians( Turn ) * 0.5f ) );
		if ( Kind == Hull )
		{
			var party = Scene.First<Party>();
			var tilt = flood.BoatTilt[Index];
			if ( flood.Sail[Index] == Flood.Gone || tilt.w >= 1f ) { Hide(); return; }
			var boat = flood.Boat[Index];
			var tint = party.Tint[Index];
			Paint = new Vector3( tint.x, tint.y, tint.z );
			Put( new Vector3( boat.x, flood.BoatGo[Index].w + Rides + High * Size * 0.5f * (1f - cos( tilt.x )), boat.y ), FloodSea.Mul( FloodSea.Pose( boat.z, tilt.y, tilt.x ), own ), Size * (1f - 0.5f * tilt.w) );
		}
		else if ( Kind == Bomb )
		{
			var bomb = flood.Bomb[Index];
			if ( bomb.z <= 0f ) { Hide(); return; }
			var at = new Vector2( bomb.x, bomb.y );
			float grown = clamp( (now - bomb.z) / 0.3f, 0f, 1f );
			Glow = now >= bomb.w ? pow( 0.5f + 0.5f * sin( now * 9f + Index * 1.7f ), 6f ) : 0f;
			Put( new Vector3( at.x, flood.SurfaceAt( at ) + Rides + 0.05f * sin( now * 2.3f + Index ), at.y ), FloodSea.Pose( now * 0.4f + Index, 0.12f * sin( now * 1.7f + Index ), 0.12f * sin( now * 1.3f + Index * 2f ) ), Size * grown );
		}
		else
		{
			var crate = flood.Crate[Index];
			if ( crate.z < 0.5f ) { Hide(); return; }
			var at = new Vector2( crate.x, crate.y );
			float back = clamp( (now - crate.w) / 0.35f, 0f, 1f ) - 1f;
			Glow = 0.5f + 0.5f * sin( now * 5f + Index );
			Put( new Vector3( at.x, flood.SurfaceAt( at ) + Rides + 0.06f * sin( now * 2f + Index * 2f ), at.y ), FloodSea.Pose( now * 0.6f + Index * 2f, 0.16f * sin( now * 1.9f + Index ), 0.16f * sin( now * 1.5f + Index * 3f ) ), Size * (1f + 3.2f * back * back * back + 2.2f * back * back) );
		}
	}

	[Draw]
	Color Painted( in Surface s )
	{
		if ( Kind == Hull )
		{
			float light = dot( s.Albedo, new Vector3( 0.3f, 0.6f, 0.1f ) );
			var painted = mix( s.Albedo, Paint * (0.2f + 1.1f * light), 0.6f );
			return Lighting.Standard( s with { Albedo = painted, Emissive = painted * 0.3f } );
		}
		if ( Kind == Bomb ) return Lighting.Standard( s with { Albedo = s.Albedo * 0.14f, Roughness = 0.35f, Emissive = new Vector3( 1f, 0.06f, 0.03f ) * (Glow * 2.5f) } );
		return Lighting.Standard( s with { Emissive = s.Albedo * (0.25f * Glow) } );
	}
}
