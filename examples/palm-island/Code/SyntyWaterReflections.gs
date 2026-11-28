using static Sandbox.Gpu.Glsl;

/// <summary>
/// The scene in the water: a screen pass after the lamps that, on every water pixel (SyntySea's surface: a near-level
/// normal and a glossy roughness in the thin G-buffer), marches the reflected view ray through the screen's depth and,
/// where it meets a surface the screen holds, mixes that surface's lit colour in by Fresnel (the sky reflection the
/// sea drew stays where nothing is met). The palms, the tower and the yacht stand mirrored in the shallows.
/// </summary>
[Title( "Synty water reflections" ), Category( "Synty" ), Icon( "water" ), Order( 95 )]
public sealed class SyntyWaterReflections : GpuComponent
{
	[Property] public bool Active { get; set; } = true;
	/// <summary>How far the reflected ray is followed (metres).</summary>
	[Property, Range( 5f, 200f )] public float Distance { get; set; } = 80f;
	/// <summary>How strongly a met surface shows (scaled by Fresnel).</summary>
	[Property, Range( 0f, 1f )] public float Strength { get; set; } = 0.9f;
	/// <summary>A water pixel: roughness below this (the sea draws at 0.08, the sand at 0.95).</summary>
	[Property, Range( 0.05f, 0.9f )] public float WaterRoughness { get; set; } = 0.5f;
	/// <summary>Mirror the scene in the sea's surface (the scene's SyntySea, at its own Level) where a view ray crosses it
	/// before the scene; off, or with no sea in the scene, only the wet floors reflect.</summary>
	[Property] public bool Sea { get; set; } = true;
	const int Steps = 48;   // 0.15 m growing by 1.14 a step reaches 80 m

	[Draw( After = Stage.Lighting )]
	Color Reflect( in ScreenPixel px )
	{
		if ( !Active ) return px.Color;
		var fx = Scene.First<SyntyEffects>();   // the effects panel's switch (F1)
		if ( fx.IsValid() && fx.ReflectionsOff ) return px.Color;
		float depth = Scene.Color.Depth( px.Uv );
		float sceneDist = depth > 1e29f ? 1e4f : depth * Isl.Inch;
		var cam = Isl.FromSbox( Render.CameraPosition );
		Vector3 p, n, v;
		float rough, dist;
		// the sea's surface where the view ray crosses the level before the scene (SyntySea draws it as a screen pass)
		var rot = Camera.Main.WorldRotation;
		var fwd = Isl.DirFromSbox( rot.Forward ).Normal; var right = Isl.DirFromSbox( rot.Right ).Normal; var up = Isl.DirFromSbox( rot.Up ).Normal;
		float tanHalf = MathF.Tan( radians( Camera.Main.FieldOfView ) * 0.5f );
		var ray = (fwd + right * ((px.Uv.x * 2f - 1f) * tanHalf * Scene.Resolution.x / Scene.Resolution.y) + up * ((px.Uv.y * 2f - 1f) * tanHalf)).Normal;
		// the sea's own level: a scene without a SyntySea (the alley) or with its sea switched off has no water plane,
		// so a floor at y 0 is a wet floor, not a moving sea
		float tw = 1e9f, waves = .35f;
		if ( Sea && !(fx.IsValid() && fx.SeaOff) && ray.y < -1e-5f )
			foreach ( var water in Scene.All<SyntySea>() )
			{
				if ( cam.y <= water.Level ) continue;
				float waterT = (water.Level-cam.y)/ray.y;
				var at = cam + ray*waterT;
				if ( waterT < tw && water.Contains( new Vector2( at.x, at.z ) ) ) { tw = waterT; waves = water.Waves; }
			}
		if ( tw < sceneDist )
		{
			p = cam + ray * tw; v = ray; dist = tw; rough = 0.08f;
			float crest;
			n = SeaWaves.Normal( new Vector2( p.x, p.z ), Time.Now, waves * (1f - 0.85f * smoothstep( 25f, 300f, tw )), out crest );
		}
		else
		{
			if ( depth > 1e29f ) return px.Color;
			rough = Scene.Roughness.Sample( px.Uv );
			if ( rough > WaterRoughness ) return px.Color;
			n = Isl.DirFromSbox( Scene.Normal.Sample( px.Uv ) );
			if ( n.y < 0.6f ) return px.Color;
			n = n.Normal;
			p = Isl.FromSbox( Scene.Color.WorldPosition( px.Uv ) );
			v = p - cam;
			dist = v.Length;
			if ( dist < 1e-3f ) return px.Color;
			v = v / dist;
		}
		var r = reflect( v, n );
		if ( r.y <= 0.01f ) return px.Color;   // the reflected ray must rise out of the water
		float cosi = clamp( dot( n, -v ), 0.001f, 1f );
		float fres = 0.02f + 0.98f * pow( 1f - cosi, 5f );
		// the march: steps growing along the ray, each step's point projected to the screen and tested against the
		// depth there; a point behind the visible surface within a thickness is a hit
		var hitColor = Vector3.Zero;
		float hit = 0f;
		var pix = px.Uv * Scene.Resolution;
		float jitter = fract( 52.9829189f * fract( 0.06711056f * pix.x + 0.00583715f * pix.y ) + Time.Now * 0.37f );
		float t = 0.15f + 0.1f * jitter;
		for ( int i = 0; i < Steps; i++ )
		{
			var q = p + r * t;
			var uv = Render.WorldToScreen( Isl.ToSbox( q ) );
			if ( uv.x <= 0f || uv.y <= 0f || uv.x >= 1f || uv.y >= 1f ) break;
			float seen = Scene.Color.Depth( uv ) * Isl.Inch;
			float mine = (q - cam).Length;
			float behind = mine - seen;
			float thickness = 0.3f + t * 0.16f;   // at least a step, so a surface between two steps is not jumped over
			if ( behind > 0.02f && behind < thickness && Scene.Color.Depth( uv ) < 1e29f )
			{
				// the met surface must face the ray (not the far side of a thin thing) and not be water itself
				var hn = Isl.DirFromSbox( Scene.Normal.Sample( uv ) );
				if ( dot( hn, r ) < 0.2f && Scene.Roughness.Sample( uv ) > WaterRoughness )
				{
					hitColor = Scene.Color.Sample( uv ).Rgb;
					// fade at the screen's edges and with distance
					float edge = smoothstep( 0f, 0.08f, min( min( uv.x, 1f - uv.x ), min( uv.y, 1f - uv.y ) ) );
					hit = edge * (1f - smoothstep( Distance * 0.6f, Distance, t ));
				}
				break;
			}
			t *= 1.14f;
			if ( t > Distance ) break;
		}
		if ( hit <= 0f ) return px.Color;
		float w = clamp( hit * fres * Strength * 3f, 0f, 0.85f );   // the sea's own sky term is replaced by the met surface
		w *= 1f - 0.65f * clamp( (rough - 0.06f) / MathF.Max( WaterRoughness - 0.06f, 0.01f ), 0f, 1f );   // a wet floor mirrors less than the sea
		var c = mix( px.Color.Rgb, hitColor, w );
		return new Color( c.x, c.y, c.z, px.Color.a );
	}
}
