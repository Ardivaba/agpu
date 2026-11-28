/// <summary>A charge point's marker: red while its group is armed, grey when not, a flash when it goes off, then gone.</summary>
[Title( "Charge Marker" ), Category( "Demolition" ), Icon( "local_fire_department" ), Order( 30 )]
public sealed class ChargeMarker : GpuComponent
{
	[Property] public int Group { get; set; }
	[State] public int Armed;
	[State] public int Gone;
	[State] public float Flash;

	protected override void OnFixedUpdate()
	{
		var s = Scene.First<BlastSensor>();
		Armed = ( s.ArmedNow >> Group ) & 1;
		float size = Armed != 0 ? 0.5f : 0.3f;
		if ( s.FiredAt != 0 && Armed != 0 )
		{
			int turn = 0;
			for ( int g = 0; g < Group; g++ ) turn += ( s.ArmedNow >> g ) & 1;
			int since = s.Ticks - s.FiredAt - turn * s.DelayTicks;
			if ( since >= 0 )
			{
				Flash = MathF.Max( 0f, 1f - since / 8f );
				size = since < 8 ? 0.6f + since * 0.35f : 0f;
				Gone = since >= 8 ? 1 : 0;
			}
		}
		WorldScale = new Vector3( size, size, size );
	}

	[Draw]
	Color Shade( in Surface s )
	{
		if ( Gone != 0 ) Render.Discard();
		float blink = 0.6f + 0.4f * MathF.Sin( Time.Now * 6f + Group );
		var armed = new Color( 4f * blink, 0.35f * blink, 0.1f, 1 );
		var idle = new Color( 0.25f, 0.25f, 0.28f, 1 );
		var flash = new Color( 30f, 22f, 10f, 1 );
		var c = Armed != 0 ? armed : idle;
		return Flash > 0f ? Color.Lerp( c, flash, Flash ) : c;
	}
}
