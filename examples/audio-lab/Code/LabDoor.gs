/// <summary>
/// A door on a hinge, or a window that slides: opens and closes on a schedule so a capture hears both. Closed until
/// <see cref="OpenAt"/>, opening over <see cref="Swing"/> seconds, open until <see cref="CloseAt"/>, then closing; with
/// <see cref="Period"/> above 0 the whole cycle repeats. <see cref="Manual"/> holds it at <see cref="Amount"/> (0 shut,
/// 1 open) instead: what the inspector's slider sets.
/// </summary>
[Title( "Lab Door" ), Category( "Audio Lab" ), Icon( "door_front" )]
public sealed class LabDoor : GpuComponent
{
	/// <summary>The hinge's offset from the door's centre in s&amp;box axes (inches), for a hinged door; zero for a slider.</summary>
	[Property] public Vector3 Hinge { get; set; } = new Vector3( 0, 18, 0 );
	/// <summary>Degrees about the vertical when open (hinged).</summary>
	[Property, Range( -180, 180 )] public float OpenAngle { get; set; } = 95;
	/// <summary>Inches it slides when open (a window), along <see cref="SlideAxis"/>.</summary>
	[Property] public float Slide { get; set; } = 0;
	[Property] public Vector3 SlideAxis { get; set; } = new Vector3( 0, 0, 1 );
	[Property, Range( 0, 60 )] public float OpenAt { get; set; } = 4;
	[Property, Range( 0, 60 )] public float CloseAt { get; set; } = 8;
	[Property, Range( 0.05f, 5 )] public float Swing { get; set; } = 0.6f;
	[Property, Range( 0, 60 )] public float Period { get; set; } = 0;
	[Property] public bool Manual { get; set; } = false;
	[Property, Range( 0, 1 )] public float Amount { get; set; } = 0;

	[State] public Vector3 ClosedPosition;
	[State] public Rotation ClosedRotation;
	[State] public float Age;

	protected override void OnStart()
	{
		ClosedPosition = WorldPosition;
		ClosedRotation = WorldRotation;
		Age = 0;
	}

	protected override void OnFixedUpdate()
	{
		Age += Time.FixedDelta;
		float t = Age;
		if ( Period > 0 ) t = t - MathF.Floor( t / Period ) * Period;
		float open = MathX.Clamp( (t - OpenAt) / Swing, 0, 1 ) * MathX.Clamp( 1 - (t - CloseAt) / Swing, 0, 1 );
		if ( Manual ) open = Amount;
		open = MathX.SmoothStep( 0, 1, open );
		var turn = Rotation.FromYaw( OpenAngle * open );
		var hinge = ClosedPosition + ClosedRotation * Hinge;
		var centre = hinge + turn * (ClosedPosition - hinge) + SlideAxis.Normal * (Slide * open);
		WorldPosition = centre;
		WorldRotation = turn * ClosedRotation;
	}
}
