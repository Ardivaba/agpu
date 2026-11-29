/// <summary>
/// A rubber ball. When the listener throws (B or the left mouse button) the next ball leaves from in front of their eyes;
/// every bounce sounds by what it hits: the floor or the walls of the room it is in, as they are now (after M), so it
/// thuds on carpet, rings on metal and knocks on glass.
/// </summary>
[Title( "Ball" ), Category( "Audio Showcase" ), Icon( "sports_baseball" )]
public sealed class Ball : GpuComponent
{
	[Property] public int Index { get; set; }
	[State] public int Seen;

	protected override void OnFixedUpdate()
	{
		var show = Scene.First<Showcase>();
		if ( !show.IsValid() || show.Thrown == Seen ) return;
		Seen = show.Thrown;
		if ( ( show.Thrown - 1 ) % Math.Max( show.Balls, 1 ) != Index ) return;
		Rigidbody.SetTransform( show.ThrowFrom, Rotation.Identity );
		Rigidbody.SetVelocity( show.ThrowVelocity, new Vector3( 2, 3, 1 ) );
	}

	protected override void OnCollisionStart( Collision c )
	{
		float speed = c.Contact.NormalSpeed;
		if ( speed < 35 ) return;
		var show = Scene.First<Showcase>();
		if ( !show.IsValid() ) return;
		int room = Layout.RoomAt( c.Contact.Point + c.Contact.Normal * -4 );
		bool floor = c.Contact.Normal.z < -0.6f;
		int kind = Layout.Kind( floor ? show.FloorOf( room ) : show.WallOf( room ) );
		int first = Sfx.BallHard, count = Sfx.BallHardCount;
		if ( kind == 1 ) { first = Sfx.BallWood; count = Sfx.BallWoodCount; }
		if ( kind == 2 || kind == 5 || kind == 6 ) { first = Sfx.BallSoft; count = Sfx.BallSoftCount; }
		if ( kind == 3 ) { first = Sfx.BallGlass; count = Sfx.BallGlassCount; }
		if ( kind == 4 ) { first = Sfx.BallMetal; count = Sfx.BallMetalCount; }
		uint roll = Random.Hash( (uint)Index, (uint)Time.Tick );
		Sound.PlayAt( first + (int)( roll % (uint)count ), c.Contact.Point, MathX.Clamp( 0.45f + speed / 400, 0.45f, 1f ),
			0.95f + 0.1f * Random.Float( Random.Hash( roll, 1u ) ), 3000 );
	}
}
