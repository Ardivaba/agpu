public sealed class OcclusionProbe : GpuComponent
{
	[State] public float Early;
	[State] public float TreeGround;
	[State] public float TreeMiddle;
	[State] public float TreeTop;
	[State] public float Downward;
	[State] public float PalmMiddle;
	[State] public float DenseGrove;
	[State] public float RockGround;
	[State] public float DeckTop;
	[State] public float BelowGround;
	[State] public float FixedDetail;
	[State] public float FlatDetail;
	[State] public float Painting;
	[State] public float OpenFurniture;
	[State] public float DrapedDetail;
	[State] public float FloatingContact;
	[State] public float Outside;
	[State] public float Empty;
	[State] public int Samples;

	protected override void OnFixedUpdate()
	{
		var up = new Vector3( 0f, 1f, 0f );
		if ( Time.Tick == 0 ) Early = CoastalOcclusion.Visibility( Vector3.Zero, up );
		if ( Time.Tick < 6 ) return;
		TreeGround = CoastalOcclusion.Visibility( Vector3.Zero, up );
		TreeMiddle = CoastalOcclusion.Visibility( new Vector3( 0f, 2f, 0f ), up );
		TreeTop = CoastalOcclusion.Visibility( new Vector3( 0f, 9f, 0f ), up );
		Downward = CoastalOcclusion.Visibility( Vector3.Zero, -up );
		PalmMiddle = CoastalOcclusion.Visibility( new Vector3( 0f, 2f, 24f ), up );
		DenseGrove = CoastalOcclusion.Visibility( new Vector3( -24f, 0f, -24f ), up );
		RockGround = CoastalOcclusion.Visibility( new Vector3( 24f, 0f, 0f ), up );
		DeckTop = CoastalOcclusion.Visibility( new Vector3( 24f, 1.8f, 0f ), up );
		BelowGround = CoastalOcclusion.Visibility( new Vector3( 0f, -2f, 0f ), up );
		FixedDetail = CoastalOcclusion.Visibility( new Vector3( 40f, 0f, 0f ), up );
		FlatDetail = CoastalOcclusion.Visibility( new Vector3( 56f, 0f, 0f ), up );
		Painting = CoastalOcclusion.Visibility( new Vector3( 72f, 0f, 0f ), up );
		OpenFurniture = CoastalOcclusion.Visibility( new Vector3( 88f, 0f, 0f ), up );
		DrapedDetail = CoastalOcclusion.Visibility( new Vector3( 104f, 0f, 0f ), up );
		FloatingContact = CoastalOcclusion.Visibility( new Vector3( 120f, 0f, 0f ), up );
		Outside = CoastalOcclusion.Visibility( new Vector3( 250f, 0f, 0f ), up );
		Empty = CoastalOcclusion.Visibility( new Vector3( 150f, 0f, 40f ), up );
		Samples++;
	}
}
