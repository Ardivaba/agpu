using Sandbox.Gpu;

namespace Sandbox
{
	/// <summary>2D vector (GLSL vec2).</summary>
	[GlslType( "vec2" )]
	public partial struct Vector2
	{
		public float x, y;
		public Vector2( float x, float y ) { this.x = x; this.y = y; }
		[Glsl( "vec2({0})" )] public Vector2( float all ) { x = y = all; }

		[Glsl( "vec2(0.0)" )] public static Vector2 Zero => default;
		[Glsl( "vec2(1.0)" )] public static Vector2 One => default;

		[Glsl( "length({this})" )] public float Length => 0;
		[Glsl( "dot({this}, {this})" )] public float LengthSquared => 0;
		[Glsl( "normalize({this})" )] public Vector2 Normal => default;
		[Glsl( "dot({this}, {0})" )] public float Dot( Vector2 b ) => 0;
		[Glsl( "distance({this}, {0})" )] public float Distance( Vector2 b ) => 0;
		[Glsl( "vec2({0}, {this}.y)" )] public Vector2 WithX( float x ) => default;
		[Glsl( "vec2({this}.x, {0})" )] public Vector2 WithY( float y ) => default;
		[Glsl( "vec2(-{this}.y, {this}.x)" )] public Vector2 Perpendicular => default;
		[Glsl( "degrees(atan({this}.y, {this}.x))" )] public float Degrees => 0;

		[Glsl( "dot({0}, {1})" )] public static float Dot( Vector2 a, Vector2 b ) => 0;
		[Glsl( "distance({0}, {1})" )] public static float DistanceBetween( Vector2 a, Vector2 b ) => 0;
		[Glsl( "mix({0}, {1}, {2})" )] public static Vector2 Lerp( Vector2 a, Vector2 b, float t ) => default;
		[Glsl( "min({0}, {1})" )] public static Vector2 Min( Vector2 a, Vector2 b ) => default;
		[Glsl( "max({0}, {1})" )] public static Vector2 Max( Vector2 a, Vector2 b ) => default;
		[Glsl( "reflect({0}, {1})" )] public static Vector2 Reflect( Vector2 v, Vector2 n ) => default;

		public static Vector2 operator +( Vector2 a, Vector2 b ) => default;
		public static Vector2 operator -( Vector2 a, Vector2 b ) => default;
		public static Vector2 operator -( Vector2 a ) => default;
		public static Vector2 operator *( Vector2 a, Vector2 b ) => default;
		public static Vector2 operator *( Vector2 a, float b ) => default;
		public static Vector2 operator *( float a, Vector2 b ) => default;
		public static Vector2 operator /( Vector2 a, Vector2 b ) => default;
		public static Vector2 operator /( Vector2 a, float b ) => default;
		public static Vector2 operator +( Vector2 a, float b ) => default;
		public static Vector2 operator -( Vector2 a, float b ) => default;
		public static Vector2 operator +( float a, Vector2 b ) => default;
		public static Vector2 operator -( float a, Vector2 b ) => default;
		public static Vector2 operator /( float a, Vector2 b ) => default;
		public static bool operator ==( Vector2 a, Vector2 b ) => false;
		public static bool operator !=( Vector2 a, Vector2 b ) => false;
		public override bool Equals( object o ) => false;
		public override int GetHashCode() => 0;
	}

	/// <summary>3D vector (GLSL vec3). s&amp;box space: inches, X forward, Y left, Z up.</summary>
	[GlslType( "vec3" )]
	public partial struct Vector3
	{
		public float x, y, z;
		public Vector3( float x, float y, float z ) { this.x = x; this.y = y; this.z = z; }
		[Glsl( "vec3({0})" )] public Vector3( float all ) { x = y = z = all; }
		[Glsl( "vec3({0}, {1})" )] public Vector3( Vector2 xy, float z ) { x = y = 0; this.z = z; }

		[Glsl( "vec3(0.0)" )] public static Vector3 Zero => default;
		[Glsl( "vec3(1.0)" )] public static Vector3 One => default;
		[Glsl( "vec3(0.0, 0.0, 1.0)" )] public static Vector3 Up => default;
		[Glsl( "vec3(0.0, 0.0, -1.0)" )] public static Vector3 Down => default;
		[Glsl( "vec3(1.0, 0.0, 0.0)" )] public static Vector3 Forward => default;
		[Glsl( "vec3(-1.0, 0.0, 0.0)" )] public static Vector3 Backward => default;
		[Glsl( "vec3(0.0, 1.0, 0.0)" )] public static Vector3 Left => default;
		[Glsl( "vec3(0.0, -1.0, 0.0)" )] public static Vector3 Right => default;

		[Glsl( "length({this})" )] public float Length => 0;
		[Glsl( "dot({this}, {this})" )] public float LengthSquared => 0;
		[Glsl( "normalize({this})" )] public Vector3 Normal => default;
		[Glsl( "(dot({this}, {this}) < 1e-8)" )] public bool IsNearZeroLength => false;
		[Glsl( "sgPerpendicular({this})" )] public Vector3 Perpendicular => default;
		[Glsl( "abs({this})" )] public Vector3 Abs() => default;
		[Glsl( "dot({this}, {0})" )] public float Dot( Vector3 b ) => 0;
		[Glsl( "cross({this}, {0})" )] public Vector3 Cross( Vector3 b ) => default;
		[Glsl( "distance({this}, {0})" )] public float Distance( Vector3 b ) => 0;
		[Glsl( "dot({this} - {0}, {this} - {0})" )] public float DistanceSquared( Vector3 b ) => 0;
		[Glsl( "vec3({0}, {this}.yz)" )] public Vector3 WithX( float x ) => default;
		[Glsl( "vec3({this}.x, {0}, {this}.z)" )] public Vector3 WithY( float y ) => default;
		[Glsl( "vec3({this}.xy, {0})" )] public Vector3 WithZ( float z ) => default;
		[Glsl( "mix({this}, {0}, {1})" )] public Vector3 LerpTo( Vector3 target, float t ) => default;
		[Glsl( "sgClampLength({this}, {0})" )] public Vector3 ClampLength( float max ) => default;
		[Glsl( "({this} * {0})" )] public Vector3 RotateBy( float scale ) => default;

		[Glsl( "dot({0}, {1})" )] public static float Dot( Vector3 a, Vector3 b ) => 0;
		[Glsl( "cross({0}, {1})" )] public static Vector3 Cross( Vector3 a, Vector3 b ) => default;
		[Glsl( "distance({0}, {1})" )] public static float DistanceBetween( Vector3 a, Vector3 b ) => 0;
		[Glsl( "mix({0}, {1}, {2})" )] public static Vector3 Lerp( Vector3 a, Vector3 b, float t ) => default;
		[Glsl( "mix({0}, {1}, clamp({2}, 0.0, 1.0))" )] public static Vector3 Lerp( Vector3 a, Vector3 b, float t, bool clamp ) => default;
		[Glsl( "min({0}, {1})" )] public static Vector3 Min( Vector3 a, Vector3 b ) => default;
		[Glsl( "max({0}, {1})" )] public static Vector3 Max( Vector3 a, Vector3 b ) => default;
		[Glsl( "reflect({0}, {1})" )] public static Vector3 Reflect( Vector3 v, Vector3 n ) => default;
		[Glsl( "degrees(acos(clamp(dot(normalize({0}), normalize({1})), -1.0, 1.0)))" )] public static float GetAngle( Vector3 a, Vector3 b ) => 0;

		public static Vector3 operator +( Vector3 a, Vector3 b ) => default;
		public static Vector3 operator -( Vector3 a, Vector3 b ) => default;
		public static Vector3 operator -( Vector3 a ) => default;
		public static Vector3 operator *( Vector3 a, Vector3 b ) => default;
		public static Vector3 operator *( Vector3 a, float b ) => default;
		public static Vector3 operator *( float a, Vector3 b ) => default;
		public static Vector3 operator /( Vector3 a, Vector3 b ) => default;
		public static Vector3 operator /( Vector3 a, float b ) => default;
		public static Vector3 operator /( float a, Vector3 b ) => default;
		public static Vector3 operator +( Vector3 a, float b ) => default;
		public static Vector3 operator -( Vector3 a, float b ) => default;
		public static Vector3 operator +( float a, Vector3 b ) => default;
		public static Vector3 operator -( float a, Vector3 b ) => default;
		public static bool operator ==( Vector3 a, Vector3 b ) => false;
		public static bool operator !=( Vector3 a, Vector3 b ) => false;
		public override bool Equals( object o ) => false;
		public override int GetHashCode() => 0;
	}

	/// <summary>4D vector (GLSL vec4).</summary>
	[GlslType( "vec4" )]
	public partial struct Vector4
	{
		public float x, y, z, w;
		public Vector4( float x, float y, float z, float w ) { this.x = x; this.y = y; this.z = z; this.w = w; }
		[Glsl( "vec4({0})" )] public Vector4( float all ) { x = y = z = w = all; }
		[Glsl( "vec4({0}, {1})" )] public Vector4( Vector3 xyz, float w ) { x = y = z = 0; this.w = w; }

		[Glsl( "vec4(0.0)" )] public static Vector4 Zero => default;
		[Glsl( "vec4(1.0)" )] public static Vector4 One => default;
		[Glsl( "length({this})" )] public float Length => 0;
		[Glsl( "dot({this}, {this})" )] public float LengthSquared => 0;
		[Glsl( "normalize({this})" )] public Vector4 Normal => default;
		[Glsl( "dot({this}, {0})" )] public float Dot( Vector4 b ) => 0;
		[Glsl( "dot({0}, {1})" )] public static float Dot( Vector4 a, Vector4 b ) => 0;
		[Glsl( "mix({0}, {1}, {2})" )] public static Vector4 Lerp( Vector4 a, Vector4 b, float t ) => default;
		[Glsl( "min({0}, {1})" )] public static Vector4 Min( Vector4 a, Vector4 b ) => default;
		[Glsl( "max({0}, {1})" )] public static Vector4 Max( Vector4 a, Vector4 b ) => default;

		public static Vector4 operator +( Vector4 a, Vector4 b ) => default;
		public static Vector4 operator -( Vector4 a, Vector4 b ) => default;
		public static Vector4 operator -( Vector4 a ) => default;
		public static Vector4 operator *( Vector4 a, Vector4 b ) => default;
		public static Vector4 operator *( Vector4 a, float b ) => default;
		public static Vector4 operator *( float a, Vector4 b ) => default;
		public static Vector4 operator /( Vector4 a, Vector4 b ) => default;
		public static Vector4 operator /( Vector4 a, float b ) => default;
		public static Vector4 operator +( Vector4 a, float b ) => default;
		public static Vector4 operator -( Vector4 a, float b ) => default;
		public static Vector4 operator +( float a, Vector4 b ) => default;
		public static Vector4 operator -( float a, Vector4 b ) => default;
		public static Vector4 operator /( float a, Vector4 b ) => default;
		public static bool operator ==( Vector4 a, Vector4 b ) => false;
		public static bool operator !=( Vector4 a, Vector4 b ) => false;
		public override bool Equals( object o ) => false;
		public override int GetHashCode() => 0;
	}

	/// <summary>Integer vectors (GLSL ivec2/ivec3) for texel coordinates and grids.</summary>
	[GlslType( "ivec2" )]
	public partial struct Vector2Int
	{
		public int x, y;
		public Vector2Int( int x, int y ) { this.x = x; this.y = y; }
		public static Vector2Int operator +( Vector2Int a, Vector2Int b ) => default;
		public static Vector2Int operator -( Vector2Int a, Vector2Int b ) => default;
		public static Vector2Int operator *( Vector2Int a, int b ) => default;
		[Glsl( "vec2({0})" )] public static implicit operator Vector2( Vector2Int v ) => default;
	}

	[GlslType( "ivec3" )]
	public partial struct Vector3Int
	{
		public int x, y, z;
		public Vector3Int( int x, int y, int z ) { this.x = x; this.y = y; this.z = z; }
		public static Vector3Int operator +( Vector3Int a, Vector3Int b ) => default;
		public static Vector3Int operator -( Vector3Int a, Vector3Int b ) => default;
		[Glsl( "vec3({0})" )] public static implicit operator Vector3( Vector3Int v ) => default;
	}

	/// <summary>Linear RGBA colour (GLSL vec4; a Color property is a colour picker).</summary>
	[GlslType( "vec4" )]
	public partial struct Color
	{
		public float r, g, b, a;
		[Glsl( "vec4({0}, {1}, {2}, {3})" )] public Color( float r, float g, float b, float a = 1f ) { this.r = r; this.g = g; this.b = b; this.a = a; }
		[Glsl( "vec4({0}, {1})" )] public Color( Vector3 rgb, float a ) { r = g = b = 0; this.a = a; }

		[Glsl( "{this}.rgb", Lvalue = true )] public Vector3 Rgb { get => default; set { } }
		[Glsl( "vec4({this}.rgb, {0})" )] public Color WithAlpha( float a ) => default;
		[Glsl( "dot({this}.rgb, vec3(0.2126, 0.7152, 0.0722))" )] public float Luminance => 0;

		[Glsl( "vec4(1.0)" )] public static Color White => default;
		[Glsl( "vec4(0.0, 0.0, 0.0, 1.0)" )] public static Color Black => default;
		[Glsl( "vec4(1.0, 0.0, 0.0, 1.0)" )] public static Color Red => default;
		[Glsl( "vec4(0.0, 1.0, 0.0, 1.0)" )] public static Color Green => default;
		[Glsl( "vec4(0.0, 0.0, 1.0, 1.0)" )] public static Color Blue => default;
		[Glsl( "vec4(1.0, 1.0, 0.0, 1.0)" )] public static Color Yellow => default;
		[Glsl( "vec4(0.0, 1.0, 1.0, 1.0)" )] public static Color Cyan => default;
		[Glsl( "vec4(1.0, 0.0, 1.0, 1.0)" )] public static Color Magenta => default;
		[Glsl( "vec4(0.5, 0.5, 0.5, 1.0)" )] public static Color Gray => default;
		[Glsl( "vec4(1.0, 0.5, 0.0, 1.0)" )] public static Color Orange => default;
		[Glsl( "vec4(0.0)" )] public static Color Transparent => default;
		[Glsl( "mix({0}, {1}, {2})" )] public static Color Lerp( Color a, Color b, float t ) => default;
		[Glsl( "mix({0}, {1}, clamp({2}, 0.0, 1.0))" )] public static Color Lerp( Color a, Color b, float t, bool clamp ) => default;

		public static Color operator +( Color a, Color b ) => default;
		public static Color operator -( Color a, Color b ) => default;
		public static Color operator *( Color a, Color b ) => default;
		public static Color operator *( Color a, float b ) => default;
		public static Color operator *( float a, Color b ) => default;
		public static Color operator /( Color a, float b ) => default;
		[Glsl( "{0}" )] public static implicit operator Vector4( Color c ) => default;
		[Glsl( "{0}" )] public static implicit operator Color( Vector4 c ) => default;
		[Glsl( "vec4({0}, 1.0)" )] public static implicit operator Color( Vector3 c ) => default;
	}

	/// <summary>Euler angles in degrees, s&amp;box style: pitch (positive = down), yaw (around Z), roll (GLSL vec3).</summary>
	[GlslType( "vec3" )]
	public partial struct Angles
	{
		[Glsl( "{this}.x", Lvalue = true )] public float pitch;
		[Glsl( "{this}.y", Lvalue = true )] public float yaw;
		[Glsl( "{this}.z", Lvalue = true )] public float roll;
		[Glsl( "vec3({0}, {1}, {2})" )] public Angles( float pitch, float yaw, float roll ) { this.pitch = pitch; this.yaw = yaw; this.roll = roll; }

		[Glsl( "vec3(0.0)" )] public static Angles Zero => default;
		[Glsl( "sgAnglesToRotation({this})" )] public Rotation ToRotation() => default;
		[Glsl( "sgForward(sgAnglesToRotation({this}))" )] public Vector3 Forward => default;
		[Glsl( "sgLeft(sgAnglesToRotation({this}))" )] public Vector3 Left => default;
		[Glsl( "sgUp(sgAnglesToRotation({this}))" )] public Vector3 Up => default;
		[Glsl( "vec3({0}, {this}.yz)" )] public Angles WithPitch( float pitch ) => default;
		[Glsl( "vec3({this}.x, {0}, {this}.z)" )] public Angles WithYaw( float yaw ) => default;
		[Glsl( "vec3({this}.xy, {0})" )] public Angles WithRoll( float roll ) => default;
		[Glsl( "(mod({this} + 180.0, 360.0) - 180.0)" )] public Angles Normal => default;

		public static Angles operator +( Angles a, Angles b ) => default;
		public static Angles operator -( Angles a, Angles b ) => default;
		public static Angles operator -( Angles a ) => default;
		public static Angles operator *( Angles a, float b ) => default;
		[Glsl( "sgAnglesToRotation({0})" )] public static implicit operator Rotation( Angles a ) => default;
	}

	/// <summary>A unit quaternion (GLSL vec4 xyzw), s&amp;box space.</summary>
	[GlslType( "vec4" )]
	public partial struct Rotation
	{
		public float x, y, z, w;
		[Glsl( "vec4(0.0, 0.0, 0.0, 1.0)" )] public static Rotation Identity => default;

		[Glsl( "sgAnglesToRotation(vec3({0}, {1}, {2}))" )] public static Rotation From( float pitch, float yaw, float roll ) => default;
		[Glsl( "sgAnglesToRotation({0})" )] public static Rotation From( Angles angles ) => default;
		[Glsl( "sgRotationFromYaw({0})" )] public static Rotation FromYaw( float degrees ) => default;
		[Glsl( "sgRotationFromPitch({0})" )] public static Rotation FromPitch( float degrees ) => default;
		[Glsl( "sgRotationFromRoll({0})" )] public static Rotation FromRoll( float degrees ) => default;
		[Glsl( "sgRotationAxisAngle({0}, {1})" )] public static Rotation FromAxis( Vector3 axis, float degrees ) => default;
		[Glsl( "sgRotationLookAt({0})" )] public static Rotation LookAt( Vector3 forward ) => default;
		[Glsl( "sgRotationSlerp({0}, {1}, {2})" )] public static Rotation Slerp( Rotation a, Rotation b, float t ) => default;
		[Glsl( "sgRotationLerp({0}, {1}, {2})" )] public static Rotation Lerp( Rotation a, Rotation b, float t ) => default;

		[Glsl( "sgForward({this})" )] public Vector3 Forward => default;
		[Glsl( "(-sgForward({this}))" )] public Vector3 Backward => default;
		[Glsl( "sgLeft({this})" )] public Vector3 Left => default;
		[Glsl( "(-sgLeft({this}))" )] public Vector3 Right => default;
		[Glsl( "sgUp({this})" )] public Vector3 Up => default;
		[Glsl( "(-sgUp({this}))" )] public Vector3 Down => default;
		[Glsl( "sgRotationInverse({this})" )] public Rotation Inverse => default;
		[Glsl( "normalize({this})" )] public Rotation Normal => default;
		[Glsl( "sgRotationToAngles({this})" )] public Angles Angles() => default;
		[Glsl( "sgRotationToAngles({this}).x" )] public float Pitch() => 0;
		[Glsl( "sgRotationToAngles({this}).y" )] public float Yaw() => 0;
		[Glsl( "sgRotationToAngles({this}).z" )] public float Roll() => 0;

		[Glsl( "sgRotationMul({0}, {1})" )] public static Rotation operator *( Rotation a, Rotation b ) => default;
		[Glsl( "sgRotate({0}, {1})" )] public static Vector3 operator *( Rotation a, Vector3 b ) => default;
	}

	/// <summary>Position, rotation and scale (GLSL SgTransform, sgpu_gsharp.glsl).</summary>
	[GlslType( "SgTransform" )]
	public partial struct Transform
	{
		[Glsl( "{this}.position", Lvalue = true )] public Vector3 Position;
		[Glsl( "{this}.rotation", Lvalue = true )] public Rotation Rotation;
		[Glsl( "{this}.scale", Lvalue = true )] public Vector3 Scale;
		[Glsl( "SgTransform({0}, {1}, vec3(1.0))" )] public Transform( Vector3 position, Rotation rotation ) { Position = position; Rotation = rotation; Scale = default; }
		[Glsl( "SgTransform({0}, {1}, {2})" )] public Transform( Vector3 position, Rotation rotation, Vector3 scale ) { Position = position; Rotation = rotation; Scale = scale; }
		[Glsl( "sgTransformPointToWorld({this}, {0})" )] public Vector3 PointToWorld( Vector3 p ) => default;
		[Glsl( "sgTransformPointToLocal({this}, {0})" )] public Vector3 PointToLocal( Vector3 p ) => default;
		[Glsl( "sgTransformNormalToWorld({this}, {0})" )] public Vector3 NormalToWorld( Vector3 n ) => default;
		[Glsl( "sgTransformNormalToLocal({this}, {0})" )] public Vector3 NormalToLocal( Vector3 n ) => default;
	}

	/// <summary>s&amp;box's MathX.</summary>
	public static class MathX
	{
		[Glsl( "clamp({0}, {1}, {2})" )] public static float Clamp( float v, float min, float max ) => 0;
		[Glsl( "clamp({0}, {1}, {2})" )] public static int Clamp( int v, int min, int max ) => 0;
		[Glsl( "mix({0}, {1}, {2})" )] public static float Lerp( float a, float b, float t ) => 0;
		[Glsl( "mix({0}, {1}, clamp({2}, 0.0, 1.0))" )] public static float Lerp( float a, float b, float t, bool clamp ) => 0;
		[Glsl( "(({2} - {0}) / ({1} - {0}))" )] public static float LerpInverse( float from, float to, float value ) => 0;
		[Glsl( "smoothstep({0}, {1}, {2})" )] public static float SmoothStep( float edge0, float edge1, float x ) => 0;
		[Glsl( "({3} + ({0} - {1}) / ({2} - {1}) * ({4} - {3}))" )] public static float Remap( float v, float oldLow, float oldHigh, float newLow, float newHigh ) => 0;
		[Glsl( "radians({0})" )] public static float DegreeToRadian( float deg ) => 0;
		[Glsl( "degrees({0})" )] public static float RadianToDegree( float rad ) => 0;
		[Glsl( "({0} + clamp({1} - {0}, -{2}, {2}))" )] public static float Approach( float value, float target, float delta ) => 0;
		[Glsl( "(abs({0} - {1}) <= {2})" )] public static bool AlmostEqual( float a, float b, float within = 0.0001f ) => false;
		[Glsl( "fract({0})" )] public static float Fract( float v ) => 0;
	}

	/// <summary>s&amp;box's float extensions.</summary>
	public static class FloatExtensions
	{
		[Glsl( "clamp({this}, {0}, {1})" )] public static float Clamp( this float v, float min, float max ) => 0;
		[Glsl( "clamp({this}, {0}, {1})" )] public static int Clamp( this int v, int min, int max ) => 0;
		[Glsl( "mix({this}, {0}, {1})" )] public static float LerpTo( this float v, float target, float t ) => 0;
		[Glsl( "({2} + ({this} - {0}) / ({1} - {0}) * ({3} - {2}))" )] public static float Remap( this float v, float oldLow, float oldHigh, float newLow, float newHigh ) => 0;
		[Glsl( "({this} + clamp({0} - {this}, -{1}, {1}))" )] public static float Approach( this float v, float target, float delta ) => 0;
		[Glsl( "radians({this})" )] public static float DegreeToRadian( this float v ) => 0;
		[Glsl( "degrees({this})" )] public static float RadianToDegree( this float v ) => 0;
		[Glsl( "(abs({this} - {0}) <= {1})" )] public static bool AlmostEqual( this float v, float b, float within = 0.0001f ) => false;
		[Glsl( "(mod({this} + 180.0, 360.0) - 180.0)" )] public static float NormalizeDegrees( this float v ) => 0;
	}
}
