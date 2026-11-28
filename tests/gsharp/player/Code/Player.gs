using Sandbox;
using Sandbox.Gpu;

[Title( "Player" ), Category( "Player" ), Icon( "person" )]
public sealed class Player : GpuComponent
{
	[Property, Owner] public int Slot { get; set; }
	[Property] public SkinnedModelRenderer Body { get; set; }
	[Property] public Texture SkinDetail { get; set; } = "textures/skin_detail.png";

	[Property, Group( "Movement" )] public float WalkSpeed { get; set; } = 110f;
	[Property, Group( "Movement" )] public float RunSpeed { get; set; } = 260f;
	[Property, Group( "Movement" )] public float EyeHeight { get; set; } = 64f;

	[Property, Group( "Shield" )] public Color ShieldColor { get; set; } = new Color( 0.3f, 0.7f, 1f );
	[Property, Group( "Shield" )] public float ShieldRadius { get; set; } = 48f;

	[Property, Group( "Screen" ), Range( 0, 1 )] public float VignetteStrength { get; set; } = 0.6f;

	[State, Predicted] public Vector3 Velocity { get; private set; }
	[State, Predicted] public Angles EyeAngles { get; private set; }
	[State] public float Health { get; private set; } = 100f;
	[State] public float Shield { get; private set; } = 1f;
	[State] public float HitFlash { get; private set; }
	[State] public Vector3 HitDirection { get; private set; }

	[Property, Group( "Flashbang" )] public float FlashRange { get; set; } = 600f;

	[Local] float FlashTime { get; set; } = -100f;
	[Local] Vector3 FlashOrigin { get; set; }
	[Local] Vector3 PreviousPosition { get; set; }
	[Local] float FlashStrength { get; set; }

	PlayerInput Input => Players.Input( Slot );
	bool IsLocal => Slot == Players.Local;

	protected override void OnUpdate()
	{
		if ( !IsLocal ) return;

		EyeAngles += Input.LookDelta;
		EyeAngles = EyeAngles.WithPitch( EyeAngles.pitch.Clamp( -85f, 85f ) );

		Camera.Main.WorldPosition = Vector3.Lerp( PreviousPosition, WorldPosition, Time.TickAlpha ) + Vector3.Up * EyeHeight;
		Camera.Main.WorldRotation = EyeAngles.ToRotation();
	}

	protected override void OnFixedUpdate()
	{
		PreviousPosition = WorldPosition;
		var wish = Rotation.FromYaw( EyeAngles.yaw ) * Input.AnalogMove * (Input.Down( "run" ) ? RunSpeed : WalkSpeed);
		Velocity = Vector3.Lerp( Velocity, wish, 10f * Time.Delta );

		Body.Move( WorldPosition + Velocity * Time.Delta, Rotation.FromYaw( EyeAngles.yaw ) );

		var local = Body.WorldRotation.Inverse * Velocity;
		if ( local.Length < 12f ) Body.Play( "idle" );
		else Body.Play( Anim.EightWay( "walk", local ), local.Length / 90f );

		HitFlash = MathF.Max( HitFlash - Time.Delta * 3f, 0f );
		Shield = MathF.Min( Shield + Time.Delta * 0.1f, 1f );

		if ( Input.Pressed( "flashbang" ) ) ThrowFlashbang();
	}

	void ThrowFlashbang()
	{
		var at = WorldPosition + EyeAngles.Forward * 200f + Vector3.Up * EyeHeight;

		foreach ( var other in Scene.All<Player>() )
		{
			var distance = other.WorldPosition.Distance( at );
			if ( distance > FlashRange ) continue;

			other.Flashbang( at, 1f - distance / FlashRange );
		}
	}

	[Rpc( To = Rpc.Owner )]
	public void Flashbang( Vector3 at, float strength )
	{
		FlashTime = Time.Now;
		FlashOrigin = at;
		FlashStrength = strength;
	}

	[Message]
	public void Damage( float amount, Vector3 from )
	{
		var absorbed = MathF.Min( amount, Shield * 50f );
		Shield -= absorbed / 50f;
		Health -= amount - absorbed;
		HitFlash = 1f;
		HitDirection = (from - WorldPosition).Normal;
	}

	[Draw( nameof( Body ) )]
	VertexOutput BodyVertex( in SkinnedVertex v )
	{
		var facing = MathF.Max( HitDirection.Dot( v.Normal ), 0f );
		var dent = facing * HitFlash * 1.5f;
		return Render.Project( v.Position - v.Normal * dent );
	}

	[Draw( nameof( Body ) )]
	Color BodyPixel( in Surface s )
	{
		var detail = SkinDetail.Sample( s.Uv * 8f ).r;
		var lit = Lighting.Standard( s with { Albedo = s.Albedo * (0.85f + 0.3f * detail) } );
		var rim = MathF.Pow( 1f - MathF.Abs( s.Normal.Dot( s.ViewDir ) ), 4f );
		return lit + ShieldColor * rim * Shield * 0.5f + Color.Red * HitFlash * 0.6f;
	}

	[Draw]
	bool ShieldBubble( in Ray ray, ref float hitT, ref Vector3 color )
	{
		if ( Shield <= 0.01f ) return false;

		var hit = Intersect.Sphere( ray.Position, ray.Forward, WorldPosition + Vector3.Up * 36f, ShieldRadius );
		if ( !hit.Hit || hit.Near < 0 || hit.Near >= hitT ) return false;

		var fresnel = MathF.Pow( 1f - MathF.Abs( ray.Forward.Dot( hit.Normal ) ), 3f );
		var ripple = MathF.Sin( hit.Normal.Dot( HitDirection ) * 30f - Time.Now * 20f ) * HitFlash;
		color += ShieldColor.Rgb * (fresnel + ripple * 0.5f) * Shield;
		return true;
	}

	[Draw( After = Stage.Lighting )]
	Color DamageScreen( in ScreenPixel px )
	{
		if ( !IsLocal ) return px.Color;

		var hurt = 1f - Health / 100f;
		var fromCenter = px.Uv - 0.5f;
		var edge = MathX.SmoothStep( 0.3f, 1f, fromCenter.Length * 1.6f );
		var side = MathF.Max( fromCenter.Normal.Dot( Render.WorldDirToScreen( HitDirection ) ), 0f );
		var red = edge * (hurt * VignetteStrength + side * HitFlash);

		var blurred = Scene.Color.SampleBlur( px.Uv, hurt * 4f );
		var color = Color.Lerp( px.Color, blurred, hurt * 0.5f );
		return Color.Lerp( color, Color.Red, red );
	}

	[Draw( After = Stage.Lighting )]
	Color FlashScreen( in ScreenPixel px )
	{
		if ( !IsLocal ) return px.Color;

		var age = Time.Now - FlashTime;
		if ( age > 4f ) return px.Color;

		var toFlash = (FlashOrigin - Camera.Main.WorldPosition).Normal;
		var facing = MathF.Max( Camera.Main.WorldRotation.Forward.Dot( toFlash ), 0f );
		var white = FlashStrength * (0.3f + 0.7f * facing) * MathF.Exp( -age * 1.5f );

		var ghost = Scene.Color.Sample( px.Uv + (px.Uv - 0.5f) * 0.02f * white );
		var color = Color.Lerp( px.Color, ghost, 0.5f * white );
		return Color.Lerp( color, Color.White, white.Clamp( 0f, 1f ) );
	}
}
