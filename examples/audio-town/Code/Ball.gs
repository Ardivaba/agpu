/// <summary>
/// A tin can to throw (B or the left mouse button): the next one leaves from in front of the visitor's eyes, and every
/// bounce sounds by what it hits: that surface's material (its Surface component, after M) or, without one, the floor
/// or walls of the place it is in. It knocks on boards, rings on steel, thuds on dirt and clinks on glass.
/// </summary>
[Title( "Town Can" ), Category( "Audio Town" ), Icon( "sports_baseball" )]
public sealed class Ball : GpuComponent
{
	[Property] public int Index { get; set; }
	[State] public int Seen;
	[State] public float LastHit;

	protected override void OnFixedUpdate()
	{
		var town = Scene.First<Town>();
		if ( !town.IsValid() || town.Thrown == Seen ) return;
		Seen = town.Thrown;
		if ( ( town.Thrown - 1 ) % Math.Max( town.Balls, 1 ) != Index ) return;
		Rigidbody.SetTransform( town.ThrowFrom, Rotation.Identity );
		Rigidbody.SetVelocity( town.ThrowVelocity, new Vector3( 6, 9, 3 ) );
	}

	protected override void OnCollisionStart( Collision c )
	{
		float speed = c.Contact.NormalSpeed;
		if ( speed < 35 ) return;
		var town = Scene.First<Town>();
		if ( !town.IsValid() ) return;
		int m;
		var s = c.Other.GameObject.Get<Surface>();
		if ( s.IsValid() ) m = town.MaterialOf( s );
		else
		{
			int room = Places.RoomAt( c.Contact.Point + c.Contact.Normal * -4 );
			m = c.Contact.Normal.z < -0.6f ? town.FloorOf( room ) : town.WallOf( room );
		}
		int k = Town.Kind( m );
		int first = Sfx.BallHard, count = Sfx.BallHardCount;
		if ( k == 1 ) { first = Sfx.BallWood; count = Sfx.BallWoodCount; }
		if ( k == 2 || k == 5 || k == 7 ) { first = Sfx.BallSoft; count = Sfx.BallSoftCount; }
		if ( k == 3 && m == 6 ) { first = Sfx.BallGlass; count = Sfx.BallGlassCount; }
		if ( k == 4 ) { first = Sfx.BallMetal; count = Sfx.BallMetalCount; }
		uint roll = Random.Hash( (uint)Index, (uint)Time.Tick );
		Sound.PlayAt( first + (int)( roll % (uint)count ), c.Contact.Point, MathX.Clamp( 0.45f + speed / 400, 0.45f, 1f ),
			0.95f + 0.1f * Random.Float( Random.Hash( roll, 1u ) ), 3000 );
	}
}
