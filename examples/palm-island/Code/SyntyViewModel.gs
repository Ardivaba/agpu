using static Sandbox.Gpu.Glsl;

/// <summary>
/// A first-person view model: arms holding a weapon, one skinned mesh with its own clips (the s&box first-person
/// rigs, converted by tools/sbox-cloud). The GameObject carries the mesh; this plays its clips from what
/// SyntyGun does (taken in hand, a shot, a reload, the aim) and puts the rig at the eye every frame, moved by the
/// gun's loose motion (gamejam_3's first person: the look's swing, the stride, the breath, the kick springs). A weapon
/// that has one of these is not drawn by SyntyGunModel.
/// </summary>
[Title( "Synty view model" ), Category( "Synty" ), Icon( "back_hand" ), Order( 24 )]
public sealed class SyntyViewModel : GpuComponent
{
	/// <summary>The inventory kind this rig is (SyntyGun.Pistol, SyntyGun.Rifle).</summary>
	[Property] public int Weapon { get; set; } = 4;
	/// <summary>Turns the rig so it looks along the view (degrees: pitch, yaw, roll).</summary>
	[Property] public Vector3 Turn { get; set; } = new Vector3( 0f, 180f, 0f );
	/// <summary>The rig's own offset from the eye (right, up, forward; metres).</summary>
	[Property] public Vector3 Offset { get; set; } = new Vector3( 0f, 0f, 0f );
	/// <summary>Seconds of the reload clips as authored: played faster or slower to last the gun's reload.</summary>
	[Property] public float ReloadClip { get; set; } = 2f;
	[Property] public float ReloadEmptyClip { get; set; } = 2f;
	/// <summary>How fast the deploy clip plays, and how long a shot's clip holds before the idle fades back in.</summary>
	[Property] public float DeploySpeed { get; set; } = 1.5f;
	[Property] public float DeployClip { get; set; } = 1.5f;
	[Property] public float FireHold { get; set; } = 0.3f;

	[State] public int Shown;
	[State] public int SeenShot;
	[State] public int SeenReload;
	[State] public int BusyUntil;
	[State] public int Flip;

	SkinnedModelRenderer Model => GetComponent<SkinnedModelRenderer>();

	protected override void OnFixedUpdate()
	{
		int tick = (int)Time.Tick;
		float dt = Time.Delta;
		var gun = Scene.First<SyntyGun>();
		bool shown = gun.IsValid() && gun.Weapon == Weapon;
		if ( !shown ) { Shown = 0; return; }
		if ( Shown == 0 )
		{
			Shown = 1;
			SeenShot = gun.ShotSeq;
			SeenReload = gun.ReloadFrom;
			Model.Play( "deploy", DeploySpeed, false, 0f );
			BusyUntil = tick + (int)(DeployClip / DeploySpeed / dt);
			return;
		}
		if ( gun.Reloading && gun.ReloadFrom != SeenReload )
		{
			SeenReload = gun.ReloadFrom;
			var pack = Scene.First<SyntyInventory>();
			float seconds = MathF.Max( (float)(gun.ReloadUntil - gun.ReloadFrom) * dt, 0.2f );
			if ( pack.IsValid() && pack.Rounds <= 0 ) Model.Play( "reload_empty", ReloadEmptyClip / seconds, false, 0.1f );
			else Model.Play( "reload", ReloadClip / seconds, false, 0.1f );
			BusyUntil = gun.ReloadUntil;
			return;
		}
		if ( gun.ShotSeq != SeenShot )
		{
			SeenShot = gun.ShotSeq;
			Flip = 1 - Flip;
			if ( gun.Aim > 0.5f )
			{
				if ( Flip == 0 ) Model.Play( "aim_fire", 1f, false, 0.03f );
				else Model.Play( "aim_fire2", 1f, false, 0.03f );
			}
			else if ( Flip == 0 ) Model.Play( "fire", 1f, false, 0.03f );
			else Model.Play( "fire2", 1f, false, 0.03f );
			BusyUntil = Math.Max( BusyUntil, tick + (int)(FireHold / dt) );
			return;
		}
		if ( tick < BusyUntil ) return;
		if ( gun.Aim > 0.5f ) Model.Play( "aim", 1f, true, 0.12f );
		else Model.Play( "idle", 1f, true, 0.16f );
	}

	protected override void OnUpdate()
	{
		var gun = Scene.First<SyntyGun>();
		bool shown = gun.IsValid() && gun.Weapon == Weapon;
		GameObject.Visible = shown;
		if ( !shown ) return;
		var rot = Camera.Main.WorldRotation;
		var eye = Isl.FromSbox( Camera.Main.WorldPosition );
		var fwd = Isl.DirFromSbox( rot.Forward ).Normal;
		var right = Isl.DirFromSbox( rot.Right ).Normal;
		var up = Isl.DirFromSbox( rot.Up ).Normal;
		var o = gun.Loose + Offset;
		var turn = gun.LooseTurn;
		var held = rot * Rotation.FromYaw( turn.y ) * Rotation.FromPitch( -turn.x ) * Rotation.FromRoll( turn.z );
		WorldPosition = Isl.ToSbox( eye + right * o.x + up * o.y + fwd * o.z );
		WorldRotation = held * Rotation.From( Turn.x, Turn.y, Turn.z );
	}
}
