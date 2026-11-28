using static Sandbox.Gpu.Glsl;

/// <summary>
/// Carrying: with no weapon out, the left mouse button held takes the physics body under the crosshair within arm's
/// reach (a physics ray from the eye, answered the next tick) and holds it in front of the camera (its velocity
/// steered toward the hold point every tick, so it still collides and floats); let go, it is let go. E is for what is
/// used, not carried: a door. The ragdolls' grab (RagdollPlay) keeps E for ragdoll parts.
/// </summary>
[Title( "Synty carry" ), Category( "Synty" ), Icon( "pan_tool" ), Order( 22 )]
public sealed class SyntyCarry : GpuComponent
{
	/// <summary>How far a body can be picked up from (metres).</summary>
	[Property] public float Reach { get; set; } = 1.9f;
	/// <summary>Where a held body rides, ahead of the eye (metres).</summary>
	[Property] public float HoldDistance { get; set; } = 0.75f;
	[Property] public float HoldDrop { get; set; } = 0.2f;
	/// <summary>How far to the right of the eye it rides (metres: in the hand, not in the middle of the view) and how
	/// hard it is pulled there (per second).</summary>
	[Property] public float HoldSide { get; set; } = 0.16f;
	[Property] public float HoldPull { get; set; } = 16f;
	/// <summary>The grab's forgiveness round the crosshair (metres): the pick is a sphere cast of this radius.</summary>
	[Property] public float GrabRadius { get; set; } = 0.08f;
	/// <summary>The held body's GameObject (a body is reached through it: a Rigidbody can't be a field).</summary>
	[State] public GameObject HeldObject;
	[State] public int Holding;
	[State] public int Queried;
	[State] public int ToggledAt;
	[State] public int Gripped;

	protected override void OnFixedUpdate()
	{
		var effects = Scene.First<SyntyEffects>();
		var casino = Scene.First<PalmCasino>();
		bool effectsOpen = effects.IsValid() && effects.Open;
		if ( (effectsOpen && Holding == 0) || (casino.IsValid() && casino.ClaimsUse()) )
		{
			Queried = 0;
			return;
		}
		var eye = Camera.Main.WorldPosition;
		var fwd = Camera.Main.WorldRotation.Forward;
		// one toggle a press: a press that spans ticks (or a frame with two ticks) must not pick up and drop at once
		int tick = (int)Time.Tick;
		bool press = !effectsOpen && sgKeyPressed( Keys.E ) > 0.5f && tick - ToggledAt > 12;
		if ( press ) ToggledAt = tick;
		var gun = Scene.First<SyntyGun>();
		var pack = Scene.First<SyntyInventory>();
		bool grip = !effectsOpen && sgKeyDown( Keys.MouseLeft ) && !(gun.IsValid() && gun.Weapon >= 0) && !(pack.IsValid() && pack.Open);
		bool took = grip && Gripped == 0;
		Gripped = grip ? 1 : 0;
		if ( Holding != 0 )
		{
			var held = HeldObject.Rigidbody;
			if ( !grip || !HeldObject.IsValid() || !held.IsValid() ) { Holding = 0; Sound.Play2D( SyntySounds.Putdown, 0.7f, 1f ); return; }
			var target = eye + fwd * (HoldDistance / Isl.Inch) - Camera.Main.WorldRotation.Up * (HoldDrop / Isl.Inch) + Camera.Main.WorldRotation.Right * (HoldSide / Isl.Inch);
			var delta = target - held.Position;
			held.SetVelocity( delta * HoldPull, Vector3.Zero );
			return;
		}
		if ( (press || took) && Queried != 0 )
		{
			var hit = Physics.Result( 0 );
			if ( press && hit.Hit && hit.Body.IsValid() && hit.Distance * Isl.Inch <= Reach )
				foreach ( var door in Scene.All<PalmDoor>() )
					if ( door.GameObject.Id == hit.Body.GameObject.Id ) { door.Toggle(); return; }
			bool door2 = false;
			if ( hit.Hit && hit.Body.IsValid() ) foreach ( var leaf in Scene.All<PalmDoor>() ) if ( leaf.GameObject.Id == hit.Body.GameObject.Id ) door2 = true;
			if ( took && !door2 && hit.Hit && hit.Body.IsValid() && hit.Body.Mass > 0f && hit.Body.Mass <= 80f && hit.Distance * Isl.Inch <= Reach ) { HeldObject = hit.Body.GameObject; Holding = 1; Sound.Play2D( SyntySounds.Pickup, 0.7f, 1f ); }
		}
		// a sphere cast, not a thin ray: a ball near the crosshair is enough
		Physics.SphereCastAt( 0, eye, fwd, Reach / Isl.Inch, GrabRadius / Isl.Inch, Rigidbody.None );
		Queried = 1;
	}
}
