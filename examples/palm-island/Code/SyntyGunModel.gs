using static Sandbox.Gpu.Glsl;

[GlslBuiltins, Include( "synty_muzzle.glsl" )]
public static class MuzzleGl
{
	public static uint SG_NONE => 0;
	public static uint smJoint() => 0;
	public static Vector3 smLocal( uint slot, uint joint, Vector3 point ) => default;
}

/// <summary>
/// A weapon drawn in the walker's hands: the GameObject carries a Synty weapon mesh, shown while SyntyGun holds its
/// kind and put where the gun says every frame (the hold point from the eye, the recoil's and the reload's tilt).
/// The packs' weapons come in pieces that share an origin: the body, the magazine (drawn while one is fitted in the
/// inventory) and the slide (thrown back by a shot).
/// </summary>
[Title( "Synty gun model" ), Category( "Synty" ), Icon( "gps_fixed" ), Order( 24 )]
public sealed class SyntyGunModel : GpuComponent
{
	/// <summary>The inventory kind this mesh is (SyntyGun.Pistol, SyntyGun.Rifle).</summary>
	[Property] public int Weapon { get; set; } = 5;
	/// <summary>0 the body, 1 the magazine, 2 the slide, 3 what is on the muzzle (a suppressor: drawn while one is fitted).
	/// On a view model's weapon it is on the rig's own muzzle bone, wherever the rig's clips have it: Offset is from
	/// that bone then (to its right, up, along the barrel; metres).</summary>
	[Property] public int Part { get; set; } = 0;
	/// <summary>How far a shot throws the slide back (metres).</summary>
	[Property] public float SlideTravel { get; set; } = 0.03f;
	/// <summary>Turns the mesh so its barrel points along the view (degrees: pitch, yaw, roll).</summary>
	[Property] public Vector3 Turn { get; set; } = new Vector3( 0f, 0f, 0f );
	/// <summary>The mesh's own offset from the hold point (right, up, forward; metres).</summary>
	[Property] public Vector3 Offset { get; set; } = new Vector3( 0f, 0f, 0f );

	protected override void OnUpdate()
	{
		var gun = Scene.First<SyntyGun>();
		var pack = Scene.First<SyntyInventory>();
		bool shown = gun.IsValid() && gun.Weapon == Weapon && (Part != 1 || (pack.IsValid() && pack.Fitted && gun.MagOut == 0));
		// a weapon with a view model (arms and clips: SyntyViewModel) is drawn by it
		foreach ( var rig in Scene.All<SyntyViewModel>() ) { if ( rig.Weapon == Weapon && Part != 3 ) shown = false; }
		if ( Part == 3 ) shown = shown && pack.IsValid() && pack.Silenced && gun.Drawn != 0;
		GameObject.Visible = shown;
		if ( !shown ) return;
		var rot = Camera.Main.WorldRotation;
		var eye = Isl.FromSbox( Camera.Main.WorldPosition );
		var fwd = Isl.DirFromSbox( rot.Forward ).Normal;
		var right = Isl.DirFromSbox( rot.Right ).Normal;
		var up = Isl.DirFromSbox( rot.Up ).Normal;
		if ( Part == 3 )
		{
			foreach ( var rig in Scene.All<SyntyViewModel>() )
			{
				if ( rig.Weapon != Weapon ) continue;
				uint slot = sgEntitySlot( rig.GameObject.Id ), joint = MuzzleGl.smJoint();
				if ( slot == MuzzleGl.SG_NONE || joint == MuzzleGl.SG_NONE ) { GameObject.Visible = false; return; }
				// the rig, where it is put this frame (SyntyViewModel), and its muzzle bone as the rig last had it
				var loose = gun.Loose + rig.Offset;
				var swung = gun.LooseTurn;
				var rigTurn = rot * Rotation.FromYaw( swung.y ) * Rotation.FromPitch( -swung.x ) * Rotation.FromRoll( swung.z ) * Rotation.From( rig.Turn.x, rig.Turn.y, rig.Turn.z );
				var rigAt = Isl.ToSbox( eye + right * loose.x + up * loose.y + fwd * loose.z );
				var bone = MuzzleGl.smLocal( slot, joint, new Vector3( 0f, 0f, 0f ) );
				// the bone's three ways; the barrel's is the one most along the view, up the one most up it
				var along = rot.Forward;
				var over = rot.Up;
				float most = 0f, top = 0f;
				for ( int k = 0; k < 3; k++ )
				{
					var way = (rigTurn * (MuzzleGl.smLocal( slot, joint, new Vector3( k == 0 ? 1f : 0f, k == 1 ? 1f : 0f, k == 2 ? 1f : 0f ) ) - bone)).Normal;
					float ahead = Vector3.Dot( way, rot.Forward ), high = Vector3.Dot( way, rot.Up );
					if ( MathF.Abs( ahead ) > most ) { most = MathF.Abs( ahead ); along = ahead < 0f ? -way : way; }
					if ( MathF.Abs( high ) > top ) { top = MathF.Abs( high ); over = high < 0f ? -way : way; }
				}
				var aside = Vector3.Cross( along, over ).Normal;
				WorldPosition = rigAt + rigTurn * bone + (aside * -Offset.x + over * Offset.y + along * Offset.z) * (1f / Isl.Inch);
				// along the barrel, and rolled about it until its top is the bone's
				var level = Rotation.LookAt( along );
				float roll = MathF.Atan2( Vector3.Dot( Vector3.Cross( level.Up, over ), along ), Vector3.Dot( level.Up, over ) );
				WorldRotation = level * Rotation.FromRoll( -roll * 57.29578f ) * Rotation.From( Turn.x, Turn.y, Turn.z );
				return;
			}
		}
		var o = gun.ViewOffset + Offset;
		var held = rot * Rotation.FromYaw( gun.ViewYaw ) * Rotation.FromPitch( -gun.ViewPitch ) * Rotation.FromRoll( gun.ViewRoll );
		var at = eye + right * o.x + up * o.y + fwd * o.z;
		// the slide: back with the shot and home before the next, back again while a reload racks it
		float racked = gun.Reloading ? smoothstep( 0.8f, 0.86f, gun.ReloadAmount ) * (1f - smoothstep( 0.88f, 0.95f, gun.ReloadAmount )) : 0f;
		float thrown = MathF.Max( 1f - (float)((int)Time.Tick - gun.FireAt) / 5f, 0f );
		if ( Part == 2 ) at -= Isl.DirFromSbox( held.Forward ).Normal * (SlideTravel * MathF.Max( thrown, racked ));
		WorldPosition = Isl.ToSbox( at );
		WorldRotation = held * Rotation.From( Turn.x, Turn.y, Turn.z );
	}
}
