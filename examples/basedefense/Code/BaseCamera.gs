using static Sandbox.Gpu.Glsl;

[Title( "Base camera" ), Category( "Base Defense" ), Icon( "videocam" ), Order( 10 )]
public sealed class BaseCamera : GpuComponent
{
	[Property] public float FieldOfView { get; set; } = 30f;
	[Property, Range( 20f, 80f )] public float Pitch { get; set; } = 48f;
	[Property] public float Yaw { get; set; } = 45f;
	[Property] public float Nearest { get; set; } = 14f;
	[Property] public float Farthest { get; set; } = 78f;
	[Property] public float StartDistance { get; set; } = 52f;
	[Property] public float Lift { get; set; }
	[Property] public float Reach { get; set; } = 30f;
	[Property] public float PanSpeed { get; set; } = 0.75f;
	[Property] public float ZoomStep { get; set; } = 0.14f;
	[Property] public float Ease { get; set; } = 9f;

	[Local] public bool Started;
	[Local] public Vector2 Aim;
	[Local] public Vector2 Focus;
	[Local] public float Wanted;
	[Local] public float Distance;
	[Local] public float Spin;

	[Glsl( "sgUiF_(SG_UI_WHEEL)" )] static float Wheel() => 0f;
	float Key( int code ) => sgKeyDown( code ) ? 1f : 0f;

	protected override void OnUpdate()
	{
		Ui.Begin();
		float wheel = Wheel();
		Ui.End();
		if ( !Started ) { Started = true; Wanted = StartDistance; Distance = StartDistance; }
		var menu = Scene.First<Menu>();
		bool cover = menu.IsValid() && menu.State == Menu.Title;
		if ( cover ) Spin += 5f * min( Time.Delta, 0.05f );
		else { Spin -= 360f * floor( (Spin + 180f) / 360f ); Spin *= exp( -3f * min( Time.Delta, 0.05f ) ); }
		float yaw = radians( Yaw + Spin );
		var ahead = new Vector2( -sin( yaw ), -cos( yaw ) );
		var side = new Vector2( cos( yaw ), -sin( yaw ) );
		float dt = min( Time.Delta, 0.05f );
		var fx = Scene.First<SyntyEffects>();
		if ( !(fx.IsValid() && fx.Open) )
		{
			var move = new Vector2( Key( 68 ) - Key( 65 ) + Key( 39 ) - Key( 37 ), Key( 83 ) - Key( 87 ) + Key( 40 ) - Key( 38 ) );
			if ( move.Length > 1f ) move = move.Normal;
			float fast = sgKeyDown( 16 ) ? 2f : 1f;
			Aim += (side * move.x - ahead * move.y) * (Wanted * PanSpeed * fast * dt);
			if ( Aim.Length > Reach ) Aim = Aim.Normal * Reach;
			Wanted = clamp( Wanted * exp( -wheel * ZoomStep ), Nearest, Farthest );
		}
		float k = 1f - exp( -Ease * dt );
		Focus = mix( Focus, Aim, k );
		Distance = mix( Distance, Wanted, k );
		float pitch = radians( Pitch );
		var forward = new Vector3( ahead.x * cos( pitch ), -sin( pitch ), ahead.y * cos( pitch ) );
		var eye = new Vector3( Focus.x, Lift, Focus.y ) - forward * Distance;
		var fort = Scene.First<Stronghold>();
		var blasts = Scene.First<Ordnance>();
		float shake = Profile.On( Profile.Shaking ) ? max( fort.IsValid() ? fort.Shake : 0f, blasts.IsValid() ? blasts.Shake : 0f ) : 0f;
		if ( shake > 0f )
		{
			float t = Time.Now * 61f;
			eye += new Vector3( sin( t * 1.3f ), sin( t * 1.9f + 1f ), sin( t * 1.6f + 2f ) ) * (shake * shake * Distance * 0.0022f);
		}
		Camera.Set( Isl.ToSbox( eye ), Rotation.LookAt( normalize( Isl.DirToSbox( forward ) ) ), FieldOfView, 0.5f, 4e10f );
	}
}
