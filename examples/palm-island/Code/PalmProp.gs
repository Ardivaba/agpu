using static Sandbox.Gpu.Glsl;

/// <summary>
/// Loose island objects: physics drives their pose; walking into them gives a bounded push. A knock is heard: when a
/// thing's speed changes by more than Knock in a tick it has hit something or been hit, and it says so, louder the
/// harder: one of SyntySounds.Hit, or Thud from HeavyFrom kilograms up, or its own sound (Knocks: a place in
/// project.json's sounds; the counter bell rings).
/// </summary>
[Title( "Palm loose prop" ), Category( "Palm Island" ), Order( 23 )]
public sealed class PalmProp : GpuComponent
{
	[Property] public float PushRadius { get; set; } = .3f;
	[Property] public float HalfHeight { get; set; } = .3f;
	[Property] public bool Buoyant { get; set; }
	[Property] public int Knocks { get; set; } = -1;
	[Property] public float Knock { get; set; } = 1.1f;
	[Property] public float HeavyFrom { get; set; } = 6f;
	[State] public Vector3 Before;
	[State] public int KnockedAt;
	[State] public int Settled;
	[State] public Vector3 Center;
	[State] public Vector3 Velocity;
	[State] public float Mass;
	protected override void OnFixedUpdate()
	{
		var body = Rigidbody;
		if ( !body.IsValid() ) return;
		Center = Isl.FromSbox( body.Position );
		Velocity = Isl.DirFromSbox( body.Velocity ) * Isl.Inch;
		Mass = body.Mass;
		var hand = Scene.First<SyntyCarry>();
		bool held = hand.IsValid() && hand.Holding != 0 && hand.HeldObject.Id == GameObject.Id;
		int tick = (int)Time.Tick;
		float jolt = length( Velocity - Before );
		Before = Velocity;
		// not as the scene settles, not in the hand (the hand steers it), not twice in a breath
		if ( tick > 150 && !held && jolt > Knock && tick - KnockedAt > 9 && Settled != 0 )
		{
			KnockedAt = tick;
			float loud = clamp( jolt / 5f, 0.15f, 1f );
			uint dice = (uint)(tick * 7919 + (int)GameObject.Id * 104729) * 2654435761u >> 10;
			int sound = Knocks >= 0 ? Knocks : Mass >= HeavyFrom ? SyntySounds.Thud + (int)(dice % (uint)SyntySounds.ThudCount) : SyntySounds.Hit + (int)(dice % (uint)SyntySounds.HitCount);
			Sound.PlayAt( sound, body.Position, loud, 0.92f + 0.16f * (float)(dice >> 4 & 255u) / 255f, 24f / Isl.Inch );
		}
		Settled = 1;
		if ( Buoyant )
			foreach ( var water in Scene.All<SyntySea>() )
				if ( water.Contains( new Vector2( Center.x, Center.z ) ) && Center.y-HalfHeight < water.Level+.1f ) body.Wake();
		var walker = Scene.First<FlatWalker>();
		if ( !walker.IsValid() || walker.Mounted != 0 ) return;
		var carry = Scene.First<SyntyCarry>();
		if ( carry.IsValid() && carry.Holding != 0 && carry.HeldObject.Id == GameObject.Id ) return;
		var delta = new Vector3( Center.x - walker.Feet.x, 0f, Center.z - walker.Feet.z );
		float distance = delta.Length;
		if ( distance < .01f || distance > PushRadius + .42f || abs( Center.y-walker.Feet.y-.6f ) > HalfHeight+.7f ) return;
		var direction = delta / distance;
		float approach = dot( walker.Velocity, direction );
		// The walker's collision ray may already have stopped its velocity. Keep
		// the intended walking push so a chair can actually yield to the player.
		var forward = new Vector3( sin( walker.Yaw ), 0f, cos( walker.Yaw ) );
		var right = new Vector3( forward.z, 0f, -forward.x );
		var wish = forward * ((sgKeyDown( 87 ) ? 1f : 0f)-(sgKeyDown( 83 ) ? 1f : 0f))
			- right * ((sgKeyDown( 68 ) ? 1f : 0f)-(sgKeyDown( 65 ) ? 1f : 0f));
		approach = max( approach, dot( wish, direction ) * walker.WalkSpeed );
		if ( approach > .1f ) body.ApplyForce( Isl.DirToSbox( direction * min( 240f, Mass*approach*8f ) ) / Isl.Inch );
	}
}

/// <summary>One visible piece of a compound prop, including a lamp's light source.</summary>
[Title( "Palm prop part" ), Category( "Palm Island" ), Order( 24 )]
public sealed class PalmPropPart : GpuComponent
{
	[Property] public GameObject Root { get; set; }
	[Property] public Vector3 Offset { get; set; }
	[State] public Vector3 At;
	protected override void OnUpdate()
	{
		if ( !Root.IsValid() ) return;
		WorldPosition = Root.WorldPosition + Root.WorldRotation * Isl.ToSbox( Offset );
		WorldRotation = Root.WorldRotation;
		At = Isl.FromSbox( WorldPosition );
	}
}
