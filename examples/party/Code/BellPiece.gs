using static Sandbox.Gpu.Glsl;

/// <summary>
/// One of the bell tower's models that moves (tools/scene-bell.mjs places them), put where Bell's ledgers have it.
/// A plank is one arc of ring Ring of the floor (part Part of the Of its ring is cut into; its mesh is about its own
/// middle). While its ring is the next to go and Bell.Drops() is inside Bell.Warns it trembles and sags, more as the
/// time runs out; once Bell.Gone is past its ring it hangs a moment, the parts letting go one after another round
/// the ring over Rounds seconds, then tumbles down the shaft and is gone until the round is set again. The bell and
/// its clapper (their meshes are about the pin they hang on, drawn Big times their size) hang where Bell.Swing has
/// the bell, PinAbove over the floor and higher by Bell.Rise(), leaning as the rope does; the rope (a metre of it,
/// about its middle) is stretched from the beam to the bell's pin; the shade is the ring on the floor under the bell,
/// full size while the bell is low enough to touch a ball and small while it is not. A ball is seat Seat's cage (its mesh is
/// Bell.Ball in radius about its middle): it is in sight while Bell is set for every seat in the match, stands on
/// whatever its seat stands on, so it goes over the edge and down with it, and rolls over by its seat's speed. It
/// shivers and draws in while its seat winds a ring up, and squashes along the line to the ball it has just met and
/// springs back. When the storey breaks everything goes with the floor.
/// </summary>
[Title( "Bell piece" ), Category( "Party" ), Icon( "notifications" ), Order( 39 )]
public sealed class BellPiece : GpuComponent
{
	public const int Plank = 0, Hung = 1, Clapper = 2, Ball = 3, Rope = 4, Shade = 5;
	public const float Rounds = 0.4f, Sags = 0.05f, Kicks = 0.42f, LeanMost = 0.3f, Big = 1.9f, PinAbove = 4.8f;
	[Property] public int Kind { get; set; }
	[Property] public int Ring { get; set; }
	[Property] public int Part { get; set; }
	[Property] public int Of { get; set; } = 16;
	[Property] public int Seat { get; set; }
	/// <summary>For pictures: the floor is as if this many rings had dropped (-1: as the round has it).</summary>
	[Property] public int TestGone { get; set; } = -1;
	/// <summary>For pictures: the ring that goes next warns this much, 0..1 (-1: as the round has it).</summary>
	[Property] public float TestWarn { get; set; } = -1f;
	/// <summary>For pictures: the bell is swung this hard, 0..1, every two and a half seconds.</summary>
	[Property] public float TestSwing { get; set; }
	[Local] public bool Started;
	[Local] public Vector3 Home;
	[Local] public Rotation Rest;
	[Local] public Vector3 Size;
	[Local] public float Loose;
	[Local] public float Fell;       // a plank: seconds since its ring dropped
	[Local] public Vector2 Lean;     // the bell: how far it leans (radians), toward x and z
	[Local] public Vector2 LeanGo;
	[Local] public int Heard;        // the bell: Bell's events it has answered
	[Local] public Vector4 Spin;     // a ball: how it has turned so far, a quaternion in the world's axes

	[Glsl( "sgQuatToSbox({0})" )] static Rotation ToSbox( Vector4 q ) => default;
	static Vector4 Mul( Vector4 a, Vector4 b )
	{
		var u = new Vector3( a.x, a.y, a.z ); var v = new Vector3( b.x, b.y, b.z );
		return new Vector4( v * a.w + u * b.w + cross( u, v ), a.w * b.w - dot( u, v ) );
	}
	static Vector3 Turned( Vector4 q, Vector3 v )
	{
		var u = new Vector3( q.x, q.y, q.z );
		return v + cross( u, cross( u, v ) + v * q.w ) * 2f;
	}

	void Hide()
	{
		WorldPosition = Isl.ToSbox( new Vector3( Home.x, Party.Level( Party.Bell ) - 600f, Home.z ) );
		WorldScale = Size * 0.004f;
	}

	/// <summary>A ball is put round its seat, rolled on by the seat's speed and pressed by its ring and its last meeting.</summary>
	void Rolls( Party party, Bell bell, bool told, float now, float dt )
	{
		int k = clamp( Seat, 0, Party.Max - 1 );
		if ( !told || party.State[k] == Party.Absent ) { Hide(); return; }
		var seat = party.At[k]; var go = party.Go[k];
		var along = new Vector2( go.x, go.z );
		float speed = length( along );
		if ( speed > 0.05f )
		{
			float half0 = speed / Bell.Ball * dt * 0.5f;
			Spin = normalize( Mul( new Vector4( new Vector3( along.y, 0f, -along.x ) / speed * sin( half0 ), cos( half0 ) ), Spin ) );
		}
		var met = bell.Met[k]; var hand = bell.Hand[k];
		int other = clamp( (int)met.y - 1, 0, Party.Max - 1 );
		var toward = new Vector3( party.At[other].x - seat.x, 0f, party.At[other].z - seat.z );
		float gap = length( toward ), since = now - met.x;
		float press = met.y > 0.5f && gap > 0.05f ? clamp( met.z / 20f, 0.08f, 0.18f ) * exp( -since * 9f ) * cos( since * 24f ) : 0f;
		var line = Turned( new Vector4( -Spin.x, -Spin.y, -Spin.z, Spin.w ), gap > 0.05f ? toward / gap : new Vector3( 1f, 0f, 0f ) );
		var shape = new Vector3( 1f + press * (0.5f - 1.5f * line.x * line.x), 1f + press * (0.5f - 1.5f * line.y * line.y), 1f + press * (0.5f - 1.5f * line.z * line.z) );
		float wound = hand.y > 0f ? clamp( hand.x, 0f, 1f ) : 0f, drawn = 1f - wound * (0.05f + 0.025f * sin( now * 34f ));
		var shiver = new Vector3( sin( now * 57f ), 0f, cos( now * 49f ) ) * (0.025f * wound);
		WorldPosition = Isl.ToSbox( new Vector3( seat.x, seat.y + Bell.Ball * drawn, seat.z ) + shiver );
		WorldRotation = ToSbox( Spin );
		WorldScale = new Vector3( Size.x * shape.z, Size.y * shape.x, Size.z * shape.y ) * drawn;
	}

	/// <summary>The bell answers Bell's events since it last looked and swings on as a pendulum that loses its swing.</summary>
	void Swing( Bell bell, bool told, float now, float dt )
	{
		int fresh = told ? bell.EventNext : 0;
		if ( fresh < Heard ) Heard = 0;
		if ( fresh - Heard > Bell.Events ) Heard = fresh - Bell.Events;
		float gain = Kind == Clapper ? 1.7f : 1f;
		for ( int i = 0; i < Bell.Events; i++ )
		{
			int n = Heard + i;
			if ( n >= fresh ) continue;
			var e = bell.Event[n % Bell.Events];
			int what = (int)e.w;
			float hard = what == Bell.Rang ? 0.3f + 0.7f * bell.EventIs[n % Bell.Events].y : what == Bell.Dropped ? 0.3f : 0f;
			if ( hard <= 0f ) continue;
			var from = new Vector2( e.x, e.y );
			float far = length( from ), spin = 6.2832f * Random.Float( Random.Hash( (uint)n, 431u ) );
			var toward = far > 0.3f ? from / -far : new Vector2( sin( spin ), cos( spin ) );
			LeanGo += toward * (hard * Kicks * gain);
		}
		Heard = fresh;
		if ( TestSwing > 0f && floor( now / 2.5f ) != floor( (now - dt) / 2.5f ) ) LeanGo += new Vector2( 0.7071f, -0.7071f ) * (TestSwing * Kicks * gain);
		float pace = Kind == Clapper ? 4.3f : 2.9f, loses = Kind == Clapper ? 0.09f : 0.13f;
		LeanGo += (Lean * (-pace * pace) - LeanGo * (2f * loses * pace)) * dt;
		Lean += LeanGo * dt;
		float leans = length( Lean );
		if ( leans > LeanMost ) Lean *= LeanMost / leans;
	}

	/// <summary>The rope from the beam to the bell's pin, or the ring on the floor under the bell.</summary>
	void Follows( Bell bell, bool told )
	{
		var swing = told ? bell.Swing : Vector2.Zero;
		float low = Party.Level( Party.Bell ), rise = told ? bell.Rise() : 0f;
		if ( Kind == Shade )
		{
			float wide = !told ? 0f : bell.Low() ? 1f : 0.45f;
			WorldPosition = Isl.ToSbox( new Vector3( swing.x, low + 0.03f, swing.y ) );
			WorldRotation = Rest; WorldScale = new Vector3( Size.x * wide, Size.y * wide, Size.z );
			return;
		}
		var foot = new Vector3( swing.x, low + PinAbove + rise, swing.y );
		var line = Home - foot;
		float long0 = max( length( line ), 0.01f );
		var up = line / long0;
		var about = new Vector3( up.z, 0f, -up.x );
		float tilt = length( about );
		WorldPosition = Isl.ToSbox( (Home + foot) * 0.5f );
		WorldRotation = tilt > 1e-4f ? Rotation.FromAxis( normalize( Isl.DirToSbox( about / tilt ) ), degrees( asin( clamp( tilt, 0f, 1f ) ) ) ) * Rest : Rest;
		WorldScale = new Vector3( Size.x, Size.y, Size.z * long0 );
	}

	protected override void OnUpdate()
	{
		var party = Scene.First<Party>(); var bell = Scene.First<Bell>();
		if ( !party.IsValid() || !party.Started ) return;
		bool breaking = party.Floor == Party.Bell && party.Phase == Party.Break;
		bool gone = party.Floor > Party.Bell || (party.Floor == Party.Bell && (party.Phase == Party.Break || party.Phase == Party.Fall || party.Phase == Party.Results));
		bool told = bell.IsValid() && bell.Set;
		int away = TestGone >= 0 ? TestGone : told ? bell.Gone : 0;
		bool dropped = Kind == Plank && away > Ring;
		if ( !Started )
		{
			Started = true; Home = Isl.FromSbox( WorldPosition ); Rest = WorldRotation; Size = WorldScale;
			Loose = (gone && !breaking) || dropped ? FloorPiece.GoneAfter + 1f : 0f;
			Fell = dropped ? Rounds + 1f : 0f;
			Spin = new Vector4( 0f, 0f, 0f, 1f );
		}
		float now = party.Clock, dt = min( Time.Delta, 0.05f );
		if ( Kind == Ball ) { Rolls( party, bell, told, now, dt ); return; }
		if ( (Kind == Rope || Kind == Shade) && !(gone || breaking) ) { Follows( bell, told ); return; }
		uint h = Random.Hash( (uint)ComponentIndex, 911u );
		float spin = 6.2832f * Random.Float( h + 1u ), far = length( new Vector2( Home.x, Home.z ) );
		var outward = far > 0.3f ? new Vector3( Home.x, 0f, Home.z ) / far : new Vector3( sin( spin ), 0f, cos( spin ) );
		var at = Home; var turn = Rest;
		float hangs = 0f;
		if ( Kind == Plank )
		{
			Fell = dropped ? Fell + dt : 0f;
			hangs = Rounds * Part / max( Of, 1 );
			float left = told && TestGone < 0 ? bell.Drops() : 1e6f;
			float warns = dropped ? 1f : away != Ring ? 0f : TestWarn >= 0f ? TestWarn : left < Bell.Warns ? 1f - left / Bell.Warns : 0f;
			if ( warns > 0f )
			{
				float shakes = 0.3f + 0.7f * warns;
				var along = normalize( Isl.DirToSbox( new Vector3( -outward.z, 0f, outward.x ) ) );
				at += new Vector3( 0f, -Sags * warns * (0.4f + 0.6f * Random.Float( h + 2u )) + sin( now * 62f + spin ) * 0.012f * shakes, 0f );
				turn = Rotation.FromAxis( along, sin( now * 47f + spin * 2f ) * 1.6f * shakes ) * Rest;
			}
		}
		else
		{
			Swing( bell, told, now, dt );
			var hangs0 = told ? bell.Swing : Vector2.Zero;
			float out0 = length( hangs0 ), sway = atan( out0, Bell.Rope ) * (Kind == Clapper ? 1.2f : 1f);
			var leaning = Lean * 0.25f + (out0 > 1e-3f ? hangs0 / out0 * sway : Vector2.Zero);
			at = new Vector3( hangs0.x, Party.Level( Party.Bell ) + PinAbove + (told ? bell.Rise() : 0f), hangs0.y );
			float leans = length( leaning );
			var about = leans > 1e-5f ? new Vector3( -leaning.y, 0f, leaning.x ) / leans : new Vector3( 1f, 0f, 0f );
			turn = Rotation.FromAxis( normalize( Isl.DirToSbox( about ) ), degrees( leans ) ) * Rest;
		}

		float starts = Party.Loosens( new Vector2( Home.x, Home.z ) ) + (Random.Float( h + 3u ) - 0.5f) * 0.16f;
		if ( !gone && !dropped ) Loose = 0f;
		else if ( !gone ) { if ( Fell >= hangs ) Loose += dt; }
		else if ( Loose > 0f || !breaking || party.Since >= starts ) Loose += dt;
		if ( Loose >= FloorPiece.GoneAfter ) { Hide(); return; }
		if ( Loose <= 0f )
		{
			float tremble = breaking ? sin( now * 70f + spin ) * 0.02f * clamp( party.Since / max( starts, 0.05f ), 0f, 1f ) : 0f;
			WorldPosition = Isl.ToSbox( at + new Vector3( 0f, tremble, 0f ) );
			WorldRotation = turn; WorldScale = Size * (Kind == Hung || Kind == Clapper ? Big : 1f);
			return;
		}
		var tumble = normalize( Isl.DirToSbox( new Vector3( cos( spin ), 0.3f, -sin( spin ) ) ) );
		WorldPosition = Isl.ToSbox( at + outward * (Loose * (Kind == Plank ? 0.7f : 0.2f)) + new Vector3( 0f, -0.5f * FloorPiece.Gravity * Loose * Loose, 0f ) );
		WorldRotation = Rotation.FromAxis( tumble, Loose * (Kind == Plank ? 80f + 150f * Random.Float( h + 4u ) : 40f) ) * turn;
		WorldScale = Size * (1f - smoothstep( 0.45f, FloorPiece.GoneAfter, Loose ));
	}
}
