using static Sandbox.Gpu.Glsl;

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
		float push = state.y + (430f * (target - state.x) - 28f * state.y) * dt;
		return new Vector2( state.x + push * dt, push );
	}
	public static Vector2 Glide( Vector2 state, float target, float dt )
	{
		if ( Still() ) return new Vector2( target, 0f );
		float push = state.y + (520f * (target - state.x) - 44f * state.y) * dt;
		return new Vector2( state.x + push * dt, push );
	}
	public static float Out( float t ) { float u = 1f - clamp( t, 0f, 1f ); return 1f - u * u * u * u; }
	public static float Squeeze( float since ) => since < 0f || since > 0.16f ? 1f : since < 0.06f ? 1f - 0.03f * Out( since / 0.06f ) : 0.97f + 0.03f * Out( (since - 0.06f) / 0.1f );
	public static float Press( float since ) => since < 0f || since > 0.5f || Still() ? 1f : 1f - 0.06f * exp( -since * 13f ) * cos( since * 22f );
	public static float Cap( float since ) => since < 0f || since > 0.5f || Still() ? 1f : 1f - 0.22f * exp( -since * 13f ) * cos( since * 22f );
	public static float Shake( float since ) => since < 0f || since > 0.5f || Still() ? 0f : 9f * sin( since * 58f ) * exp( -since * 9f );
	public static float Back( float t ) { if ( Still() ) return t > 0f ? 1f : 0f; float u = clamp( t, 0f, 1f ) - 1f; return 1f + u * u * (2.6f * u + 1.6f); }
	public static float Pop( float since, float much ) => since < 0f || since > 0.7f || Still() ? 1f : 1f + much * exp( -since * 8f ) * cos( since * 19f );
}
