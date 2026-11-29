using Microsoft.CodeAnalysis;

namespace GSharp;

/// <summary>Whole-unit GPU# rules over the call graph: no recursion; draw methods don't change state or send.</summary>
static class Rules
{
	public static void Check( Unit u, List<Func> funcs )
	{
		var byKey = funcs.ToDictionary( f => f.Key );

		// recursion: a cycle in the call graph
		var state = new Dictionary<Func, int>();
		foreach ( var f in funcs ) Visit( f );
		void Visit( Func f )
		{
			if ( state.TryGetValue( f, out var s ) )
			{
				if ( s == 1 ) u.Error( f.Location, $"'{Display( f )}' is recursive: recursion isn't supported on the GPU (use a bounded loop)" );
				return;
			}
			state[f] = 1;
			foreach ( var c in f.Calls ) if ( byKey.TryGetValue( c, out var cf ) ) Visit( cf );
			state[f] = 2;
		}

		CheckParallel( u, funcs );

		// draw methods (and everything they call) are read-only
		foreach ( var root in funcs.Where( IsDraw ) )
		{
			var seen = new HashSet<Func>();
			var stack = new Stack<Func>();
			stack.Push( root );
			while ( stack.Count > 0 )
			{
				var f = stack.Pop();
				if ( !seen.Add( f ) ) continue;
				foreach ( var (where, what) in f.Writes )
					u.Error( where, f == root ? $"{Kind( root )} '{Display( root )}' can't change '{what}': draw code only reads fields" : $"'{what}' is changed in '{Display( f )}', which {Kind( root )} '{Display( root )}' calls: draw code only reads fields" );
				foreach ( var (where, what) in f.Sends )
					u.Error( where, $"{Kind( root )} '{Display( root )}' can't send '{what}' (sends from draw code are dropped)" );
				foreach ( var (where, what) in f.UiCalls )
					u.Error( where, $"{Kind( root )} '{Display( root )}' can't call '{what}': the UI runs in OnUpdate (draw code only reads)" );
				foreach ( var c in f.Calls ) if ( byKey.TryGetValue( c, out var cf ) ) stack.Push( cf );
			}
		}
	}

	public static bool IsDrawFunc( Func f ) => IsDraw( f );
	static bool IsDraw( Func f ) => f.Key.Symbol is IMethodSymbol m && (m.Has( "Draw" ) || Overrides( m, "OnRenderPixel" ) || Overrides( m, "OnAudio" ) || Overrides( m, "OnParticle" )
		|| Overrides( m, "PhysicsBodyBounds" ) || Overrides( m, "ShouldDraw" ) || Overrides( m, "TraceBounds" ));

	/// <summary>Parallel code (kernels, OnPhysicsBody): many threads per instance, so the transform and Enabled are read-only and there is no UI.</summary>
	static bool IsParallel( Func f ) => f.IsKernel || (f.Key.Symbol is IMethodSymbol m && Overrides( m, "OnPhysicsBody" ));

	static readonly HashSet<string> SingleWriter = new() { "WorldPosition", "WorldRotation", "WorldScale", "Enabled" };

	public static void CheckParallel( Unit u, List<Func> funcs )
	{
		var byKey = funcs.ToDictionary( f => f.Key );
		foreach ( var root in funcs.Where( IsParallel ) )
		{
			var what = root.IsKernel ? "kernel" : "OnPhysicsBody";
			// the compiler's own UI parts (UiParts.cs): one thread per instance, right after OnUpdate, the UI's state carried
			var uiPart = root.IsKernel && root.Key.Symbol is IMethodSymbol pm && System.Text.RegularExpressions.Regex.IsMatch( pm.Name, @"^SgUiPart\d+_$" );
			var seen = new HashSet<Func>();
			var stack = new Stack<Func>();
			stack.Push( root );
			while ( stack.Count > 0 )
			{
				var f = stack.Pop();
				if ( !seen.Add( f ) ) continue;
				foreach ( var (where, w) in f.Writes )
					if ( SingleWriter.Contains( w ) )
						u.Error( where, $"{what} '{Display( root )}' can't change {w}: it runs on many GPU threads at once (change it in OnFixedUpdate / OnUpdate)" );
				if ( !uiPart )
					foreach ( var (where, w) in f.UiCalls )
						u.Error( where, $"{what} '{Display( root )}' can't call '{w}': the UI runs in OnUpdate" );
				foreach ( var c in f.Calls ) if ( byKey.TryGetValue( c, out var cf ) ) stack.Push( cf );
			}
		}
	}

	/// <summary>The method overrides GpuComponent.<paramref name="name"/> (OnRenderPixel, OnAudio: read-only hooks).</summary>
	static bool Overrides( IMethodSymbol m, string name )
	{
		for ( var o = m; o is not null; o = o.OverriddenMethod )
			if ( o.Name == name && o.ContainingType.IsGpuComponentBase() ) return true;
		return false;
	}

	static string Kind( Func f ) => f.Key.Symbol is IMethodSymbol m && Overrides( m, "OnAudio" ) ? "audio method" : f.Key.Symbol is IMethodSymbol p && Overrides( p, "OnParticle" ) ? "particle method"
		: f.Key.Symbol is IMethodSymbol q && (Overrides( q, "PhysicsBodyBounds" ) || Overrides( q, "ShouldDraw" ) || Overrides( q, "TraceBounds" )) ? "read-only hook" : "draw method";

	static string Display( Func f ) => f.Key.Symbol?.Name ?? f.Name;
}
