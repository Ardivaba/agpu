using static Sandbox.Gpu.Glsl;
public sealed partial class PlanetTerrainLighting
{
	[State] public uint ProbeSamples;
	[State] public uint Invalid;
	[State] public uint NeutralLeaks;
	[State] public uint WrongBodyLeaks;
	[State] public uint ReadyFrames;
	[State] public uint UnreadyFrames;
	[State] public uint MaxSlice;
	[State] public uint VisibilityMin = 0x3f800000u;
	[State] public uint VisibilityMax;
	[State] public uint ContinuityVisibility;
	[State] public uint ContinuityColor;
	[State] public uint FineContinuityVisibility;
	[State, Size( 24 )] public float[] DirectionPairErrors;
	[State] public uint HighestBakes;
	[State, Size( 256 )] public float[] LastVisibility;
	[State, Size( 256 )] public Vector4[] LastColor;
	[Kernel( Threads = 256, Local = 64, Stage = KernelStage.Frame )]
	void ProbeCache( uint id )
	{
		var body = PlanetSpace.ActiveBody();
		var query = PrepareQuery( body );
		var uv = new Vector2( (float)(id % 16u) / 15f, (float)(id / 16u) / 15f );
		var up = PlanetGlobeTerrain.Direction( uv );
		var value = SampleIn( query, up );
		Atomic.Add( ref ProbeSamples, 1u );
		if ( isnan( value.x ) || isinf( value.x ) || isnan( value.y ) || isinf( value.y ) || isnan( value.z ) || isinf( value.z ) || isnan( value.w ) || isinf( value.w )
			|| min( min( value.x, value.y ), min( value.z, value.w ) ) < 0f || max( max( value.x, value.y ), max( value.z, value.w ) ) > 1f ) Atomic.Add( ref Invalid, 1u );
		if ( !query.Valid && (value.x != 0f || value.y != 0f || value.z != 0f || value.w != 1f) ) Atomic.Add( ref NeutralLeaks, 1u );
		var setup = Scene.First<LightingSetup>();
		var other = (body.BodyId == 1 ? setup.BodyB : setup.BodyA).Get<PlanetBody>();
		var otherValue = SampleIn( PrepareQuery( other ), up );
		if ( otherValue.x != 0f || otherValue.y != 0f || otherValue.z != 0f || otherValue.w != 1f ) Atomic.Add( ref WrongBodyLeaks, 1u );
		if ( id == 0u )
		{
			if ( query.Valid ) Atomic.Add( ref ReadyFrames, 1u ); else Atomic.Add( ref UnreadyFrames, 1u );
			Atomic.Max( ref MaxSlice, (uint)BakeCount ); Atomic.Max( ref HighestBakes, (uint)Bakes );
		}
		if ( query.Valid && query.Weight >= 1f )
		{
			Atomic.Min( ref VisibilityMin, floatBitsToUint( value.w ) ); Atomic.Max( ref VisibilityMax, floatBitsToUint( value.w ) );
			LastVisibility[id] = value.w; LastColor[id] = value;
			if ( id < 24u )
			{
				var point = id < 12u ? SphereDirection( (int)id ) : id < 18u ? new Vector3( sqrt( 0.19f ), id % 2u == 0u ? 0.9f : -0.9f, 0f ) : new Vector3( 0f, id % 2u == 0u ? 1f : -1f, 0f );
				var delta = id % 3u == 0u ? new Vector3( 1e-5f, 0f, 0f ) : id % 3u == 1u ? new Vector3( 0f, 1e-5f, 0f ) : new Vector3( 0f, 0f, 1e-5f );
				var geography = Scene.First<PlanetGeography>();
				var a = Evaluate( geography.Map, body, (point - delta).Normal );
				var b = Evaluate( geography.Map, body, (point + delta).Normal );
				Atomic.Max( ref ContinuityVisibility, floatBitsToUint( abs( a.w - b.w ) ) );
				Atomic.Max( ref ContinuityColor, floatBitsToUint( new Vector3( a.x - b.x, a.y - b.y, a.z - b.z ).Length ) );
				DirectionPairErrors[id] = abs( a.w - b.w );
				var fineA = Evaluate( geography.Map, body, (point - delta * 0.1f).Normal );
				var fineB = Evaluate( geography.Map, body, (point + delta * 0.1f).Normal );
				Atomic.Max( ref FineContinuityVisibility, floatBitsToUint( abs( fineA.w - fineB.w ) ) );
			}
		}
	}
}
