/// <summary>
/// The resizable shoebox: six slabs (GameObjects) placed round a room of <see cref="Width"/> x <see cref="Depth"/> x
/// <see cref="Height"/> metres whose floor centre is this GameObject. Drag the sizes in the inspector and the room grows
/// while it plays. The slabs are larger than the largest room, so they overlap at the corners and the room stays shut.
/// <see cref="GrowTo"/> above 0 scales every side from 1 to that factor over <see cref="GrowSeconds"/> (a capture of the
/// reverb growing with the room).
/// </summary>
[Title( "Lab Room" ), Category( "Audio Lab" ), Icon( "crop_square" )]
public sealed class LabRoom : GpuComponent
{
	/// <summary>Metres, along s&amp;box Y (the listener's left / right).</summary>
	[Property, Range( 1.5f, 30 )] public float Width { get; set; } = 6;
	/// <summary>Metres, along s&amp;box X (ahead / behind).</summary>
	[Property, Range( 1.5f, 30 )] public float Depth { get; set; } = 8;
	[Property, Range( 1.5f, 15 )] public float Height { get; set; } = 3;
	[Property] public float Thickness { get; set; } = 0.3f;
	[Property] public float GrowTo { get; set; } = 0;
	[Property] public float GrowSeconds { get; set; } = 10;
	[Property] public GameObject Floor { get; set; }
	[Property] public GameObject Ceiling { get; set; }
	[Property] public GameObject Left { get; set; }
	[Property] public GameObject Right { get; set; }
	[Property] public GameObject Front { get; set; }
	[Property] public GameObject Back { get; set; }

	[State] public float Age;

	protected override void OnStart() { Age = 0; }

	protected override void OnFixedUpdate()
	{
		Age += Time.FixedDelta;
		float k = 1;
		if ( GrowTo > 0 ) k = MathX.Lerp( 1, GrowTo, MathX.Clamp( Age / GrowSeconds, 0, 1 ) );
		float m = 1 / 0.0254f, w = Width * k * m * 0.5f, d = Depth * k * m * 0.5f, h = Height * k * m, t = Thickness * m * 0.5f;
		var c = WorldPosition;
		var r = Rotation.Identity;
		Floor.Move( c + new Vector3( 0, 0, -t ), r );
		Ceiling.Move( c + new Vector3( 0, 0, h + t ), r );
		Left.Move( c + new Vector3( 0, w + t, h * 0.5f ), r );
		Right.Move( c + new Vector3( 0, -w - t, h * 0.5f ), r );
		Front.Move( c + new Vector3( d + t, 0, h * 0.5f ), r );
		Back.Move( c + new Vector3( -d - t, 0, h * 0.5f ), r );
	}
}
