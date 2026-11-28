using static Sandbox.Gpu.Glsl;

/// <summary>How the interface moves: springs for what follows the pointer, short ease-outs for what arrives, and nothing but fades when motion is switched off.</summary>
public static class Motion
{
	public static bool Still()
	{
		var fx = Scene.First<SyntyEffects>();
		return fx.IsValid() && fx.UiMotionOff;
	}
	public static Vector2 Spring( Vector2 state, float target, float dt )
	{
		if ( Still() ) return new Vector2( target, 0f );
		float push = state.y + (430f * (target - state.x) - 26f * state.y) * dt;
		return new Vector2( state.x + push * dt, push );
	}
	public static Vector2 Glide( Vector2 state, float target, float dt )
	{
		if ( Still() ) return new Vector2( target, 0f );
		float push = state.y + (520f * (target - state.x) - 44f * state.y) * dt;
		return new Vector2( state.x + push * dt, push );
	}
	public static float Out( float t ) { float u = 1f - clamp( t, 0f, 1f ); return 1f - u * u * u * u; }
	public static float In( float t ) { float u = clamp( t, 0f, 1f ); return u * u * u; }
	public static float Fade( float t ) => clamp( t, 0f, 1f );
	public static float Squeeze( float since ) => since < 0f || since > 0.16f ? 1f : since < 0.06f ? 1f - 0.03f * Out( since / 0.06f ) : 0.97f + 0.03f * Out( (since - 0.06f) / 0.1f );
	public static float Shake( float since ) => since < 0f || since > 0.5f || Still() ? 0f : 9f * sin( since * 58f ) * exp( -since * 9f );
	public static float Back( float t ) { if ( Still() ) return t > 0f ? 1f : 0f; float u = clamp( t, 0f, 1f ) - 1f; return 1f + u * u * (2.6f * u + 1.6f); }
	public static float Pop( float since, float much ) => since < 0f || since > 0.7f || Still() ? 1f : 1f + much * exp( -since * 8f ) * cos( since * 19f );
	public static float Slam( float t ) => Still() ? 1f : 1f + 0.9f * (1f - Out( t ));
	public static float Slide( float t, float far ) => Still() ? 0f : far * (1f - Out( t ));
	public static float Bob( float clock, float much ) => Still() ? 0f : much * sin( clock * 5.2f );
	/// <summary>A heart's two thumps, 1 at each and falling away after: beats is how many have passed (its fraction is where in one it is).</summary>
	public static float Heart( float beats )
	{
		float p = fract( beats );
		return max( exp( -p * 9f ), p > 0.26f ? 0.75f * exp( -(p - 0.26f) * 9f ) : 0f );
	}
	/// <summary>A light with a loose wire: on or off, changing some twenty times a second, on for `lit` of the time.</summary>
	public static bool Flick( float clock, float lit, uint which ) => Random.Float( Random.Hash( (uint)(clock * 21f), which ) ) < lit;
}
