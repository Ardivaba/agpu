using static Sandbox.Gpu.Glsl;

/// <summary>
/// The walker's hand light: the Synty phone held out in view with its torch on, a spot the lamp pass shades like
/// every other lamp (shadows, the cone), toggled with L. The GameObject carries the phone mesh; this component puts
/// it at the hand every frame and tells SyntyLights where the beam starts.
/// </summary>
[Title( "Synty flashlight" ), Category( "Synty" ), Icon( "flashlight_on" ), Order( 21 )]
public sealed class SyntyFlashlight : GpuComponent
{
	[Property] public bool StartOn { get; set; } = false;
	[Property] public Color Tint { get; set; } = new Color( 1f, 0.95f, 0.85f );
	[Property, Range( 0f, 80f )] public float Intensity { get; set; } = 11f;
	[Property, Range( 1f, 80f )] public float Range { get; set; } = 30f;
	/// <summary>The cosine of the beam's outer half-angle (0.9: 26 degrees).</summary>
	[Property, Range( 0f, 1f )] public float Cone { get; set; } = 0.88f;
	/// <summary>Where the hand holds the phone: right, up and forward from the eye (metres).</summary>
	[Property] public Vector3 HandOffset { get; set; } = new Vector3( 0.3f, -0.27f, 0.46f );
	/// <summary>The phone's tilt about its right axis (degrees; positive points the torch up).</summary>
	[Property, Range( -90f, 90f )] public float Tilt { get; set; } = 12f;
	[State] public int On;
	[State] public int Started;
	/// <summary>The beam's start and direction (world metres), read by SyntyLights.</summary>
	[State] public Vector3 LampAt;
	[State] public Vector3 LampDir;

	protected override void OnFixedUpdate()
	{
		if ( Started == 0 ) { Started = 1; On = StartOn ? 1 : 0; }
		// riding a vehicle, L is its lights and the phone stays in the pocket
		var walker = Scene.First<FlatWalker>();
		if ( walker.IsValid() && walker.Mounted != 0 ) { On = 0; return; }
		if ( sgKeyPressed( Keys.L ) > 0.5f ) On = 1 - On;
	}

	protected override void OnUpdate()
	{
		var eye = Isl.FromSbox( Camera.Main.WorldPosition );
		var rot = Camera.Main.WorldRotation;
		var fwd = Isl.DirFromSbox( rot.Forward ).Normal;
		var right = Isl.DirFromSbox( rot.Right ).Normal;
		var up = Isl.DirFromSbox( rot.Up ).Normal;
		var hand = eye + right * HandOffset.x + up * HandOffset.y + fwd * HandOffset.z;
		LampAt = hand + fwd * 0.1f;
		LampDir = fwd;
		GameObject.Visible = On != 0;
		WorldPosition = Isl.ToSbox( hand );
		WorldRotation = rot * Rotation.FromPitch( Tilt );
	}
}
