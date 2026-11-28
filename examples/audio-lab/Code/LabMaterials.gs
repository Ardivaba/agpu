/// <summary>
/// Swaps what the room is made of while it plays: every <see cref="Period"/> seconds all six surfaces become the next
/// of concrete, wood and curtains (Acoustics.SetMaterial: the simulation hears it the same frame). <see cref="Fixed"/>
/// 0..2 holds one instead (the inspector's slider).
/// </summary>
[Title( "Lab Materials" ), Category( "Audio Lab" ), Icon( "texture" )]
public sealed class LabMaterials : GpuComponent
{
	[Property, Range( 1, 30 )] public float Period { get; set; } = 6;
	/// <summary>-1: cycle; 0 concrete, 1 wood, 2 curtains.</summary>
	[Property, Range( -1, 2 )] public int Fixed { get; set; } = -1;
	[Property] public GameObject Floor { get; set; }
	[Property] public GameObject Ceiling { get; set; }
	[Property] public GameObject Left { get; set; }
	[Property] public GameObject Right { get; set; }
	[Property] public GameObject Front { get; set; }
	[Property] public GameObject Back { get; set; }

	[State] public float Age;
	[State] public int Current;

	protected override void OnStart()
	{
		Age = 0;
		Current = -1;
	}

	void All( int material )
	{
		Acoustics.SetMaterial( Floor, material );
		Acoustics.SetMaterial( Ceiling, material );
		Acoustics.SetMaterial( Left, material );
		Acoustics.SetMaterial( Right, material );
		Acoustics.SetMaterial( Front, material );
		Acoustics.SetMaterial( Back, material );
	}

	protected override void OnFixedUpdate()
	{
		Age += Time.FixedDelta;
		int k = Fixed >= 0 ? Fixed : (int)MathF.Floor( Age / Period ) % 3;
		if ( k == Current ) return;
		Current = k;
		// built-in indices: 1 concrete, 5 wood, 9 curtain
		All( k == 0 ? 1 : k == 1 ? 5 : 9 );
	}
}
