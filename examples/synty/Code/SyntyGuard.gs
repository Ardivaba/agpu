using static Sandbox.Gpu.Glsl;

/// <summary>
/// Somebody who keeps a line: the figure placed by hand with this Person stands at Post, behind a line on the floor
/// (through LineAt, Beyond pointing into what is kept), and nobody passes. The kept ground is the box ZoneMin..ZoneMax
/// (chart x and z). The walker coming up the way to the line (within Warns of the post and Lane of its middle) is told
/// to stop, less often the longer they stand there. Over the line, they are told once more and gone after, by the
/// ground there is (SyntyGround: round the walls and through the doorways, at a run when the way is long); caught up
/// with, they have the guard a pace off telling them to leave, again and again. With the walker out of the kept ground
/// the guard goes back to the post (the way there is baked: goal Way). A weapon out near them is answered too.
///
/// All of it by what they see: a wall or a shut door between the two, and the walker is where they were last seen
/// (Known). The guard goes there, looks about, and gives it up after a while; the walker stepping out of the kept
/// ground unseen has not been seen to.
///
/// The legs are SyntyStroll's (the same Person): Seek says where to (0 nowhere, 1 the walker, 2 the post), Hurry at a
/// run, and Face how to stand turned. RagdollFigure shapes the lips and the frown, RagdollSkin plays Gesture, SyntyHud
/// shows the line.
/// </summary>
[Title( "Synty guard" ), Category( "Synty" ), Icon( "local_police" ), Order( 33 )]
public sealed class SyntyGuard : GpuComponent
{
	[Property] public int Person { get; set; } = 0;
	[Property] public Vector3 Post { get; set; }
	[Property] public float PostYaw { get; set; }
	[Property] public Vector3 LineAt { get; set; }
	[Property] public Vector3 Beyond { get; set; } = new Vector3( 0f, 0f, -1f );
	[Property] public Vector2 ZoneMin { get; set; }
	[Property] public Vector2 ZoneMax { get; set; }
	[Property] public int Way { get; set; } = 0;
	[Property] public float Warns { get; set; } = 7f;
	[Property] public float Lane { get; set; } = 1.4f;
	[Property] public float Reach { get; set; } = 1.3f;
	[Property] public int Slot { get; set; } = 47;
	[Property] public DataTexture MouthTrack { get; set; } = "ragdoll/voice-mouth.bin";

	/// <summary>0 at the post, 1 after the walker, 2 on the way back.</summary>
	[Local] public int State;
	[Local] public int Seek;
	[Local] public Vector3 Target;
	[Local] public float Face;
	[Local] public int Hurry;
	[Local] public Vector3 Head;
	[Local] public Vector4 Lips;
	[Local] public int Speaking = -1;
	[Local] public int SpokenAt;
	[Local] public int QuietUntil;
	[Local] public float Talked;
	[Local] public int Warned;
	[Local] public int Told;
	[Local] public int Armed;
	[Local] public int Cross;
	[Local] public int Gesture = -1;
	[Local] public float GestureTime;
	[Local] public int SubtitleText;
	[Local] public int SubtitleUntil;
	[Local] public int Begun;
	[Local] public Vector3 Known;
	[Local] public int SeenAt;

	/// <summary>Nothing stands between the two points (a wall, a shut door): the one can see the other.</summary>
	bool Sees( Vector3 from, Vector3 to )
	{
		var line = to - from;
		float far = length( line );
		if ( far < 0.7f ) return true;
		var hit = Scene.Trace( Isl.ToSbox( from ), Isl.DirToSbox( line / far ), far / Isl.Inch );
		return !hit.Hit || hit.Distance * Isl.Inch > far - 0.45f;
	}

	void Say( int kind, int variant, int tick, float dt, float pause )
	{
		int s = SyntyLines.GuardFirst + kind + variant;
		int line = SyntyLines.StoryFirst + s;
		float seconds = SyntyLines.Seconds[line];
		Sound.PlayVoice( Slot, SyntyLines.FirstSound + line, Isl.ToSbox( PlanetSpace.ToWorld( Head ) ), 1f, 1f, 30f / Isl.Inch );
		Speaking = line;
		SpokenAt = tick;
		QuietUntil = tick + (int)((seconds + pause * (1f + Talked * 0.7f)) / dt);
		Talked += 1f;
		SubtitleText = SyntyLines.StoryText + s;
		SubtitleUntil = tick + (int)((seconds + 0.4f) / dt);
	}

	[Local] public int Hushed;

	protected override void OnFixedUpdate()
	{
		int tick = (int)Time.Tick;
		float dt = Time.Delta;
		// (somebody of this has been knocked down or shot: nothing more is said or done here)
		var gone = Scene.First<RagdollPlay>();
		if ( gone.IsValid() && gone.Gone( Person ) )
		{
			if ( Hushed == 0 ) { Hushed = 1; SubtitleUntil = 0; Sound.Stop( Slot, 0.1f ); }
			return;
		}
		if ( tick < SubtitleUntil ) SyntyEar.FollowAsSaid( Slot, Head );
		if ( Begun == 0 ) { Begun = 1; Speaking = -1; Gesture = -1; Target = Post; Face = PostYaw; }
		var at = Post;
		foreach ( var legs in Scene.All<SyntyStroll>() ) if ( legs.Person == Person && legs.Begun != 0 ) at = legs.At;
		Head = at + new Vector3( 0f, 1.65f, 0f );
		var eye = PlanetSpace.ToLocal( Isl.FromSbox( Camera.Main.WorldPosition ) );
		var feet = new Vector3( eye.x, Post.y, eye.z );
		var them = new Vector3( feet.x - at.x, 0f, feet.z - at.z );
		float far = length( them );
		float toward = degrees( atan( them.x, them.z ) );

		if ( Speaking >= 0 )
		{
			float into = (float)(tick - SpokenAt) * dt;
			if ( into > SyntyLines.Seconds[Speaking] ) Speaking = -1;
			else
			{
				float t = into * SyntyLines.MouthRate;
				int k = (int)t;
				Lips = k < SyntyLines.MouthSamples - 1 ? MouthTrack.Load( k, Speaking ) + (MouthTrack.Load( k + 1, Speaking ) - MouthTrack.Load( k, Speaking )) * (t - (float)k) : new Vector4( 0f, 0f, 0f, 0f );
			}
		}
		if ( Speaking < 0 ) Lips = new Vector4( 0f, 0f, 0f, 0f );
		bool free = Speaking < 0 && tick >= QuietUntil;

		bool sees = Sees( Head, eye );
		bool within = feet.x > ZoneMin.x && feet.x < ZoneMax.x && feet.z > ZoneMin.y && feet.z < ZoneMax.y && abs( eye.y - Post.y - 1.6f ) < 2f;
		if ( sees ) { Known = feet; SeenAt = tick; }
		bool inside = sees && within;
		var across = new Vector3( Beyond.z, 0f, -Beyond.x );
		float before = -dot( feet - LineAt, Beyond );
		bool coming = sees && !within && before > 0f && length( feet - Post ) < Warns && abs( dot( feet - LineAt, across ) ) < Lane;

		var gun = Scene.First<SyntyGun>();
		bool armed = sees && gun.IsValid() && gun.Drawn != 0 && far < 9f && (inside || coming);
		if ( armed && free && Armed < 4 ) { Say( SyntyLines.GuardArmed, Armed % 2, tick, dt, 5f ); Armed++; Gesture = SyntyActs.CalmDown; GestureTime = Time.Now + 0.1f; }
		if ( !armed && Armed != 0 && far > 12f ) Armed = 0;

		Target = Known;
		if ( State == 0 )
		{
			Seek = 0; Hurry = 0;
			Face = coming || inside ? toward : PostYaw;
			Cross = coming ? 1 : 0;
			if ( inside )
			{
				State = 1; Cross = 1; Told = 0;
				Sound.Stop( Slot, 0.08f );
				Say( SyntyLines.GuardCrossed, Warned % 3, tick, dt, 2.5f );
				Gesture = SyntyActs.ShakeFinger; GestureTime = Time.Now + 0.1f;
			}
			else if ( coming && free )
			{
				Say( SyntyLines.GuardWarn, Warned % 3, tick, dt, 4f );
				Warned++;
				Gesture = Warned % 2 == 1 ? SyntyActs.CalmDown : SyntyActs.WaveAway; GestureTime = Time.Now + 0.1f;
			}
			if ( !coming && !inside && Talked > 0f ) Talked = max( Talked - dt * 0.05f, 0f );
			return;
		}

		var ground = Scene.First<SyntyGround>();
		if ( State == 1 )
		{
			if ( sees && !within )
			{
				State = 2;
				Sound.Stop( Slot, 0.08f );
				Say( SyntyLines.GuardBack, Told % 2, tick, dt, 3f );
				return;
			}
			// how far by the ground there is to where they were last seen: a wall between the two is no catching up
			float walk = far;
			if ( ground.IsValid() ) { int here = ground.Nearest( at ); walk = here >= 0 ? ground.ToWalker( here ) : 1e6f; }
			if ( !sees )
			{
				// out of sight: to where they were, a look about there, and after a while back to the post
				bool there = walk < 0.8f;
				Seek = there ? 0 : 1;
				Hurry = walk > (Hurry != 0 ? 3f : 6f) ? 1 : 0;
				if ( there ) Face += 75f * dt;
				if ( tick - SeenAt > (int)((there ? 7f : 16f) / dt) ) State = 2;
				return;
			}
			// (with some give either way: no stopping and starting at the edge of a pace, no walk and run by turns)
			bool caught = far < (Seek == 0 ? Reach + 0.6f : Reach) && walk < Reach * 2f + 1f;
			Seek = caught ? 0 : 1;
			Hurry = walk > (Hurry != 0 ? 3f : 6f) ? 1 : 0;
			Face = toward;
			if ( free && far < 6f && walk < 9f )
			{
				Say( SyntyLines.GuardFollow, Told % 3, tick, dt, 3.5f );
				Told++;
				Gesture = Told % 2 == 1 ? SyntyActs.PointSmall : SyntyActs.ShakeFinger; GestureTime = Time.Now + 0.1f;
			}
			return;
		}

		if ( inside ) { State = 1; Cross = 1; if ( free ) Say( SyntyLines.GuardCrossed, (Warned + 1) % 3, tick, dt, 2.5f ); return; }
		Target = Post; Seek = 2; Hurry = 0; Face = PostYaw;
		if ( length( new Vector3( Post.x - at.x, 0f, Post.z - at.z ) ) < 0.08f ) { State = 0; Cross = 0; }
	}
}
