using static Sandbox.Gpu.Glsl;

/// <summary>
/// Blood that stays where it lands. A wound throws drops that fly on real arcs; where one meets the ground it leaves
/// pigment in a field laid over the clearing, stretched the way it was travelling. A body bleeds where it falls and
/// smears where it slides. The stain is drawn from the field onto whatever the pixel shows there, dries and fades
/// some seconds after the last drop. Lengths that came from the reference are kept in its units (Unit).
/// </summary>
[Title( "Blood" ), Category( "Base Defense" ), Icon( "water_drop" ), Order( 15 )]
public sealed class Blood : GpuComponent
{
	public const int N = 1024, Drops = 1024, Bodies = 24, Pools = 32, Limbs = 6, SpotsWide = 960, SpotsTall = 540;
	public const float Cell = 0.1f, Half = N * Cell * 0.5f, Unit = 0.0254f, Gravity = 16.5f;
	[Property] public int DropsPerHit { get; set; } = 7;
	[Property] public float SpraySpeed { get; set; } = 9.1f;
	[Property] public float SplashRadius { get; set; } = 0.127f;
	[Property] public float Lifetime { get; set; } = 442.5f;
	[Property] public float WetSeconds { get; set; } = 90f;
	[Property] public float BleedSeconds { get; set; } = 9f;
	[Property] public float TrailWidth { get; set; } = 0.1f;
	[Property] public float TrailStrength { get; set; } = 3f;
	[Property] public float Strength { get; set; } = 1f;
	[Property] public float Brightness { get; set; } = 1.1f;
	[Property] public float DropSize { get; set; } = 0.055f;
	[Property, Filter( "point" ), Wrap( "clamp" )] public Texture Spots { get; set; } = "image:blood-drops:960x540:rgba16f";
	[Buffer( N * N * 2 )] public uint[] Field;
	[Buffer( Drops )] public Vector4[] DropAt;
	[Buffer( Drops )] public Vector4[] DropGo;
	[Buffer( Drops )] public Vector4[] DropIs;
	[Buffer( Bodies )] public Vector4[] BodyAt;
	[Buffer( Bodies )] public Vector4[] BodyWas;
	[Buffer( Bodies )] public Vector4[] BodyGo;
	[Local, Size( Bodies )] public int[] BodyOf;
	[Local, Size( Pools )] public Vector4[] Pool;
	[Local] public int PoolNext;
	[Local] public bool Started;
	[Local] public bool Off;
	[Local] public int Next;
	[Local] public int BodyNext;
	[Local] public int Live;
	[Local] public int Bleeding;
	[Local] public int Frame;
	[Local] public float Clock;
	[Local] public float ActiveUntil;
	[Local] public float StainedUntil;
	[Local] public Vector3 Eye;
	[Local] public Vector3 Ahead;
	[Local] public Vector3 Right;
	[Local] public Vector3 Up;
	[Local] public float Lens;
	[Local] public float Aspect;

	static float Hash( Vector3 p )
	{
		uint x = (uint)(int)floor( p.x ), y = (uint)(int)floor( p.y ), z = (uint)(int)floor( p.z );
		uint h = x * 1664525u + y * 22695477u + z * 42949673u;
		h ^= h >> 13; h *= 2654435769u; h ^= h >> 16;
		return (h & 0xffffffu) / 16777216f;
	}

	static float Noise( Vector3 p )
	{
		var b = new Vector3( floor( p.x ), floor( p.y ), floor( p.z ) ); var f = p - b;
		f = new Vector3( f.x * f.x * f.x * (f.x * (f.x * 6f - 15f) + 10f), f.y * f.y * f.y * (f.y * (f.y * 6f - 15f) + 10f), f.z * f.z * f.z * (f.z * (f.z * 6f - 15f) + 10f) );
		float sum = 0f;
		for ( int c = 0; c < 8; c++ )
		{
			var o = new Vector3( c & 1, (c >> 1) & 1, (c >> 2) & 1 );
			sum += Hash( b + o ) * mix( 1f - f.x, f.x, o.x ) * mix( 1f - f.y, f.y, o.y ) * mix( 1f - f.z, f.z, o.z );
		}
		return sum;
	}

	void Add( int address, uint amount )
	{
		if ( amount == 0u ) return;
		uint now = (uint)(Clock * 64f) + 1u, old = Field[address], last = Field[address + 1];
		for ( int attempt = 0; attempt < 16; attempt++ )
		{
			float elapsed = ((now - (old >> 16)) & 65535u) / 64f;
			uint mass = old & 65535u;
			if ( elapsed >= Lifetime || now - last > 65535u ) mass = 0u;
			else mass = (uint)(mass * exp( -elapsed * 3f / max( Lifetime, 1f ) ));
			uint sum = mass + amount;
			uint next = ((now & 65535u) << 16) | (sum > 65535u ? 65535u : sum);
			uint prior = Atomic.CompareExchange( ref Field[address], next, old );
			if ( prior == old ) break;
			old = prior;
		}
		Atomic.Max( ref Field[address + 1], now );
	}

	void Deposit( Vector3 point, Vector3 travel, float radius, float stretch, float amount, float seed )
	{
		radius = clamp( radius, 0.107f, 0.457f ); stretch = clamp( stretch, 1f, 2.5f );
		var along = new Vector2( travel.x, travel.z );
		along = dot( along, along ) < 1e-6f ? new Vector2( 1f, 0f ) : normalize( along );
		var across = new Vector2( -along.y, along.x );
		float reachX = radius * (abs( along.x ) * stretch + abs( across.x )), reachZ = radius * (abs( along.y ) * stretch + abs( across.y ));
		int x0 = max( (int)floor( (point.x - reachX + Half) / Cell ), 0 ), x1 = min( (int)ceil( (point.x + reachX + Half) / Cell ), N - 1 );
		int z0 = max( (int)floor( (point.z - reachZ + Half) / Cell ), 0 ), z1 = min( (int)ceil( (point.z + reachZ + Half) / Cell ), N - 1 );
		for ( int z = z0; z <= z1; z++ )
			for ( int x = x0; x <= x1; x++ )
			{
				var p = new Vector2( x * Cell - Half, z * Cell - Half ); var d = p - new Vector2( point.x, point.z );
				var uv = new Vector2( dot( d, along ) / (radius * stretch), dot( d, across ) / radius );
				float jitter = 0.82f + 0.38f * Noise( new Vector3( p.x, 0f, p.y ) * (0.15f / Unit) + new Vector3( seed * 31f, seed * 31f, seed * 31f ) );
				float cover = clamp( 1f - length( uv ) / jitter, 0f, 1f );
				if ( cover <= 0f ) continue;
				float weight = cover * cover;
				if ( stretch > 1.7f ) weight *= 0.55f + 0.65f * Noise( new Vector3( dot( p, along ) * (0.04f / Unit), dot( p, across ) * (0.3f / Unit), seed * 71f ) );
				Add( (x + z * N) * 2, (uint)(min( amount, 8f ) * weight * 18000f) );
			}
	}

	Vector2 Sample( Vector2 at )
	{
		var grid = (at + new Vector2( Half, Half )) / Cell; var b = new Vector2( floor( grid.x ), floor( grid.y ) ); var f = grid - b;
		var sum = Vector2.Zero;
		for ( int c = 0; c < 4; c++ )
		{
			int x = (int)b.x + (c & 1), z = (int)b.y + (c >> 1);
			if ( x < 0 || z < 0 || x >= N || z >= N ) continue;
			int a = (x + z * N) * 2;
			uint word = Field[a];
			if ( (word & 65535u) == 0u ) continue;
			uint stamp = Field[a + 1];
			float mass = (word & 65535u) / 18000f, age = max( 0f, Clock - ((stamp < 1u ? 1u : stamp) - 1u) / 64f );
			mass *= 1f - smoothstep( Lifetime * 0.25f, Lifetime, age );
			float wet = exp( -age / max( WetSeconds, 1f ) );
			sum += new Vector2( mass, wet * min( mass, 1f ) ) * (mix( 1f - f.x, f.x, (float)(c & 1) ) * mix( 1f - f.y, f.y, (float)(c >> 1) ));
		}
		return sum;
	}

	[Message]
	public void Spray( Vector3 at, Vector3 way, float power )
	{
		if ( Off ) return;
		power = clamp( power, 0.3f, 2f );
		way = dot( way, way ) < 1e-5f ? new Vector3( 0f, 1f, 0f ) : normalize( way );
		int count = clamp( (int)(DropsPerHit * power), 1, 64 );
		for ( int k = 0; k < count; k++ )
		{
			uint h = Random.Hash( (uint)(Next * 7919 + k), (uint)Time.Tick );
			float seed = Random.Float( h );
			var loose = new Vector3( Random.Float( h + 1u ) * 2f - 1f, Random.Float( h + 2u ) * 2f - 1f, Random.Float( h + 3u ) * 2f - 1f );
			var ray = normalize( (seed < 0.1f ? way * -1f : way) + loose * 0.4f );
			int slot = Next % Drops;
			Next++;
			DropAt[slot] = new Vector4( at + new Vector3( Random.Float( h + 6u ) - 0.5f, Random.Float( h + 7u ) - 0.5f, Random.Float( h + 8u ) - 0.5f ) * 0.08f, 0f );
			DropGo[slot] = new Vector4( ray * (SpraySpeed * mix( 0.35f, 1.2f, Random.Float( h + 4u ) )) + new Vector3( 0f, 0.76f, 0f ), 3f );
			DropIs[slot] = new Vector4( SplashRadius * mix( 0.3f, 1.25f, Random.Float( h + 5u ) ) * power, seed, 0f, 0f );
		}
		ActiveUntil = Clock + 13f;
	}

	[Message]
	public void Fall( int who, Vector3 at )
	{
		var dead = Scene.First<Horde>();
		int was = dead.IsValid() && who >= 0 ? dead.Kind[who] : Horde.Walker;
		Pool[PoolNext % Pools] = new Vector4( at.x, at.z, Worth( was ), 0f ); PoolNext++;
		if ( Off ) return;
		int slot = BodyNext % Bodies;
		BodyNext++;
		BodyOf[slot] = who;
		float seed = Random.Float( Random.Hash( (uint)BodyNext, (uint)Time.Tick ) );
		BodyAt[slot] = new Vector4( at.x, 0f, at.z, Clock );
		BodyWas[slot] = new Vector4( at.x, 0f, at.z, seed );
		BodyGo[slot] = Vector4.Zero;
		ActiveUntil = Clock + 13f;
	}

	public static float Worth( int kind ) => kind == Horde.Boss ? 60f : kind == Horde.Brute ? 14f : kind == Horde.Spitter ? 8f : kind == Horde.Runner ? 5f : 6f;

	public bool Safe( Vector3 at, float within )
	{
		var horde = Scene.First<Horde>();
		if ( !horde.IsValid() ) return true;
		for ( int z = 0; z < horde.Used; z++ )
		{
			if ( horde.State[z] != Horde.Walking && horde.State[z] != Horde.Attacking ) continue;
			float dx = horde.At[z].x - at.x, dz = horde.At[z].z - at.z;
			if ( dx * dx + dz * dz < within * within ) return false;
		}
		return true;
	}

	public int Nearest( Vector3 from, int who )
	{
		int best = -1;
		float least = 1e9f;
		for ( int k = 0; k < Pools; k++ )
		{
			var p = Pool[k];
			if ( p.z <= 0f || (p.w > 0.5f && (int)p.w != who + 1) || !Safe( new Vector3( p.x, 0f, p.y ), 8f ) ) continue;
			float away = length( new Vector2( p.x - from.x, p.y - from.z ) );
			if ( away < least ) { least = away; best = k; }
		}
		return best;
	}

	[Message] public void Claim( int pool, int who ) { Pool[pool] = new Vector4( Pool[pool].x, Pool[pool].y, Pool[pool].z, who ); }

	[Message]
	public void Sweep( int pool, float took, float keep )
	{
		var p = Pool[pool];
		float left = p.z - took;
		bool done = left <= 0.01f;
		Pool[pool] = new Vector4( p.x, p.y, done ? 0f : left, done ? 0f : p.w );
		float radius = done ? 2.2f : 1.4f;
		if ( done ) keep = 0f;
		int x0 = max( (int)floor( (p.x - radius + Half) / Cell ), 0 ), x1 = min( (int)ceil( (p.x + radius + Half) / Cell ), N - 1 );
		int z0 = max( (int)floor( (p.y - radius + Half) / Cell ), 0 ), z1 = min( (int)ceil( (p.y + radius + Half) / Cell ), N - 1 );
		for ( int z = z0; z <= z1; z++ )
			for ( int x = x0; x <= x1; x++ )
			{
				int a = (x + z * N) * 2;
				uint word = Field[a], mass = word & 65535u;
				if ( mass == 0u ) continue;
				float far = length( new Vector2( x * Cell - Half - p.x, z * Cell - Half - p.y ) );
				if ( far >= radius ) continue;
				mass = (uint)(mass * mix( keep, 1f, smoothstep( radius * 0.6f, radius, far ) ));
				Field[a] = (word & 0xffff0000u) | mass;
			}
	}

	void Mark( Vector3 at, float size )
	{
		var off = at - Eye;
		float deep = dot( off, Ahead );
		if ( deep < 0.3f ) return;
		float x = (0.5f + 0.5f * dot( off, Right ) / (deep * Lens * Aspect)) * SpotsWide, y = (0.5f - 0.5f * dot( off, Up ) / (deep * Lens)) * SpotsTall;
		int r = clamp( (int)(size / (deep * Lens * 2f) * SpotsTall + 0.5f), 1, 4 );
		for ( int v = -r; v <= r; v++ )
			for ( int u = -r; u <= r; u++ )
			{
				if ( u * u + v * v > r * r ) continue;
				int px = (int)x + u, py = (int)y + v;
				if ( px < 0 || py < 0 || px >= SpotsWide || py >= SpotsTall ) continue;
				Spots.Store( new Vector2Int( px, py ), new Vector4( deep, (float)(Frame & 1023), 0f, 0f ) );
			}
	}

	[Kernel( Threads = Drops, Local = 64, Stage = KernelStage.Frame, Count = nameof( Live ) )]
	void Fly( uint id )
	{
		var at = DropAt[id]; var go = DropGo[id]; var shape = DropIs[id];
		if ( go.w <= 0f ) return;
		float dt = min( Time.Delta, 0.1f ), age = at.w + dt;
		if ( age > go.w ) { DropGo[id] = Vector4.Zero; return; }
		var p = new Vector3( at.x, at.y, at.z ); var v = new Vector3( go.x, go.y, go.z );
		var began = p;
		for ( int step = 0; step < 4; step++ )
		{
			v.y -= Gravity * dt * 0.25f;
			var to = p + v * (dt * 0.25f);
			if ( to.y <= 0f )
			{
				var land = mix( p, to, clamp( p.y / max( p.y - to.y, 1e-4f ), 0f, 1f ) );
				var skid = new Vector3( v.x, 0f, v.z );
				Deposit( new Vector3( land.x, 0f, land.z ), skid, shape.x, 1f + clamp( length( skid ) / max( length( v ), 0.01f ), 0f, 1f ) * 1.3f, 1.1f, shape.y );
				DropGo[id] = Vector4.Zero;
				return;
			}
			p = to;
		}
		DropAt[id] = new Vector4( p, age );
		DropGo[id] = new Vector4( v, go.w );
		float size = DropSize * (0.55f + shape.y * 0.8f);
		Mark( p, size ); Mark( mix( began, p, 0.5f ), size ); Mark( began, size * 0.8f );
	}

	[Kernel( Threads = Bodies * Limbs, Local = 16, Stage = KernelStage.Frame, Count = nameof( Bleeding ) )]
	void Bleed( uint id )
	{
		int body = (int)id / Limbs, limb = (int)id % Limbs;
		var now = BodyAt[body]; var was = BodyWas[body]; var go = BodyGo[body];
		float age = Clock - now.w, seed = was.w, dt = min( Time.Delta, 0.1f );
		if ( now.w <= 0f || age < 0f || age > BleedSeconds ) return;
		float left = clamp( 1f - age / BleedSeconds, 0f, 1f ), strength = left * TrailStrength / Limbs;
		float roll = Random.Float( Random.Hash( (uint)(body * 8 + limb), (uint)(seed * 65535f) ) ), turn = (limb + seed) * 1.0472f;
		float lying = clamp( age / 0.5f, 0f, 1f ), reach = (0.14f + 0.4f * roll) * lying;
		var off = new Vector3( cos( turn ) * reach, 0f, sin( turn ) * reach );
		var from = new Vector3( was.x, 0f, was.z ) + off; var to = new Vector3( now.x, 0f, now.z ) + off;
		var velocity = new Vector3( go.x, 0f, go.z );
		float far = length( to - from ), speed = length( velocity ), width = TrailWidth * (0.8f + 0.6f * roll);
		if ( far > 15f ) return;
		float lands = 0.22f + 0.3f * roll;
		if ( age >= lands && age - dt < lands )
		{
			float incoming = 3.2f;
			Deposit( to, velocity, width * (1f + clamp( incoming / 15.2f, 0f, 1f )) * 1.6f, 1.4f, 2f * TrailStrength / Limbs * clamp( incoming / 6.35f, 0f, 1f ) * 2.2f, seed + limb * 0.13f );
		}
		if ( speed > 0.2f && far > 1e-4f )
		{
			int steps = clamp( (int)ceil( far / 0.1f ), 1, 32 );
			float dose = far / steps / max( width, Unit ) * strength;
			for ( int j = 1; j <= steps; j++ )
				Deposit( mix( from, to, (float)j / steps ), velocity, width, 1.8f + clamp( speed / 12.7f, 0f, 1f ) * 0.7f, dose, seed + limb * 0.13f );
		}
		if ( limb == 0 && age > 0.3f && age < 4f )
			Deposit( new Vector3( now.x, 0f, now.z ), Vector3.Zero, 0.16f + 0.075f * age, 1f, dt * 1.5f, seed );
	}

	protected override void OnUpdate()
	{
		var fx = Scene.First<SyntyEffects>();
		var horde = Scene.First<Horde>();
		Off = fx.IsValid() && fx.BloodOff;
		if ( !Started ) { Started = true; for ( int b = 0; b < Bodies; b++ ) BodyOf[b] = -1; }
		Clock = Time.Now; Frame++;
		float dt = max( min( Time.Delta, 0.1f ), 1e-4f );
		var rot = Camera.Main.WorldRotation;
		Eye = Isl.FromSbox( Camera.Main.WorldPosition );
		Ahead = Isl.DirFromSbox( rot.Forward ).Normal; Right = Isl.DirFromSbox( rot.Right ).Normal; Up = Isl.DirFromSbox( rot.Up ).Normal;
		Lens = MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f );
		Aspect = 16f / 9f;
		bool bleeding = false;
		for ( int b = 0; b < Bodies; b++ )
		{
			var at = BodyAt[b];
			if ( at.w <= 0f || Clock - at.w > BleedSeconds ) continue;
			bleeding = true;
			var spot = new Vector3( at.x, 0f, at.z );
			int who = BodyOf[b];
			if ( who >= 0 && horde.IsValid() && horde.State[who] == Horde.Dying ) spot = new Vector3( horde.At[who].x, 0f, horde.At[who].z );
			else BodyOf[b] = -1;
			BodyWas[b] = new Vector4( at.x, 0f, at.z, BodyWas[b].w );
			BodyGo[b] = new Vector4( (spot - new Vector3( at.x, 0f, at.z )) / dt, 0f );
			BodyAt[b] = new Vector4( spot, at.w );
		}
		if ( bleeding ) ActiveUntil = max( ActiveUntil, Clock + 1f );
		Live = !Off && Clock < ActiveUntil ? Drops : 0;
		Bleeding = !Off && bleeding ? Bodies * Limbs : 0;
		if ( Live > 0 || Bleeding > 0 ) StainedUntil = Clock + Lifetime + 1f;
	}

	[Draw( After = Stage.Lighting )]
	Color Stain( in ScreenPixel px )
	{
		if ( !Started || Off || Clock > StainedUntil ) return px.Color;
		var eye = Isl.FromSbox( Render.CameraPosition );
		var rd = Isl.DirFromSbox( px.ViewDir ).Normal;
		float depth = px.Depth > 1e29f ? 1e6f : px.Depth * Isl.Inch;
		var p = eye + rd * depth;
		var col = px.Color.Rgb;
		if ( depth < 1e5f && abs( p.y ) < 0.12f && abs( p.x ) < Half - 0.5f && abs( p.z ) < Half - 0.5f )
		{
			var field = Sample( new Vector2( p.x, p.z ) );
			if ( field.x > 0.015f )
			{
				var q = p / Unit;
				float foot = depth * 0.0005f / Unit;
				float detail = mix( Noise( q * 0.32f ), 0.5f, clamp( foot * 0.25f, 0f, 1f ) );
				float breakup = Noise( q * 0.105f ) * 0.22f + detail * 0.12f;
				float cover = smoothstep( -0.05f, 0.05f, field.x * Strength + breakup - 0.32f );
				float wet = clamp( field.y, 0f, 1f ), thick = clamp( field.x * 0.4f, 0f, 1f );
				float light = dot( col, new Vector3( 0.2126f, 0.7152f, 0.0722f ) );
				var pigment = mix( new Vector3( 0.16f, 0.009f, 0.005f ), new Vector3( 0.052f, 0.004f, 0.0025f ), thick ) * ((0.25f + min( light, 2f ) * 0.85f) * Brightness);
				var half = normalize( normalize( new Vector3( 0.25f, 1f, 0.3f ) ) - rd );
				pigment += new Vector3( 0.11f, 0.07f, 0.05f ) * (pow( clamp( half.y, 0f, 1f ), 100f ) * wet * thick * clamp( light * 2f, 0f, 1f ));
				col = mix( col, pigment, cover );
			}
		}
		if ( Live > 0 )
		{
			var spot = Spots.Load( new Vector2Int( (int)(px.Uv.x * SpotsWide), (int)((1f - px.Uv.y) * SpotsTall) ) );
			if ( abs( spot.g - (float)(Frame & 1023) ) < 0.5f && spot.r > 0f && spot.r < depth + 0.3f )
			{
				float light = dot( col, new Vector3( 0.2126f, 0.7152f, 0.0722f ) );
				col = mix( col, new Vector3( 0.2f, 0.012f, 0.006f ) * ((0.3f + min( light, 2f )) * Brightness), 0.92f );
			}
		}
		return new Color( col.x, col.y, col.z, px.Color.a );
	}
}
