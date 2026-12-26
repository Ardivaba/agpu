using System.Globalization;
using Microsoft.CodeAnalysis;

namespace GSharp;

/// <summary>Reading the GSharp.Api mapping attributes off Roslyn symbols, and GLSL naming.</summary>
static class Symbols
{
	public const string GpuComponent = "Sandbox.Gpu.GpuComponent";
	public const string CpuComponent = "Sandbox.Gpu.CpuComponent";
	public const string MixedComponent = "Sandbox.Gpu.MixedComponent";

	public static AttributeData Attr( this ISymbol s, string name )
	{
		if ( s is null ) return null;
		foreach ( var a in s.GetAttributes() )
		{
			var n = a.AttributeClass?.Name;
			if ( n == name || n == name + "Attribute" ) return a;
		}
		return null;
	}

	public static bool Has( this ISymbol s, string name ) => s.Attr( name ) is not null;

	public static string StringArg( this AttributeData a, int i = 0 ) =>
		a is not null && a.ConstructorArguments.Length > i ? a.ConstructorArguments[i].Value as string : null;

	public static object Named( this AttributeData a, string name ) =>
		a?.NamedArguments.FirstOrDefault( x => x.Key == name ).Value.Value;

	/// <summary>[Glsl("template")] of a member (null without one).</summary>
	public static string GlslTemplate( this ISymbol s ) => s.Attr( "Glsl" )?.StringArg();
	public static string GlslRemote( this ISymbol s ) => s.Attr( "Glsl" )?.Named( "Remote" ) as string;
	public static bool GlslLvalue( this ISymbol s ) => s.Attr( "Glsl" )?.Named( "Lvalue" ) is true;
	public static string GlslSet( this ISymbol s ) => s.Attr( "GlslSet" )?.StringArg();
	public static string GlslIntrinsic( this ISymbol s ) => s.Attr( "GlslIntrinsic" )?.StringArg();

	/// <summary>The class derives from GpuComponent (and isn't GpuComponent itself).</summary>
	public static bool IsComponent( this ITypeSymbol t )
	{
		if ( t is not INamedTypeSymbol n || n.TypeKind != TypeKind.Class ) return false;
		for ( var b = n.BaseType; b is not null; b = b.BaseType )
			if ( b.ToDisplayString() == GpuComponent ) return true;
		return false;
	}

	/// <summary>One of the two base classes: GpuComponent, or CpuComponent (the same members, run on the CPU).</summary>
	public static bool IsGpuComponentBase( this ITypeSymbol t ) => t?.ToDisplayString() is GpuComponent or CpuComponent or MixedComponent;

	/// <summary>The class derives from MixedComponent: its OnCpu* methods run on the CPU, the rest on the GPU, over one record.</summary>
	public static bool IsMixedComponent( this ITypeSymbol t )
	{
		for ( var b = (t as INamedTypeSymbol)?.BaseType; b is not null; b = b.BaseType )
			if ( b.ToDisplayString() == MixedComponent ) return true;
		return false;
	}

	/// <summary>The class derives from CpuComponent: its instances run on the CPU (src/components/comp_cpu.c).</summary>
	public static bool IsCpuComponent( this ITypeSymbol t )
	{
		for ( var b = (t as INamedTypeSymbol)?.BaseType; b is not null; b = b.BaseType )
			if ( b.ToDisplayString() == CpuComponent ) return true;
		return false;
	}

	/// <summary>A component reference type: a component class (or GpuComponent itself).</summary>
	public static bool IsComponentRef( this ITypeSymbol t ) => t is not null && (t.IsComponent() || t.IsGpuComponentBase());

	public static bool IsGlslInterop( this ITypeSymbol t ) => t.Has( "GlslComponent" );

	/// <summary>Entity-valued API types (GameObject, ModelRenderer...).</summary>
	public static bool IsEntityStruct( this ITypeSymbol t ) => t is not null && t.Has( "GlslEntity" );

	public static bool InSource( this ISymbol s ) => s.Locations.Any( l => l.IsInSource );

	/// <summary>The implementation of <paramref name="m"/> (virtual/abstract/override) in <paramref name="concrete"/>.</summary>
	public static IMethodSymbol Implementation( INamedTypeSymbol concrete, IMethodSymbol m )
	{
		var def = m.OriginalDefinition;
		for ( var t = concrete; t is not null; t = t.BaseType )
		{
			foreach ( var c in t.GetMembers( m.Name ).OfType<IMethodSymbol>() )
			{
				for ( var o = c; o is not null; o = o.OverriddenMethod )
					if ( SymbolEqualityComparer.Default.Equals( o.OriginalDefinition, def ) ) return c.IsAbstract ? null : c;
			}
		}
		return m;
	}

	public static IPropertySymbol Implementation( INamedTypeSymbol concrete, IPropertySymbol p )
	{
		var def = p.OriginalDefinition;
		for ( var t = concrete; t is not null; t = t.BaseType )
		{
			foreach ( var c in t.GetMembers( p.Name ).OfType<IPropertySymbol>() )
			{
				for ( var o = c; o is not null; o = o.OverriddenProperty )
					if ( SymbolEqualityComparer.Default.Equals( o.OriginalDefinition, def ) ) return c.IsAbstract ? null : c;
			}
		}
		return p;
	}

	/// <summary>Formats a float as a GLSL literal that reads back to exactly the same value.</summary>
	public static string FloatLiteral( float f )
	{
		if ( float.IsNaN( f ) ) return "uintBitsToFloat(0x7fc00000u)";
		if ( float.IsPositiveInfinity( f ) ) return "uintBitsToFloat(0x7f800000u)";
		if ( float.IsNegativeInfinity( f ) ) return "uintBitsToFloat(0xff800000u)";
		var s = f.ToString( "R", CultureInfo.InvariantCulture );
		if ( s.Contains( 'E' ) )
		{
			// 1E-08 → 1e-08 (valid GLSL); make sure there's a mantissa dot for readability
			var parts = s.Split( 'E' );
			var mant = parts[0].Contains( '.' ) ? parts[0] : parts[0] + ".0";
			return mant + "e" + parts[1];
		}
		return s.Contains( '.' ) ? s : s + ".0";
	}

	/// <summary>GLSL keywords, builtin functions and engine names a user identifier must not take.</summary>
	public static readonly HashSet<string> Reserved = new( StringComparer.Ordinal )
	{
		// keywords and reserved words (GLSL 4.50)
		"attribute","const","uniform","varying","buffer","shared","coherent","volatile","restrict","readonly","writeonly",
		"atomic_uint","layout","centroid","flat","smooth","noperspective","patch","sample","break","continue","do","for",
		"while","switch","case","default","if","else","subroutine","in","out","inout","float","double","int","void","bool",
		"true","false","invariant","precise","discard","return","mat2","mat3","mat4","dmat2","dmat3","dmat4","mat2x2",
		"mat2x3","mat2x4","mat3x2","mat3x3","mat3x4","mat4x2","mat4x3","mat4x4","vec2","vec3","vec4","ivec2","ivec3",
		"ivec4","bvec2","bvec3","bvec4","dvec2","dvec3","dvec4","uint","uvec2","uvec3","uvec4","lowp","mediump","highp",
		"precision","sampler1D","sampler2D","sampler3D","samplerCube","struct","common","partition","active","asm","class",
		"union","enum","typedef","template","this","resource","goto","inline","noinline","public","static","extern",
		"external","interface","long","short","half","fixed","unsigned","superp","input","output","hvec2","hvec3","hvec4",
		"fvec2","fvec3","fvec4","sampler3DRect","filter","sizeof","cast","namespace","using","main","texture","image2D",
		// builtin functions
		"radians","degrees","sin","cos","tan","asin","acos","atan","sinh","cosh","tanh","asinh","acosh","atanh","pow","exp",
		"log","exp2","log2","sqrt","inversesqrt","abs","sign","floor","trunc","round","roundEven","ceil","fract","mod","modf",
		"min","max","clamp","mix","step","smoothstep","isnan","isinf","floatBitsToInt","floatBitsToUint","intBitsToFloat",
		"uintBitsToFloat","fma","frexp","ldexp","length","distance","dot","cross","normalize","faceforward","reflect","refract",
		"matrixCompMult","outerProduct","transpose","determinant","inverse","lessThan","lessThanEqual","greaterThan",
		"greaterThanEqual","equal","notEqual","any","all","not","textureSize","textureLod","texelFetch","textureGrad",
		"textureOffset","textureProj","dFdx","dFdy","fwidth","atomicAdd","atomicMin","atomicMax","atomicAnd","atomicOr",
		"atomicXor","atomicExchange","atomicCompSwap","barrier","memoryBarrier","bitCount","findLSB","findMSB",
		"bitfieldExtract","bitfieldInsert","bitfieldReverse","packHalf2x16","unpackHalf2x16","emit","length",
		// engine names (implicit members, macros, uniforms)
		"Position","Rotation","Scale","EntityId","Body","Enabled","ComponentIndex","InstanceSlot","Entity","SG_NONE",
		"iTime","iTimeDelta","iFrameRate","iFrame","iMouse","iDate","iResolution","iTickDelta","iTick","iPlayer",
		"iPlayerCount","iNetRole","iEditor","iLoadDone","iLoadTotal","iMouseDelta","iTickAlpha","iChannel0","iChannel1","iChannel2","iChannel3",
		"iChannelTime","iChannelResolution","iSampleRate","Texture","DataTexture","OnStart","OnUpdate","OnFixedUpdate",
		"OnDestroy","OnRenderPixel","OnUpAt","OnPhysicsStep","OnAudio","OnParticle","OnCollisionStart","OnCollisionStop","mainCompute","mainImage",
		"OnPhysicsBody","PhysicsBodyBounds","ShouldDraw","TraceBounds","shared","sgBarrier","sgKernelCount","sgLocalIndex","sgGroupIndex","sgGroupSize","sgGroupCount",
		// keywords of the languages the GLSL is translated to later (MoltenVK's MSL, C++ for CPU components, HLSL, the
		// web's WGSL): valid in GLSL, but a name like `auto` fails the Metal pipeline at load, with no source location
		"auto","register","template","typename","namespace","using","class","public","private","protected","virtual",
		"operator","new","delete","this","friend","explicit","mutable","static_cast","dynamic_cast","reinterpret_cast",
		"const_cast","decltype","constexpr","nullptr","noexcept","alignas","alignof","typeid","throw","try","catch",
		"kernel","vertex","fragment","device","constant","thread","threadgroup","metal","half","char","short","long",
		"unsigned","signed","enum","union","typedef","extern","goto","sizeof","volatile","default","bool2","float2",
		"float3","float4","int2","int3","int4","uint2","uint3","uint4","half2","half3","half4","array","texture","sampler",
		"let","var","fn","loop","override","ptr","storage","workgroup","function","private_","uniform_","bitcast","select",
		"groupshared","cbuffer","tbuffer","string","static","inline","line","point","triangle","matrix","vector","packoffset",
	};

	/// <summary>A safe GLSL identifier for a user name (locals, parameters, functions).</summary>
	/// <summary>Names the engine defines as object-like macros in component modules: every component field (and its
	/// texture <c>_Slot</c>) and the implicit members (Body, EntityId, ...). A source struct member with one of these
	/// names would be rewritten by the macro (e.g. <c>query.Kind</c> becoming <c>query.Prop_Buf()._sgD[_sgIndex].Kind</c>),
	/// so <see cref="Member"/> suffixes it, in its declaration and in every access. Set per translation (thread-static:
	/// the gsc server can compile on several threads).</summary>
	[ThreadStatic] static HashSet<string> s_macroNames;
	public static HashSet<string> MacroNames { get => s_macroNames ??= new HashSet<string>( StringComparer.Ordinal ); set => s_macroNames = value; }
	/// <summary>A source struct member's GLSL name: <see cref="Safe"/>, and never a component macro name.</summary>
	public static string Member( string name ) => Safe( name, MacroNames );

	public static string Safe( string name, ISet<string> taken = null )
	{
		var n = name.Replace( "@", "" );
		if ( n.StartsWith( "gl_" ) ) n = "u" + n;
		while ( n.Contains( "__" ) ) n = n.Replace( "__", "_" );
		if ( Reserved.Contains( n ) || n.StartsWith( "sg" ) && n.Length > 2 && char.IsUpper( n[2] ) || (taken?.Contains( n ) ?? false) ) n += "_";
		return n;
	}
}
