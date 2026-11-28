using static Sandbox.Gpu.Glsl;

/// <summary>
/// The walker's condition: health (blasts and falls take it, a syringe gives it back over a few seconds), stamina
/// (running spends it, faster under a load; winded at none until a quarter is back), water and food (they run down
/// with time, a soda and a can restore them; with either empty the health goes). At no health the walker is back at
/// its start, whole. The inventory's items act through the messages; SyntyHud draws the four.
/// </summary>
[Title( "Synty vitals" ), Category( "Synty" ), Icon( "favorite" ), Order( 25 )]
public sealed class SyntyVitals : GpuComponent
{
	/// <summary>Seconds a full water and a full food last at rest.</summary>
	[Property] public float WaterSeconds { get; set; } = 1500f;
	[Property] public float FoodSeconds { get; set; } = 2700f;
	[Property] public float RunCost { get; set; } = 9f;
	[Property] public float Recovery { get; set; } = 12f;
	/// <summary>Health a syringe gives back a second.</summary>
	[Property] public float HealRate { get; set; } = 14f;
	/// <summary>The fall speed that starts to hurt (m/s) and the health a m/s over it costs.</summary>
	[Property] public float SafeFall { get; set; } = 9f;
	[Property] public float FallHurt { get; set; } = 7f;

	[State] public float Health = 100f;
	[State] public float Stamina = 100f;
	[State] public float Water = 100f;
	[State] public float Food = 100f;
	[State] public float Healing;
	[State] public int Winded;
	[State] public float Flash;
	[State] public int Deaths;
	[State] public float FallSpeed;
	[State] public int WasGrounded = 1;

	[Message]
	public void Hurt( float amount )
	{
		Health -= amount;
		Flash = MathF.Min( Flash + 0.35f + amount * 0.02f, 1f );
	}

	[Message]
	public void Heal( float amount ) { Healing += amount; }

	[Message]
	public void Drink( float amount ) { Water = MathF.Min( Water + amount, 100f ); }

	[Message]
	public void Eat( float amount ) { Food = MathF.Min( Food + amount, 100f ); }

	protected override void OnFixedUpdate()
	{
		float dt = Time.Delta;
		var walker = Scene.First<FlatWalker>();
		if ( !walker.IsValid() ) return;
		var pack = Scene.First<SyntyInventory>();
		Flash *= MathF.Exp( -2.2f * dt );
		bool afoot = walker.Mounted == 0;
		float load = pack.IsValid() ? Math.Clamp( (pack.Weight - SyntyInventory.LightLoad) / (SyntyInventory.FullLoad - SyntyInventory.LightLoad), 0f, 1f ) : 0f;
		float pace = new Vector2( walker.Velocity.x, walker.Velocity.z ).Length;
		bool running = afoot && walker.Grounded != 0 && sgKeyDown( Keys.Shift ) && pace > walker.WalkSpeed * 1.05f;

		if ( running ) Stamina -= RunCost * (1f + load) * dt;
		else Stamina += Recovery * (Water > 20f && Food > 20f ? 1f : 0.45f) * dt;
		Stamina = Math.Clamp( Stamina, 0f, 100f );
		if ( Stamina <= 0f ) Winded = 1;
		else if ( Stamina > 25f ) Winded = 0;

		Water = MathF.Max( Water - 100f / WaterSeconds * (running ? 2.5f : 1f) * dt, 0f );
		Food = MathF.Max( Food - 100f / FoodSeconds * dt, 0f );
		if ( Water <= 0f || Food <= 0f ) Health -= 0.4f * dt;

		float given = MathF.Min( Healing, HealRate * dt );
		Healing -= given;
		Health = MathF.Min( Health + given, 100f );

		if ( afoot && walker.Grounded != 0 && WasGrounded == 0 && FallSpeed > SafeFall ) Hurt( (FallSpeed - SafeFall) * FallHurt );
		WasGrounded = afoot ? walker.Grounded : 1;
		FallSpeed = afoot && walker.Grounded == 0 ? MathF.Max( -walker.Velocity.y, 0f ) : 0f;

		if ( Health > 0f ) return;
		Deaths++;
		Health = 100f; Stamina = 100f; Water = 100f; Food = 100f; Healing = 0f; Winded = 0; Flash = 1f;
		if ( afoot ) walker.Respawn();
	}
}
