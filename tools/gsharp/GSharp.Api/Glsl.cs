// GLSL builtins and the sgpu GLSL API under their own names (generated once by a script; edit freely).
using Sandbox;

namespace Sandbox.Gpu
{
	/// <summary>
	/// Raw GLSL: builtins and the A&amp;GPU GLSL API under their own names (<c>using static Sandbox.Gpu.Glsl;</c>).
	/// Every member maps to the GLSL function or variable of the same name.
	/// </summary>
	[GlslBuiltins]
	public static class Glsl
	{
		[Glsl( "SG_NONE" )] public const uint SG_NONE = 0xFFFFFFFF;
		[Glsl( "SG_BODY_STATIC" )] public const int SG_BODY_STATIC = 0;
		[Glsl( "SG_BODY_KINEMATIC" )] public const int SG_BODY_KINEMATIC = 1;
		[Glsl( "SG_BODY_DYNAMIC" )] public const int SG_BODY_DYNAMIC = 2;

		// Screen derivatives for pixel draw methods.
		[Glsl( "sgDfdx({0})" )] public static float dFdx( float x ) => default;
		[Glsl( "sgDfdx({0})" )] public static Vector2 dFdx( Vector2 x ) => default;
		[Glsl( "sgDfdx({0})" )] public static Vector3 dFdx( Vector3 x ) => default;
		[Glsl( "sgDfdx({0})" )] public static Vector4 dFdx( Vector4 x ) => default;
		[Glsl( "sgDfdy({0})" )] public static float dFdy( float x ) => default;
		[Glsl( "sgDfdy({0})" )] public static Vector2 dFdy( Vector2 x ) => default;
		[Glsl( "sgDfdy({0})" )] public static Vector3 dFdy( Vector3 x ) => default;
		[Glsl( "sgDfdy({0})" )] public static Vector4 dFdy( Vector4 x ) => default;
		[Glsl( "sgFwidth({0})" )] public static float fwidth( float x ) => default;
		[Glsl( "sgFwidth({0})" )] public static Vector2 fwidth( Vector2 x ) => default;
		[Glsl( "sgFwidth({0})" )] public static Vector3 fwidth( Vector3 x ) => default;
		[Glsl( "sgFwidth({0})" )] public static Vector4 fwidth( Vector4 x ) => default;

		public static float radians( float x ) => default;
		public static Vector2 radians( Vector2 x ) => default;
		public static Vector3 radians( Vector3 x ) => default;
		public static Vector4 radians( Vector4 x ) => default;
		public static float degrees( float x ) => default;
		public static Vector2 degrees( Vector2 x ) => default;
		public static Vector3 degrees( Vector3 x ) => default;
		public static Vector4 degrees( Vector4 x ) => default;
		public static float sin( float x ) => default;
		public static Vector2 sin( Vector2 x ) => default;
		public static Vector3 sin( Vector3 x ) => default;
		public static Vector4 sin( Vector4 x ) => default;
		public static float cos( float x ) => default;
		public static Vector2 cos( Vector2 x ) => default;
		public static Vector3 cos( Vector3 x ) => default;
		public static Vector4 cos( Vector4 x ) => default;
		public static float tan( float x ) => default;
		public static Vector2 tan( Vector2 x ) => default;
		public static Vector3 tan( Vector3 x ) => default;
		public static Vector4 tan( Vector4 x ) => default;
		public static float asin( float x ) => default;
		public static Vector2 asin( Vector2 x ) => default;
		public static Vector3 asin( Vector3 x ) => default;
		public static Vector4 asin( Vector4 x ) => default;
		public static float acos( float x ) => default;
		public static Vector2 acos( Vector2 x ) => default;
		public static Vector3 acos( Vector3 x ) => default;
		public static Vector4 acos( Vector4 x ) => default;
		public static float atan( float x ) => default;
		public static Vector2 atan( Vector2 x ) => default;
		public static Vector3 atan( Vector3 x ) => default;
		public static Vector4 atan( Vector4 x ) => default;
		public static float sinh( float x ) => default;
		public static Vector2 sinh( Vector2 x ) => default;
		public static Vector3 sinh( Vector3 x ) => default;
		public static Vector4 sinh( Vector4 x ) => default;
		public static float cosh( float x ) => default;
		public static Vector2 cosh( Vector2 x ) => default;
		public static Vector3 cosh( Vector3 x ) => default;
		public static Vector4 cosh( Vector4 x ) => default;
		public static float tanh( float x ) => default;
		public static Vector2 tanh( Vector2 x ) => default;
		public static Vector3 tanh( Vector3 x ) => default;
		public static Vector4 tanh( Vector4 x ) => default;
		public static float exp( float x ) => default;
		public static Vector2 exp( Vector2 x ) => default;
		public static Vector3 exp( Vector3 x ) => default;
		public static Vector4 exp( Vector4 x ) => default;
		public static float log( float x ) => default;
		public static Vector2 log( Vector2 x ) => default;
		public static Vector3 log( Vector3 x ) => default;
		public static Vector4 log( Vector4 x ) => default;
		public static float exp2( float x ) => default;
		public static Vector2 exp2( Vector2 x ) => default;
		public static Vector3 exp2( Vector3 x ) => default;
		public static Vector4 exp2( Vector4 x ) => default;
		public static float log2( float x ) => default;
		public static Vector2 log2( Vector2 x ) => default;
		public static Vector3 log2( Vector3 x ) => default;
		public static Vector4 log2( Vector4 x ) => default;
		public static float sqrt( float x ) => default;
		public static Vector2 sqrt( Vector2 x ) => default;
		public static Vector3 sqrt( Vector3 x ) => default;
		public static Vector4 sqrt( Vector4 x ) => default;
		public static float inversesqrt( float x ) => default;
		public static Vector2 inversesqrt( Vector2 x ) => default;
		public static Vector3 inversesqrt( Vector3 x ) => default;
		public static Vector4 inversesqrt( Vector4 x ) => default;
		public static float abs( float x ) => default;
		public static Vector2 abs( Vector2 x ) => default;
		public static Vector3 abs( Vector3 x ) => default;
		public static Vector4 abs( Vector4 x ) => default;
		public static float sign( float x ) => default;
		public static Vector2 sign( Vector2 x ) => default;
		public static Vector3 sign( Vector3 x ) => default;
		public static Vector4 sign( Vector4 x ) => default;
		public static float floor( float x ) => default;
		public static Vector2 floor( Vector2 x ) => default;
		public static Vector3 floor( Vector3 x ) => default;
		public static Vector4 floor( Vector4 x ) => default;
		public static float ceil( float x ) => default;
		public static Vector2 ceil( Vector2 x ) => default;
		public static Vector3 ceil( Vector3 x ) => default;
		public static Vector4 ceil( Vector4 x ) => default;
		public static float trunc( float x ) => default;
		public static Vector2 trunc( Vector2 x ) => default;
		public static Vector3 trunc( Vector3 x ) => default;
		public static Vector4 trunc( Vector4 x ) => default;
		public static float round( float x ) => default;
		public static Vector2 round( Vector2 x ) => default;
		public static Vector3 round( Vector3 x ) => default;
		public static Vector4 round( Vector4 x ) => default;
		public static float roundEven( float x ) => default;
		public static Vector2 roundEven( Vector2 x ) => default;
		public static Vector3 roundEven( Vector3 x ) => default;
		public static Vector4 roundEven( Vector4 x ) => default;
		public static float fract( float x ) => default;
		public static Vector2 fract( Vector2 x ) => default;
		public static Vector3 fract( Vector3 x ) => default;
		public static Vector4 fract( Vector4 x ) => default;
		public static Vector2 normalize( Vector2 x ) => default;
		public static Vector3 normalize( Vector3 x ) => default;
		public static Vector4 normalize( Vector4 x ) => default;
		public static float atan( float a, float b ) => default;
		public static Vector2 atan( Vector2 a, Vector2 b ) => default;
		public static Vector3 atan( Vector3 a, Vector3 b ) => default;
		public static Vector4 atan( Vector4 a, Vector4 b ) => default;
		public static float pow( float a, float b ) => default;
		public static Vector2 pow( Vector2 a, Vector2 b ) => default;
		public static Vector3 pow( Vector3 a, Vector3 b ) => default;
		public static Vector4 pow( Vector4 a, Vector4 b ) => default;
		public static float mod( float a, float b ) => default;
		public static Vector2 mod( Vector2 a, Vector2 b ) => default;
		public static Vector3 mod( Vector3 a, Vector3 b ) => default;
		public static Vector4 mod( Vector4 a, Vector4 b ) => default;
		public static float min( float a, float b ) => default;
		public static Vector2 min( Vector2 a, Vector2 b ) => default;
		public static Vector3 min( Vector3 a, Vector3 b ) => default;
		public static Vector4 min( Vector4 a, Vector4 b ) => default;
		public static float max( float a, float b ) => default;
		public static Vector2 max( Vector2 a, Vector2 b ) => default;
		public static Vector3 max( Vector3 a, Vector3 b ) => default;
		public static Vector4 max( Vector4 a, Vector4 b ) => default;
		public static float step( float a, float b ) => default;
		public static Vector2 step( Vector2 a, Vector2 b ) => default;
		public static Vector3 step( Vector3 a, Vector3 b ) => default;
		public static Vector4 step( Vector4 a, Vector4 b ) => default;
		public static Vector2 mod( Vector2 a, float b ) => default;
		public static Vector3 mod( Vector3 a, float b ) => default;
		public static Vector4 mod( Vector4 a, float b ) => default;
		public static Vector2 min( Vector2 a, float b ) => default;
		public static Vector3 min( Vector3 a, float b ) => default;
		public static Vector4 min( Vector4 a, float b ) => default;
		public static Vector2 max( Vector2 a, float b ) => default;
		public static Vector3 max( Vector3 a, float b ) => default;
		public static Vector4 max( Vector4 a, float b ) => default;
		public static Vector2 step( float edge, Vector2 x ) => default;
		public static Vector3 step( float edge, Vector3 x ) => default;
		public static Vector4 step( float edge, Vector4 x ) => default;
		public static float clamp( float x, float lo, float hi ) => default;
		public static Vector2 clamp( Vector2 x, Vector2 lo, Vector2 hi ) => default;
		public static Vector3 clamp( Vector3 x, Vector3 lo, Vector3 hi ) => default;
		public static Vector4 clamp( Vector4 x, Vector4 lo, Vector4 hi ) => default;
		public static Vector2 clamp( Vector2 x, float lo, float hi ) => default;
		public static Vector3 clamp( Vector3 x, float lo, float hi ) => default;
		public static Vector4 clamp( Vector4 x, float lo, float hi ) => default;
		public static float mix( float a, float b, float t ) => default;
		public static Vector2 mix( Vector2 a, Vector2 b, Vector2 t ) => default;
		public static Vector3 mix( Vector3 a, Vector3 b, Vector3 t ) => default;
		public static Vector4 mix( Vector4 a, Vector4 b, Vector4 t ) => default;
		public static Vector2 mix( Vector2 a, Vector2 b, float t ) => default;
		public static Vector3 mix( Vector3 a, Vector3 b, float t ) => default;
		public static Vector4 mix( Vector4 a, Vector4 b, float t ) => default;
		public static float smoothstep( float e0, float e1, float x ) => default;
		public static Vector2 smoothstep( Vector2 e0, Vector2 e1, Vector2 x ) => default;
		public static Vector3 smoothstep( Vector3 e0, Vector3 e1, Vector3 x ) => default;
		public static Vector4 smoothstep( Vector4 e0, Vector4 e1, Vector4 x ) => default;
		public static Vector2 smoothstep( float e0, float e1, Vector2 x ) => default;
		public static Vector3 smoothstep( float e0, float e1, Vector3 x ) => default;
		public static Vector4 smoothstep( float e0, float e1, Vector4 x ) => default;
		public static float length( float x ) => default;
		public static float distance( float a, float b ) => default;
		public static float dot( float a, float b ) => default;
		public static float reflect( float i, float n ) => default;
		public static float refract( float i, float n, float eta ) => default;
		public static float faceforward( float n, float i, float nref ) => default;
		public static float fma( float a, float b, float c ) => default;
		public static float length( Vector2 x ) => default;
		public static float distance( Vector2 a, Vector2 b ) => default;
		public static float dot( Vector2 a, Vector2 b ) => default;
		public static Vector2 reflect( Vector2 i, Vector2 n ) => default;
		public static Vector2 refract( Vector2 i, Vector2 n, float eta ) => default;
		public static Vector2 faceforward( Vector2 n, Vector2 i, Vector2 nref ) => default;
		public static Vector2 fma( Vector2 a, Vector2 b, Vector2 c ) => default;
		public static float length( Vector3 x ) => default;
		public static float distance( Vector3 a, Vector3 b ) => default;
		public static float dot( Vector3 a, Vector3 b ) => default;
		public static Vector3 reflect( Vector3 i, Vector3 n ) => default;
		public static Vector3 refract( Vector3 i, Vector3 n, float eta ) => default;
		public static Vector3 faceforward( Vector3 n, Vector3 i, Vector3 nref ) => default;
		public static Vector3 fma( Vector3 a, Vector3 b, Vector3 c ) => default;
		public static float length( Vector4 x ) => default;
		public static float distance( Vector4 a, Vector4 b ) => default;
		public static float dot( Vector4 a, Vector4 b ) => default;
		public static Vector4 reflect( Vector4 i, Vector4 n ) => default;
		public static Vector4 refract( Vector4 i, Vector4 n, float eta ) => default;
		public static Vector4 faceforward( Vector4 n, Vector4 i, Vector4 nref ) => default;
		public static Vector4 fma( Vector4 a, Vector4 b, Vector4 c ) => default;
		public static Vector3 cross( Vector3 a, Vector3 b ) => default;
		public static int abs( int x ) => default;
		public static int sign( int x ) => default;
		public static int min( int a, int b ) => default;
		public static uint min( uint a, uint b ) => default;
		public static int max( int a, int b ) => default;
		public static uint max( uint a, uint b ) => default;
		public static int clamp( int x, int lo, int hi ) => default;
		public static uint clamp( uint x, uint lo, uint hi ) => default;
		public static uint floatBitsToUint( float x ) => default;
		public static int floatBitsToInt( float x ) => default;
		public static float uintBitsToFloat( uint x ) => default;
		public static float intBitsToFloat( int x ) => default;
		public static bool isnan( float x ) => default;
		public static bool isinf( float x ) => default;

		public static float sgKey( int code ) => default;
		public static float sgKeyPressed( int code ) => default;
		public static float sgKeyToggled( int code ) => default;
		public static bool sgKeyDown( int code ) => default;
		public static float sgPlayerKey( int player, int code ) => default;
		public static float sgPlayerKeyPressed( int player, int code ) => default;
		public static float sgPlayerKeyToggled( int player, int code ) => default;
		public static SgInput sgInput( int player ) => default;
		public static int sgPlayerCount() => default;
		public static bool sgIsTick() => default;
		public static void sgSound2D( int id, float volume, float pitch ) { }
		public static void sgSound( int id, Vector3 listenerPos, float volume, float pitch ) { }
		public static void sgEmit( uint type, uint a, uint b, uint c, Vector4 data ) { }
		public static void sgLog( uint a, uint b, Vector4 data ) { }
		public static uint sgStateU( int i ) => default;
		public static int sgStateI( int i ) => default;
		public static float sgStateF( int i ) => default;
		public static Vector2 sgStateV2( int i ) => default;
		public static Vector3 sgStateV3( int i ) => default;
		public static Vector4 sgStateV4( int i ) => default;
		public static void sgSetU( int i, uint v ) { }
		public static void sgSetI( int i, int v ) { }
		public static void sgSetF( int i, float v ) { }
		public static void sgSetV2( int i, Vector2 v ) { }
		public static void sgSetV3( int i, Vector3 v ) { }
		public static void sgSetV4( int i, Vector4 v ) { }
		public static Rotation sgRotationAxisAngle( Vector3 axis, float degrees ) => default;
		public static Vector3 sgRotate( Rotation q, Vector3 v ) => default;
		public static Rotation sgRotationMul( Rotation a, Rotation b ) => default;
		public static Vector3 sgForward( Rotation q ) => default;
		public static Vector3 sgLeft( Rotation q ) => default;
		public static Vector3 sgUp( Rotation q ) => default;
		public static Rotation sgRotationLookAt( Vector3 dir ) => default;
		public static uint sgEntitySlot( uint entity ) => default;
		public static bool sgEntityExists( uint entity ) => default;
		public static Vector3 sgEntityPosition( uint entity ) => default;
		public static Rotation sgEntityRotation( uint entity ) => default;
		public static Vector3 sgEntityScale( uint entity ) => default;
		public static void sgSetEntityPosition( uint entity, Vector3 p ) { }
		public static void sgSetEntityRotation( uint entity, Rotation q ) { }
		public static void sgSetEntityVisible( uint entity, bool visible ) { }
		public static uint sgEntityBody( uint entity ) => default;
		public static void sgSetCameraSbox( Vector3 eye, Rotation rot, float fovDeg, float znear, float zfar ) { }
		public static void sgAnimPlay( uint slot, uint clip, float speed, bool loop, float fadeSeconds ) { }
		public static uint sgAnimClip( uint slot ) => default;
		public static bool sgAnimPlaying( uint slot ) => default;
		public static void sgAnimStop( uint slot ) { }
		public static float sgClipDuration( uint clip ) => default;
		public static uint sgRagdollStartSbox( uint slot, Vector3 impulse ) => default;
		public static uint sgRagdollStop( uint slot, float fadeSeconds ) => default;
		public static int sgBodyType( uint body ) => default;
		public static Vector3 sgBodyPositionSbox( uint body ) => default;
		public static Rotation sgBodyRotationSbox( uint body ) => default;
		public static Vector3 sgBodyVelocitySbox( uint body ) => default;
		public static uint sgSetTransformSbox( uint body, Vector3 pos, Rotation rot ) => default;
		public static uint sgSetVelocitySbox( uint body, Vector3 lin, Vector3 ang ) => default;
		public static uint sgSetKinematicTargetSbox( uint body, Vector3 pos, Rotation rot ) => default;
		public static uint sgApplyImpulseSbox( uint body, Vector3 impulse ) => default;
		public static uint sgWakeBody( uint body ) => default;
		public static uint sgRaycastAtSbox( uint slot, Vector3 origin, Vector3 dir, float maxDist, uint ignoreBody ) => default;
		public static uint sgSphereCastAtSbox( uint slot, Vector3 origin, Vector3 dir, float maxDist, float radius, uint ignoreBody ) => default;
		public static TraceResult sgRaycastResultSbox( uint slot ) => default;
		public static Vector3 sgToSbox( Vector3 p ) => default;
		public static Vector3 sgFromSbox( Vector3 p ) => default;
		public static Vector3 sgDirToSbox( Vector3 d ) => default;
		public static Vector3 sgDirFromSbox( Vector3 d ) => default;
		public static float iTime => default;
		public static float iTimeDelta => default;
		public static float iFrameRate => default;
		public static int iFrame => default;
		public static float iTickDelta => default;
		public static int iTick => default;
		public static int iPlayer => default;
		public static int iPlayerCount => default;
		public static int iNetRole => default;
		public static int iEditor => default;
		public static float iLoadDone => default;
		public static float iLoadTotal => default;
		public static Vector2 iMouseDelta => default;
		public static float iTickAlpha => default;
		public static Vector3 iResolution => default;
		public static Vector4 iMouse => default;
		public static float sgPixelAngle => default;
		public static bool sgCanContinue => default;
		public static int sgRayLevel => default;
		public static Vector3 sgBehind => default;
		public static bool sgViewUnrolled => default;
	}

	/// <summary>sgInput(p) (GLSL SG_Input).</summary>
	[GlslType( "SG_Input" )]
	public struct SgInput
	{
		public Vector4 mouse;
		public Vector2 mouseDelta;
		public int buttons;
		public bool connected;
	}
}
