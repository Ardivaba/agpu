using System.Globalization;
using System.Text;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace GSharp;

/// <summary>
/// A project's [NetInput] struct (docs/multiplayer.md): its wire layout (fields bit-packed in declaration order, LSB
/// first across 32-bit words), the GLSL that unpacks a slot's words for <c>Network.Input&lt;T&gt;( slot )</c> and the
/// code that packs Capture()'s result on the CPU. The capture runs in a synthetic CPU component, SgNetCapture, whose
/// OnUpdate is called by the engine once per tick (comp_cpu.c comp_cpu_net_capture), never as a lifecycle event.
/// </summary>
sealed class NetInputLayout
{
	public sealed record Part( string Member, string Kind, int Comps, int Bits, float Lo, float Hi, bool Quantized, bool Signed );

	public readonly INamedTypeSymbol Type;
	public readonly List<Part> Parts = new();
	public int TotalBits;
	public int Words => Math.Max( 1, (TotalBits + 31) / 32 );

	public const string CaptureType = "SgNetCapture";

	NetInputLayout( INamedTypeSymbol t ) { Type = t; }

	static readonly Dictionary<INamedTypeSymbol, NetInputLayout> Cache = new( SymbolEqualityComparer.Default );

	/// <summary>The layout of a [NetInput] struct, or null (with an error) when a field can't be sent.</summary>
	public static NetInputLayout Of( INamedTypeSymbol t, Action<Location, string> error )
	{
		lock ( Cache ) if ( Cache.TryGetValue( t, out var hit ) ) return hit;
		var l = new NetInputLayout( t );
		bool ok = true;
		foreach ( var m in t.GetMembers() )
		{
			if ( m.IsStatic || m.IsImplicitlyDeclared ) continue;
			ITypeSymbol ft = m switch { IFieldSymbol f when f.AssociatedSymbol is null => f.Type, IPropertySymbol p when Unit.IsAutoProperty( p ) => p.Type, _ => null };
			if ( ft is null ) continue;
			var loc = m.Locations.FirstOrDefault();
			var bitsAttr = m.Attr( "Bits" );
			var q = m.Attr( "Quantize" );
			int bits = bitsAttr is not null ? Convert.ToInt32( bitsAttr.ConstructorArguments[0].Value, CultureInfo.InvariantCulture ) : 32;
			string kind;
			int comps = 1;
			bool signed = false;
			if ( ft.SpecialType == SpecialType.System_Boolean ) { kind = "bool"; bits = 1; }
			else if ( ft.SpecialType == SpecialType.System_Int32 || ft.TypeKind == TypeKind.Enum ) { kind = "int"; signed = ft.SpecialType == SpecialType.System_Int32; }
			else if ( ft.SpecialType == SpecialType.System_UInt32 ) kind = "uint";
			else if ( ft.SpecialType == SpecialType.System_Single ) kind = "float";
			else
			{
				var name = ft.ToDisplayString();
				comps = name switch { "Sandbox.Vector2" => 2, "Sandbox.Vector3" or "Sandbox.Angles" => 3, "Sandbox.Vector4" or "Sandbox.Rotation" => 4, _ => 0 };
				if ( comps == 0 ) { error( loc, $"[NetInput] field '{m.Name}': {ft.Name} can't be sent (bool, int, uint, enums, float, Vector2/3/4, Angles, Rotation)" ); ok = false; continue; }
				kind = "float";
			}
			if ( bits < 1 || bits > 32 ) { error( loc, $"[Bits( {bits} )] on '{m.Name}': 1..32" ); ok = false; continue; }
			float lo = 0, hi = 0;
			bool quantized = false;
			if ( q is not null )
			{
				if ( kind != "float" ) { error( loc, $"[Quantize] on '{m.Name}': only float and vector fields (use [Bits] on ints)" ); ok = false; continue; }
				lo = Convert.ToSingle( q.ConstructorArguments[0].Value, CultureInfo.InvariantCulture );
				hi = Convert.ToSingle( q.ConstructorArguments[1].Value, CultureInfo.InvariantCulture );
				bits = Convert.ToInt32( q.ConstructorArguments[2].Value, CultureInfo.InvariantCulture );
				if ( bits < 1 || bits > 31 || !(hi > lo) ) { error( loc, $"[Quantize( min, max, bits )] on '{m.Name}': max > min and 1..31 bits" ); ok = false; continue; }
				quantized = true;
			}
			else if ( kind == "float" && bitsAttr is not null ) { error( loc, $"[Bits] on float '{m.Name}': floats are sent whole (32 bits) or [Quantize( min, max, bits )]" ); ok = false; continue; }
			l.Parts.Add( new Part( Symbols.Member( m.Name ), kind, comps, bits, lo, hi, quantized, signed ) );
			l.TotalBits += bits * comps;
		}
		if ( l.Parts.Count == 0 ) { error( t.Locations.FirstOrDefault(), $"[NetInput] struct '{t.Name}' has no fields to send" ); ok = false; }
		if ( l.TotalBits > 256 * 32 ) { error( t.Locations.FirstOrDefault(), $"[NetInput] struct '{t.Name}' is {l.TotalBits} bits: at most 8192 per tick (send big data with [Rpc] or [Sync])" ); ok = false; }
		if ( !ok ) l = null;
		lock ( Cache ) Cache[t] = l;
		return l;
	}

	static string F( float v ) => Symbols.FloatLiteral( v );

	/// <summary>GLSL: <c>T sgNetInput_T(int slot)</c> unpacking the slot's words (sgNetBits, sgpu_net.glsl).</summary>
	public List<string> Unpack( string fn, string glslType )
	{
		var lines = new List<string> { $"{glslType} {fn}(int slot)", "{", $"    {glslType} r;" };
		int off = 0;
		foreach ( var p in Parts )
		{
			for ( int c = 0; c < p.Comps; c++ )
			{
				string dst = p.Comps == 1 ? $"r.{p.Member}" : $"r.{p.Member}[{c}]";
				string raw = $"sgNetBits(slot, {off}u, {p.Bits}u)";
				string val = p.Kind switch
				{
					"bool" => $"({raw} != 0u)",
					"uint" => raw,
					"int" when p.Signed && p.Bits < 32 => $"((int({raw}) << {32 - p.Bits}) >> {32 - p.Bits})",
					"int" => $"int({raw})",
					_ when p.Quantized => $"({F( p.Lo )} + {F( p.Hi - p.Lo )} * (float({raw}) / {F( (float)((1u << p.Bits) - 1u) )}))",
					_ => $"uintBitsToFloat({raw})",
				};
				lines.Add( $"    {dst} = {val};" );
				off += p.Bits;
			}
		}
		lines.Add( "    return r;" );
		lines.Add( "}" );
		return lines;
	}

	/// <summary>
	/// CPU only: <c>void sgNetPack_T(T v)</c> writing the capture component's SgOut words (plain field code, so the
	/// C++ build and the web's JavaScript translation run the same thing), and <c>sgNetPendingWord</c> over SgPending.
	/// </summary>
	public List<string> Pack( string fn, string glslType )
	{
		var lines = new List<string> { "#ifdef SGPU_CPU",
			"uint sgNetPendingWord(int w) { return (w >= 0 && w < 8) ? SgPending[w] : 0u; }",
			$"void {fn}({glslType} v)", "{", $"    for (int w = 0; w < {Words}; w++) SgOut[w] = 0u;", "    uint x;" };
		int off = 0;
		foreach ( var p in Parts )
		{
			for ( int c = 0; c < p.Comps; c++ )
			{
				string src = p.Comps == 1 ? $"v.{p.Member}" : $"v.{p.Member}[{c}]";
				string val = p.Kind switch
				{
					"bool" => $"({src} ? 1u : 0u)",
					"uint" => src,
					"int" => $"uint({src})",
					_ when p.Quantized => $"uint(clamp(({src} - {F( p.Lo )}) / {F( p.Hi - p.Lo )}, 0.0, 1.0) * {F( (float)((1u << p.Bits) - 1u) )} + 0.5)",
					_ => $"floatBitsToUint({src})",
				};
				int w = off >> 5, b = off & 31;
				string mask = p.Bits >= 32 ? "" : $" & {((1u << p.Bits) - 1u)}u";
				lines.Add( $"    x = {val}{mask};" );
				lines.Add( b == 0 ? $"    SgOut[{w}] |= x;" : $"    SgOut[{w}] |= x << {b}u;" );
				if ( b + p.Bits > 32 ) lines.Add( $"    SgOut[{w + 1}] |= x >> {32 - b}u;" );
				off += p.Bits;
			}
		}
		lines.Add( "}" );
		lines.Add( "#endif" );
		return lines;
	}

	/// <summary>The "//@ netinput" line comp_parse.c reads (schema "netInput", sg_components_net_input_words).</summary>
	public string Directive()
	{
		var sb = new StringBuilder( "//@ netinput " ).Append( Type.Name ).Append( " words=" ).Append( Words ).Append( " bits=" ).Append( TotalBits ).Append( " fields=" );
		sb.Append( string.Join( ",", Parts.Select( p => $"{p.Member}:{(p.Comps > 1 ? p.Kind[..1] + p.Comps : p.Kind)}:{p.Bits}{(p.Quantized ? $":{p.Lo.ToString( CultureInfo.InvariantCulture )}:{p.Hi.ToString( CultureInfo.InvariantCulture )}" : "")}" ) ) );
		return sb.Append( '\n' ).ToString();
	}

	// ------------------------------------------------------------------ the synthetic capture component

	/// <summary>
	/// C# of the synthetic CPU component when the sources declare a [NetInput] struct: its OnUpdate calls the struct's
	/// static Capture() and packs the result. Found syntactically (before binding); errors go to diagnostics.
	/// </summary>
	public static string SyntheticSource( IEnumerable<SyntaxTree> trees, List<GsDiagnostic> diagnostics )
	{
		var found = new List<(StructDeclarationSyntax S, string Name)>();
		foreach ( var tree in trees )
			foreach ( var s in tree.GetRoot().DescendantNodes().OfType<StructDeclarationSyntax>() )
				if ( s.AttributeLists.SelectMany( l => l.Attributes ).Any( a => a.Name.ToString() is "NetInput" or "NetInputAttribute" or "Sandbox.Gpu.NetInput" ) )
				{
					var parts = new List<string> { s.Identifier.Text };
					for ( var p = s.Parent; p is not null; p = p.Parent )
					{
						if ( p is BaseTypeDeclarationSyntax bt ) parts.Insert( 0, bt.Identifier.Text );
						else if ( p is BaseNamespaceDeclarationSyntax ns ) parts.Insert( 0, ns.Name.ToString() );
					}
					found.Add( (s, "global::" + string.Join( ".", parts )) );
				}
		if ( found.Count == 0 ) return null;
		GsDiagnostic At( SyntaxNode n, string msg )
		{
			var span = n.GetLocation().GetMappedLineSpan();
			return new GsDiagnostic( span.Path, span.StartLinePosition.Line + 1, span.StartLinePosition.Character + 1, Severity.Error, msg, 0 );
		}
		if ( found.Count > 1 )
		{
			diagnostics.Add( At( found[1].S, $"a second [NetInput] struct ('{found[1].S.Identifier.Text}', the first is '{found[0].S.Identifier.Text}'): a game declares one input struct (put everything a player sends in it)" ) );
			return null;
		}
		var (st, full) = found[0];
		var capture = st.Members.OfType<MethodDeclarationSyntax>().FirstOrDefault( m => m.Identifier.Text == "Capture" );
		if ( capture is null || !capture.Modifiers.Any( SyntaxKind.StaticKeyword ) || capture.ParameterList.Parameters.Count != 0 )
		{
			diagnostics.Add( At( st, $"[NetInput] struct '{st.Identifier.Text}' needs 'public static {st.Identifier.Text} Capture()': it builds this machine's input each tick (on the CPU, from Input.*)" ) );
			return null;
		}
		return $"[Sandbox.Gpu.Network( Sandbox.Gpu.NetMode.Local ), Sandbox.Title( \"Net input capture\" ), Sandbox.Category( \"Network\" ), Sandbox.Description( \"Generated from [NetInput] {st.Identifier.Text}: runs Capture() on this machine's CPU once per tick.\" )]\n" +
			$"public sealed class {CaptureType} : Sandbox.Gpu.CpuComponent\n{{\n\t[Sandbox.Gpu.State, Sandbox.Gpu.Size( 256 )] public uint[] SgOut {{ get; set; }}\n\t[Sandbox.Gpu.State, Sandbox.Gpu.Size( 8 )] public uint[] SgPending {{ get; set; }}\n\tprotected override void OnUpdate() {{ Sandbox.Gpu.Network.SgPack( {full}.Capture() ); }}\n}}\n";
	}
}
