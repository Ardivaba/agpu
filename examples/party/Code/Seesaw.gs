using static Sandbox.Gpu.Glsl;

/// <summary>
/// The seesaw: the whole floor is one round plate balanced on a column through its middle, and it leans under the
/// weight on it: a seat or a crate counts by how far from the middle it stands, so one at the rim outweighs two by
/// the column. On a lean everything slides downhill: a seat that walks holds on a gentle one and is carried on a
/// steep one, a seat that has been shoved has no hold at all, a crate slides once the lean is more than it can sit on.
/// Whoever goes over the rim is out; the last one on the plate wins. The plate is held level by a spring that slackens
/// through the round and leans no further than a stop that opens with it, so it starts stiff and ends wild. Crates
/// fall onto it, a shadow first: they weigh three seats, a seat walks one along, a dash sends it across, and one
/// that slides into a seat knocks it over.
/// Party walks the seats and asks Drift, Rise and Kept; SeesawBots plays the bots; SeesawPiece moves the plate's and the crates' models, SeesawFx draws the marks and plays the sounds,
/// all from these ledgers.
/// </summary>
[Title( "Seesaw" ), Category( "Party" ), Icon( "balance" ), Order( 32 )]
public sealed class Seesaw : GpuComponent
{
	public const int Crates = 6, Events = 16;
	public const int Away = 0, Falling = 1, Lying = 2;
	public const int Landed = 1, Struck = 2, Knocked = 3, Stopped = 4, Dropped = 5, Fell = 6;
	public const float Radius = 9.5f, Hub = 1.5f, CrateRadius = 0.8f, CrateTall = 1.5f, CrateWeight = 3f;
	/// <summary>The plate: its lean (metres down a metre out) is pulled by Weighs for each seat's weight a plate's radius out, held by a spring that goes from StiffFirst to StiffLast between LoosensFrom and LoosensTo seconds of the round, damped by Damps of what would stop its swing, and stopped at a lean that opens from TiltFirst to TiltLast in the same seconds; it comes off its stop with Rebound of its speed.</summary>
	public const float Weighs = 0.3f, StiffFirst = 6f, StiffLast = 1.2f, Damps = 0.35f, TiltFirst = 0.16f, TiltLast = 0.45f, LoosensFrom = 10f, LoosensTo = 50f, Rebound = 0.3f;
	/// <summary>A seat holds on a lean of Holds and is carried downhill at Slips metres a second for each metre a metre beyond it; a seat that has been shoved is carried at Flung for the whole lean.</summary>
	public const float Holds = 0.07f, Slips = 22f, Flung = 30f;
	/// <summary>A crate sits on a lean of Sits, gathers Slides metres a second each second for each metre a metre beyond it, loses Drags of its speed a second, takes Pushed of the speed a seat walks into it with and leaves a dash at Punt; from Hurts metres a second it knocks a seat it meets over for Dazes seconds.</summary>
	public const float Sits = 0.09f, Slides = 14f, Drags = 0.6f, Pushed = 0.6f, Punt = 10f, Hurts = 3f, Dazes = 0.4f;
	/// <summary>Crates: the first falls FirstAt seconds in, the next EveryFirst seconds later and by the end EveryLast; one falls from FallFrom over FallSeconds onto a spot between Nearest and Furthest of the middle, and one that went over the rim can fall again Again seconds later; no more than Most lie on the plate.</summary>
	public const float FirstAt = 6f, EveryFirst = 7f, EveryLast = 3.5f, FallSeconds = 1.3f, FallFrom = 16f, Nearest = 3f, Furthest = 7.5f, Again = 2f;
	public const int Most = 4;

	/// <summary>For pictures: start as if this many seconds of the round had passed.</summary>
	[Property] public float TestElapsed { get; set; }
	/// <summary>For pictures: the plate is held at this lean (x, z; both 0: as the weights have it).</summary>
	[Property] public float TestTiltX { get; set; }
	[Property] public float TestTiltZ { get; set; }
	/// <summary>For pictures: a crate lies here from the start (both 0: none).</summary>
	[Property] public float TestCrateX { get; set; }
	[Property] public float TestCrateZ { get; set; }
	/// <summary>For pictures: no crates fall.</summary>
	[Property] public bool TestCalm { get; set; }
	/// <summary>For pictures: the seconds of the round at which the first crate falls and where (0: as the round has it).</summary>
	[Property] public float TestDropAt { get; set; }
	[Property] public float TestDropX { get; set; }
	[Property] public float TestDropZ { get; set; }

	[Local] public bool Set;
	[Local] public int Round;
	[Local] public float Elapsed;
	[Local] public Vector4 Tilt;       // the lean: metres down a metre out along x and z, and how fast each changes a second
	[Local] public Vector4 Heft;       // the middle of all the weight on the plate (x, z), how much weight, how far the plate may lean now
	[Local] public float DropAt;       // the round's second at which the next crate falls
	[Local] public int EventNext;      // events so far; event n is in slot n % Events
	[Local] public int Drops;          // crates that have come down this round
	[Local] public int Falls;          // seats that went over the rim this round
	[Local] public int Lost;           // crates that went over the rim this round
	[Local] public float Steepest;     // the furthest the plate has leaned this round
	[Buffer( Crates )] public Vector4[] Crate;      // x, z, its foot's height over the plate (metres), Away / Falling / Lying
	[Buffer( Crates )] public Vector4[] CrateGo;    // velocity x, z, the way it is turned (radians), how fast it turns
	[Buffer( Crates )] public Vector4[] CrateIs;    // Clock it lands (while Falling), Clock its state last changed, the round's second it may fall again, the seat that last moved it (-1: nobody)
	[Buffer( Events )] public Vector4[] Event;      // what happened: x, z, Clock, Landed .. Fell
	[Buffer( Events )] public Vector4[] EventIs;    // the seat it was about (-1: nobody), the crate (-1: none), how hard (metres a second), unused

	public static Vector2 SpawnAt( int k ) { float turn = 0.7853982f * k + 0.3926991f; return new Vector2( sin( turn ), cos( turn ) ) * 5.5f; }

	static Vector2 Flat( Vector4 v ) => new Vector2( v.x, v.z );
	Vector2 Lean => new Vector2( Tilt.x, Tilt.y );

	/// <summary>How high the plate's top is over its level at a spot (metres; below 0 on the low side).</summary>
	public float Rise( Vector2 at ) => Set ? -dot( Lean, at ) : 0f;
	/// <summary>How far from the plate's middle a spot is as the plate has it, leaning (metres along the plate).</summary>
	public float Out( Vector2 at )
	{
		float steep = length( Lean );
		if ( steep < 1e-4f ) return length( at );
		var down = Lean / steep;
		float along = dot( at, down ), across = dot( at, new Vector2( down.y, -down.x ) );
		return sqrt( along * along * (1f + steep * steep) + across * across );
	}
	/// <summary>How fast the lean carries a seat at a spot, and which way (metres a second).</summary>
	public Vector2 Drift( Vector2 at, bool shoved )
	{
		float steep = length( Lean );
		if ( !Set || steep < 1e-4f ) return Vector2.Zero;
		return Lean / steep * (shoved ? Flung * steep : Slips * max( steep - Holds, 0f ));
	}
	/// <summary>Where the column and the crates let a body be that wants to be at `to`.</summary>
	public Vector2 Kept( Vector2 to, int k )
	{
		var p = to;
		float far = length( p );
		if ( far < Hub + Party.Reach ) p = (far > 1e-3f ? p / far : new Vector2( 0f, 1f )) * (Hub + Party.Reach);
		for ( int i = 0; i < Crates; i++ )
		{
			if ( (int)Crate[i].w != Lying ) continue;
			var off = p - new Vector2( Crate[i].x, Crate[i].y );
			float gap = length( off );
			if ( gap < CrateRadius + Party.Reach ) p = new Vector2( Crate[i].x, Crate[i].y ) + (gap > 1e-3f ? off / gap : new Vector2( 0f, 1f )) * (CrateRadius + Party.Reach);
		}
		return p;
	}

	void Told( int what, Vector2 at, int seat, int crate, float hard, float now )
	{
		int slot = EventNext % Events;
		EventNext++;
		Event[slot] = new Vector4( at.x, at.y, now, what );
		EventIs[slot] = new Vector4( seat, crate, hard, 0f );
	}

	void Begin( Party party )
	{
		Round++; Set = true; Elapsed = TestElapsed; EventNext = 0; Drops = 0; Falls = 0; Lost = 0; Steepest = 0f;
		Tilt = new Vector4( TestTiltX, TestTiltZ, 0f, 0f ); Heft = new Vector4( 0f, 0f, 0f, TiltFirst );
		DropAt = TestDropAt > 0f ? TestDropAt : FirstAt;
		for ( int i = 0; i < Crates; i++ ) { Crate[i] = Vector4.Zero; CrateGo[i] = Vector4.Zero; CrateIs[i] = new Vector4( 0f, 0f, 0f, -1f ); }
		for ( int e = 0; e < Events; e++ ) { Event[e] = Vector4.Zero; EventIs[e] = Vector4.Zero; }
		if ( TestCrateX != 0f || TestCrateZ != 0f ) Crate[0] = new Vector4( TestCrateX, TestCrateZ, 0f, Lying );
	}

	/// <summary>Where the next crate comes down: of a few spots, the one furthest from the weight's middle, so it upsets whatever balance there is.</summary>
	[Rolled]
	Vector2 Spot( Party party, int crate )
	{
		var best = new Vector2( 0f, Nearest );
		float most = -1f;
		for ( int c = 0; c < 5; c++ )
		{
			uint h = Random.Hash( (uint)(party.Frames + crate * 31 + c * 977), (uint)(Round * 131 + party.Luck) );
			float turn = 6.2832f * Random.Float( h ), room = 1e9f;
			var at = new Vector2( sin( turn ), cos( turn ) ) * mix( Nearest, Furthest, sqrt( Random.Float( h + 1u ) ) );
			for ( int i = 0; i < Crates; i++ ) if ( (int)Crate[i].w != Away ) room = min( room, length( new Vector2( Crate[i].x, Crate[i].y ) - at ) );
			float worth = min( room, 4f ) + 0.5f * length( at - new Vector2( Heft.x, Heft.y ) ) * Random.Float( h + 2u );
			if ( worth > most ) { most = worth; best = at; }
		}
		return best;
	}

	/// <summary>The plate, one step of time: the weight on it leans it, the spring rights it, the stop holds it.</summary>
	[Rolled]
	void Leans( Party party, float loose, float dt, float now )
	{
		var moment = Vector2.Zero;
		float weight = 0f;
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] != Party.Alive ) continue;
			moment += Flat( party.At[k] ); weight += 1f;
		}
		for ( int i = 0; i < Crates; i++ )
		{
			if ( (int)Crate[i].w != Lying ) continue;
			moment += new Vector2( Crate[i].x, Crate[i].y ) * CrateWeight; weight += CrateWeight;
		}
		float stiff = mix( StiffFirst, StiffLast, loose ), most = mix( TiltFirst, TiltLast, loose );
		var middle = weight > 0f ? moment / weight : Vector2.Zero;
		Heft = new Vector4( middle.x, middle.y, weight, most );
		if ( TestTiltX != 0f || TestTiltZ != 0f ) { Tilt = new Vector4( TestTiltX, TestTiltZ, 0f, 0f ); return; }
		var lean = Lean; var rate = new Vector2( Tilt.z, Tilt.w );
		rate += (moment * (Weighs / Radius) - lean * stiff - rate * (2f * Damps * sqrt( stiff ))) * dt;
		lean += rate * dt;
		float steep = length( lean );
		if ( steep > most )
		{
			var n = lean / steep;
			float outward = dot( rate, n );
			lean = n * most;
			if ( outward > 0f )
			{
				rate -= n * ((1f + Rebound) * outward);
				if ( outward > 0.12f ) { Told( Stopped, n * Radius, -1, -1, outward, now ); party.Jolt( clamp( outward * 1.5f, 0.15f, 0.6f ) ); }
			}
		}
		Steepest = max( Steepest, min( steep, most ) );
		Tilt = new Vector4( lean.x, lean.y, rate.x, rate.y );
	}

	/// <summary>The crates, one step of time: one whose second has come falls, one in the air lands, one that lies slides, is pushed, knocks seats over, comes off the column and the other crates, and goes over the rim.</summary>
	[Rolled]
	void Shifts( Party party, float loose, float dt, float now )
	{
		int lying = 0;
		for ( int i = 0; i < Crates; i++ ) if ( (int)Crate[i].w != Away ) lying++;
		bool dropped = false;
		for ( int i = 0; i < Crates; i++ )
		{
			var c = Crate[i]; var go = CrateGo[i]; var its = CrateIs[i];
			int state = (int)c.w;
			if ( state == Away )
			{
				if ( TestCalm || dropped || lying >= Most || Elapsed < DropAt || Elapsed < its.z ) continue;
				var at = TestDropAt > 0f && Drops == 0 && (TestDropX != 0f || TestDropZ != 0f) ? new Vector2( TestDropX, TestDropZ ) : Spot( party, i );
				Crate[i] = new Vector4( at.x, at.y, FallFrom, Falling );
				CrateGo[i] = new Vector4( 0f, 0f, 6.2832f * Random.Float( Random.Hash( (uint)(party.Frames + i), 91u ) ), 0f );
				CrateIs[i] = new Vector4( now + FallSeconds, now, 0f, -1f );
				DropAt = Elapsed + mix( EveryFirst, EveryLast, loose );
				dropped = true; Drops++;
				continue;
			}
			var p = new Vector2( c.x, c.y );
			if ( state == Falling )
			{
				float left = its.x - now, u = clamp( 1f - left / FallSeconds, 0f, 1f );
				if ( left > 0f ) { Crate[i] = new Vector4( c.x, c.y, FallFrom * (1f - u * u), Falling ); continue; }
				Crate[i] = new Vector4( c.x, c.y, 0f, Lying );
				CrateIs[i] = new Vector4( 0f, now, 0f, -1f );
				Tilt = new Vector4( Tilt.x, Tilt.y, Tilt.z + p.x * (Weighs * CrateWeight / Radius) * 0.6f, Tilt.w + p.y * (Weighs * CrateWeight / Radius) * 0.6f );
				Told( Landed, p, -1, i, 2f * FallFrom / FallSeconds, now );
				party.Jolt( 0.5f );
				for ( int k = 0; k < party.Players; k++ )
				{
					if ( party.State[k] != Party.Alive ) continue;
					var off = Flat( party.At[k] ) - p;
					float gap = length( off );
					if ( gap > CrateRadius + Party.Reach + 0.4f ) continue;
					var n = gap > 1e-3f ? off / gap : new Vector2( 0f, 1f );
					party.Shove( k, new Vector3( n.x, 0f, n.y ) * 8f ); party.Stun( k, Dazes + 0.2f );
					Told( Knocked, Flat( party.At[k] ), k, i, 8f, now );
				}
				continue;
			}
			var v = new Vector2( go.x, go.y );
			float steep = length( Lean ), speed = length( v );
			if ( steep > Sits || speed > 0.05f ) v += Lean * (Slides * max( steep - Sits * (speed > 0.05f ? 0.5f : 1f), 0f ) / max( steep, 1e-4f ) * dt);
			v *= exp( -Drags * dt );
			int mover = (int)its.w;
			for ( int k = 0; k < party.Players; k++ )
			{
				if ( party.State[k] != Party.Alive ) continue;
				var off = Flat( party.At[k] ) - p;
				float gap = length( off );
				if ( gap > CrateRadius + Party.Reach + 0.1f ) continue;
				var n = gap > 1e-3f ? off / gap : new Vector2( 0f, 1f );
				float into = -dot( Flat( party.Go[k] ), n ), away = -dot( v, n );
				if ( party.Dash[k] > 0f && into > 6f && away < Punt * 0.5f )
				{
					v = n * -Punt; mover = k;
					Told( Struck, p, k, i, Punt, now );
					party.Jolt( party.Bot[k] == 0 ? 0.4f : 0.2f );
				}
				else if ( into > away && into > 0.3f ) { v -= n * ((into - away) * Pushed); mover = k; }
				else if ( -away > Hurts && party.Stunned[k] <= 0f )
				{
					party.Shove( k, new Vector3( n.x, 0f, n.y ) * (-away * 1.1f) ); party.Stun( k, Dazes );
					Told( Knocked, Flat( party.At[k] ), k, i, -away, now );
					v *= 0.6f;
				}
			}
			p += v * dt;
			float far = length( p );
			if ( far < Hub + CrateRadius )
			{
				var n = far > 1e-3f ? p / far : new Vector2( 0f, 1f );
				p = n * (Hub + CrateRadius);
				float inward = dot( v, n );
				if ( inward < 0f ) v -= n * (1.4f * inward);
			}
			for ( int j = 0; j < Crates; j++ )
			{
				if ( j == i || (int)Crate[j].w != Lying ) continue;
				var off = p - new Vector2( Crate[j].x, Crate[j].y );
				float gap = length( off );
				if ( gap >= CrateRadius * 2f ) continue;
				var n = gap > 1e-3f ? off / gap : new Vector2( 1f, 0f );
				p += n * ((CrateRadius * 2f - gap) * 0.5f);
				float closing = dot( v - new Vector2( CrateGo[j].x, CrateGo[j].y ), n );
				if ( closing < 0f ) v -= n * (0.75f * closing);
			}
			if ( Out( p ) > Radius + 0.2f )
			{
				Crate[i] = new Vector4( p.x, p.y, 0f, Away );
				CrateGo[i] = new Vector4( v.x, v.y, go.z, 0f );
				CrateIs[i] = new Vector4( 0f, now, Elapsed + Again, mover );
				Lost++;
				Told( Dropped, p, mover, i, length( v ), now );
				continue;
			}
			Crate[i] = new Vector4( p.x, p.y, 0f, Lying );
			CrateGo[i] = new Vector4( v.x, v.y, go.z, 0f );
			CrateIs[i] = new Vector4( 0f, its.y, 0f, mover );
		}
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>();
		if ( !party.IsValid() || !party.Started ) return;
		bool here = party.Floor == Party.Seesaw;
		bool coming = party.Floor == Party.Seesaw - 1 && (party.Phase == Party.Break || party.Phase == Party.Fall);
		if ( !here && !coming ) { Set = false; return; }
		if ( !Set ) Begin( party );
		if ( !here ) return;
		float dt = max( min( Time.Delta, 0.05f ), 1e-4f ), now = party.Clock;
		bool playing = party.Phase == Party.Play;
		if ( playing ) Elapsed = party.Since + TestElapsed;
		float loose = smoothstep( LoosensFrom, LoosensTo, Elapsed );
		party.Bounds( new Vector4( 0f, 0f, Radius - 1.6f, 0f ), new Vector4( 0f, 0f, Hub + 0.7f, 0f ) );
		if ( !playing )
		{
			if ( party.Phase != Party.Intro ) Tilt = new Vector4( Tilt.x * exp( -3f * dt ), Tilt.y * exp( -3f * dt ), 0f, 0f );
			return;
		}
		Leans( party, loose, dt, now );
		Shifts( party, loose, dt, now );
		for ( int k = 0; k < party.Players; k++ )
		{
			if ( party.State[k] != Party.Alive || Out( Flat( party.At[k] ) ) <= Radius + 0.15f ) continue;
			Falls++;
			Told( Fell, Flat( party.At[k] ), k, -1, length( Flat( party.Go[k] ) ), now );
			party.Out( k );
		}
	}
}
