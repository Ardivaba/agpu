using static Sandbox.Gpu.Glsl;

/// <summary>
/// The sea's buoyancy on every dynamic body: a force field run inside the physics solver (OnPhysicsBody, one thread
/// per body and substep). The part of a body's sphere under the water level lifts it against its own weight so that
/// at rest it floats with the fraction <c>Float</c> of its height under (a beach ball rides high), the water drags it
/// by its speed, and the level bobs a little with the waves so floating things rock.
/// </summary>
/// <summary>A step body's draught (Code/synty_step.glsl): a box's vertical half extent as it lies, a sphere's radius; inches.</summary>
[GlslBuiltins, Include( "synty_step.glsl" )]
public static class SyntyStep
{
	public static float sgSyntyStepDraught( uint body ) => 0;
}

[Title( "Synty buoyancy" ), Category( "Synty" ), Icon( "waves" ), Order( 40 )]
public sealed class SyntyBuoyancy : GpuComponent
{
	/// <summary>The water level (metres).</summary>
	[Property] public float Level { get; set; } = 0f;
	/// <summary>The fraction of a body's height under water at rest (0.4: it rides high).</summary>
	[Property, Range( 0.05f, 1f )] public float Float { get; set; } = 0.4f;
	/// <summary>The water's drag (a share of the velocity lost a second while submerged).</summary>
	[Property, Range( 0f, 10f )] public float Drag { get; set; } = 2.5f;
	/// <summary>The waves' bob of the level felt by floating things (metres).</summary>
	[Property, Range( 0f, 0.3f )] public float Bob { get; set; } = 0.06f;

	protected override void OnPhysicsBody( StepBody body )
	{
		if ( !body.IsDynamic ) return;
		if ( (body.Category & 32768u) != 0u ) return;   // category bit 15: a craft that floats itself (the floatplane's floats, Code/SyntyPlane.gs)
		var p = Isl.FromSbox( body.Position );
		// the draught: a box's half height as it lies (its largest half extent would float a long hull on dry sand)
		float r = MathF.Max( SyntyStep.sgSyntyStepDraught( (uint)body.Index ) * Isl.Inch, 0.05f );
		float level = Level + Bob * 0.5f * (MathF.Sin( p.x * 0.7f + Time.Now * 1.3f ) + MathF.Sin( p.z * 0.9f - Time.Now * 1.1f ));
		foreach ( var water in Scene.All<SyntySea>() )
			if ( water.Bounded && water.Contains( new Vector2( p.x, p.z ) ) ) level = MathF.Max( level, water.Level + SeaWaves.Height( new Vector2( p.x, p.z ), Time.Now, water.Waves ) );
		float sub = clamp( (level - (p.y - r)) / (2f * r), 0f, 1f );   // the share of the body under the level
		if ( sub <= 0f ) return;
		float g = 9.81f / Isl.Inch;   // the engine's units: inches
		float fraction = (body.Category & 4096u) != 0u ? .18f : (body.Category & 8192u) != 0u ? 1.3f : Float;
		var lift = Vector3.Up * (body.Mass * g * (sub / fraction));
		if ( (body.Category & 4096u) != 0u )
			lift -= Vector3.Up * (body.Mass * dot( body.Velocity, Vector3.Up ) * min( sub/fraction, 1f ) * 6f);
		var drag = body.Velocity * (-Drag * body.Mass * sub);
		body.AddForce( lift + drag );
	}
}
