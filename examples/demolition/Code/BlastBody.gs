/// <summary>
/// The rigid-body side of a piece, always on the GPU: reads its BlastSensor's Impulse (across the CPU / GPU boundary
/// when the sensor runs on the CPU) and applies it to the physics body, and keeps the piece's part of the score: how
/// far it went, whether it lies outside the safe zone, whether it ended up against a protected building.
/// </summary>
[Title( "Blast Body" ), Category( "Demolition" ), Icon( "view_in_ar" ), Order( 10 )]
public sealed class BlastBody : GpuComponent
{
	/// <summary>Half the piece's size (inches, s&amp;box axes).</summary>
	[Property] public Vector3 Half { get; set; } = new Vector3( 10, 10, 10 );

	[State] public Vector3 Rest;          // where it stood
	[State] public Vector3 Here;          // where it is now
	[State] public Rotation Turn;
	[State] public float Moved;           // metres from there
	[State] public float Speed;           // metres per second
	[State] public float Kick;            // blast impulse applied so far (N s)
	[State] public int Down;              // 1: it is more than a metre from where it stood
	[State] public int Outside;           // 1: down, and outside the safe zone
	[State] public int Touched;           // the Kind of protected thing its bounds overlapped (0 = none), kept
	[State] public int Struck;            // the Kind of protected thing the physics engine's contact list says it touched, kept
	[State] public int Gone;              // 1: the blast broke it up; its body has left the solver

	[Glsl( "sgApplyAngularImpulse({0}, sgSboxDirToWorld({1}))" )] static void Spin( Rigidbody body, Vector3 angularImpulse ) { }

	protected override void OnStart() => Rest = WorldPosition;

	protected override void OnFixedUpdate()
	{
		var sensor = Get<BlastSensor>();
		var body = Rigidbody;
		var push = sensor.Impulse;
		if ( push.LengthSquared > 0f && body.IsValid() )
		{
			body.ApplyImpulse( push );                      // a physics command: applied at this tick's step, wakes the body
			Spin( body, sensor.Twist );                     // and the twist about its centre: an off-centre hit tumbles it
			Kick += push.Length / 39.37f;
		}

		// a piece the blast broke is rubble too fine to be a body: it leaves the solver, and what it carried falls
		if ( Gone != 0 ) return;
		if ( sensor.Broken != 0 )
		{
			if ( body.IsValid() ) body.Destroy();
			GameObject.Visible = false;
			Gone = 1; Down = 1; Outside = 0; Speed = 0;
			return;
		}

		var here = WorldPosition;
		Here = here;
		Turn = WorldRotation;
		Moved = ( here - Rest ).Length * 0.0254f;
		Speed = body.IsValid() ? body.Velocity.Length * 0.0254f : 0f;
		Down = Moved > 1f ? 1 : 0;
		var game = Scene.First<Demolition>();
		bool inside = here.x > game.SafeMin.x && here.x < game.SafeMax.x && here.y > game.SafeMin.y && here.y < game.SafeMax.y;
		Outside = Down != 0 && !inside ? 1 : 0;

		// touching something protected, by the physics engine's own contact list of this body. (The list holds 2048
		// touching pairs a step: in a big collapse a contact can be missing from it, hence the bounds test below too.)
		if ( Down != 0 && Struck == 0 )
		{
			foreach ( var c in Physics.Contacts( body ) )
			{
				var hit = c.Other.GameObject.Get<Protected>();
				if ( hit.IsValid() ) Struck = hit.Kind;
			}
		}

		// against a protected building: this piece's world bounds overlap the building's box (a little margin)
		if ( Down != 0 && Touched == 0 )
		{
			var rot = WorldRotation;
			var ax = rot * new Vector3( Half.x, 0, 0 );
			var ay = rot * new Vector3( 0, Half.y, 0 );
			var az = rot * new Vector3( 0, 0, Half.z );
			var ext = new Vector3( MathF.Abs( ax.x ) + MathF.Abs( ay.x ) + MathF.Abs( az.x ),
				MathF.Abs( ax.y ) + MathF.Abs( ay.y ) + MathF.Abs( az.y ),
				MathF.Abs( ax.z ) + MathF.Abs( ay.z ) + MathF.Abs( az.z ) );
			foreach ( var p in Scene.All<Protected>() )
			{
				var gap = here - p.WorldPosition;
				var reach = ext + p.Half + new Vector3( 1.5f, 1.5f, 1.5f );
				if ( MathF.Abs( gap.x ) < reach.x && MathF.Abs( gap.y ) < reach.y && MathF.Abs( gap.z ) < reach.z ) Touched = p.Kind;
			}
		}
	}
}
