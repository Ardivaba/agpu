using static Sandbox.Gpu.Glsl;

/// <summary>
/// Soot on a damaged craft's painted parts: the part's pixels darken and dull with its craft's damage (the craft by
/// Craft, as SyntyVehiclePart), black once it is dead. The generator puts one on every opaque piece of every craft; the
/// glass keeps its own translucent pass.
/// </summary>
[Title( "Synty vehicle soot" ), Category( "Synty" ), Icon( "whatshot" ), Order( 26 )]
public sealed class SyntyVehicleSoot : GpuComponent
{
	[Property] public int Vehicle { get; set; } = 1;
	[Property] public int Craft { get; set; } = 0;
	[Local] public float Soot;

	protected override void OnUpdate()
	{
		float soot = 0f;
		if ( Craft == 0 ) { foreach ( var v in Scene.All<SyntyVehicle>() ) if ( v.Id == Vehicle ) { soot = v.Dead != 0 ? 1f : clamp( v.Damage / v.MaxHealth, 0f, 1f ); break; } }
		else if ( Craft == 1 ) { foreach ( var j in Scene.All<SyntyJetSki>() ) if ( j.Id == Vehicle ) { soot = j.Dead != 0 ? 1f : clamp( j.Damage / j.MaxHealth, 0f, 1f ); break; } }
		else if ( Craft == 2 ) { foreach ( var b in Scene.All<SyntyBoat>() ) if ( b.Id == Vehicle ) { soot = b.Dead != 0 ? 1f : clamp( b.Damage / b.MaxHealth, 0f, 1f ); break; } }
		else if ( Craft == 3 ) { foreach ( var bk in Scene.All<SyntyBike>() ) if ( bk.Id == Vehicle ) { soot = bk.Dead != 0 ? 1f : clamp( bk.Damage / bk.MaxHealth, 0f, 1f ); break; } }
		else if ( Craft == 4 ) { foreach ( var h in Scene.All<SyntyHeli>() ) if ( h.Id == Vehicle ) { soot = h.Dead != 0 ? 1f : clamp( h.Damage / h.MaxHealth, 0f, 1f ); break; } }
		else if ( Craft == 5 ) { foreach ( var pl in Scene.All<SyntyPlane>() ) if ( pl.Id == Vehicle ) { soot = pl.Dead != 0 ? 1f : clamp( pl.Damage / pl.MaxHealth, 0f, 1f ); break; } }
		else if ( Craft == 7 ) { foreach ( var jt in Scene.All<SyntyJet>() ) if ( jt.Id == Vehicle ) { soot = jt.Dead != 0 ? 1f : clamp( jt.Damage / jt.MaxHealth, 0f, 1f ); break; } }
		else { foreach ( var tk in Scene.All<SyntyTank>() ) if ( tk.Id == Vehicle ) { soot = tk.Dead != 0 ? 1f : clamp( tk.Damage / tk.MaxHealth, 0f, 1f ); break; } }
		Soot = soot;
	}

	[Draw]
	Color Shade( in Surface s )
	{
		if ( Render.IsDepthPass ) return Color.White;
		if ( Soot <= 0.001f ) return Lighting.Standard( s );
		float dark = mix( 1f, 0.18f, Soot * Soot );
		return Lighting.Standard( s with { Albedo = s.Albedo * dark, Roughness = mix( s.Roughness, 0.95f, Soot ), Metalness = s.Metalness * (1f - Soot) } );
	}
}
