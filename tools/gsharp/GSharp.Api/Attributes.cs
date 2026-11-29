using System;

namespace Sandbox
{
	/// <summary>Saved in the scene and shown in the inspector (GLSL <c>[Property]</c>).</summary>
	[AttributeUsage( AttributeTargets.Property | AttributeTargets.Field )]
	public sealed class PropertyAttribute : Attribute
	{
		public PropertyAttribute() { }
		public PropertyAttribute( string title ) { }
	}

	/// <summary>Inspector slider range (and clamp).</summary>
	[AttributeUsage( AttributeTargets.Property | AttributeTargets.Field )]
	public sealed class RangeAttribute : Attribute
	{
		public RangeAttribute( float min, float max, float step = 0.01f, bool clamped = true, bool slider = true ) { }
	}

	/// <summary>Inspector step.</summary>
	[AttributeUsage( AttributeTargets.Property | AttributeTargets.Field )]
	public sealed class StepAttribute : Attribute { public StepAttribute( float step ) { } }

	/// <summary>Display name (on a property) or the component's title in the Add Component menu (on a class).</summary>
	[AttributeUsage( AttributeTargets.All )]
	public sealed class TitleAttribute : Attribute { public TitleAttribute( string title ) { } }

	/// <summary>Inspector group of a property.</summary>
	[AttributeUsage( AttributeTargets.Property | AttributeTargets.Field )]
	public sealed class GroupAttribute : Attribute { public GroupAttribute( string group ) { } }

	/// <summary>Description (tooltip / component description).</summary>
	[AttributeUsage( AttributeTargets.All )]
	public sealed class DescriptionAttribute : Attribute { public DescriptionAttribute( string description ) { } }

	/// <summary>Add Component menu category.</summary>
	[AttributeUsage( AttributeTargets.Class )]
	public sealed class CategoryAttribute : Attribute { public CategoryAttribute( string category ) { } }

	/// <summary>Material icon name of the component.</summary>
	[AttributeUsage( AttributeTargets.Class )]
	public sealed class IconAttribute : Attribute { public IconAttribute( string icon, string background = null, string foreground = null ) { } }

	/// <summary>Hidden in the inspector.</summary>
	[AttributeUsage( AttributeTargets.Property | AttributeTargets.Field )]
	public sealed class HideAttribute : Attribute { }

	/// <summary>s&amp;box's [Sync]: a replicated per-instance field. Same as <see cref="Sandbox.Gpu.StateAttribute"/>.</summary>
	[AttributeUsage( AttributeTargets.Property | AttributeTargets.Field )]
	public sealed class SyncAttribute : Attribute { }
}

namespace Sandbox.Gpu
{
	/// <summary>
	/// Per-instance GPU state: replicated to clients, not saved in the scene, not in the inspector (GLSL <c>[State]</c>).
	/// </summary>
	[AttributeUsage( AttributeTargets.Property | AttributeTargets.Field )]
	public sealed class StateAttribute : Attribute { }

	/// <summary>
	/// A <see cref="MixedComponent"/>'s field the CPU owns: its OnCpu* methods write it, and the GPU reads the value
	/// from the same tick. Per-instance state like [State] (which it implies).
	/// </summary>
	[AttributeUsage( AttributeTargets.Property | AttributeTargets.Field )]
	public sealed class CpuAttribute : Attribute { }

	/// <summary>
	/// Per-instance state of this machine only: never replicated or overwritten by a snapshot, not saved (GLSL
	/// <c>[Local]</c>). A plain instance field or auto-property without an attribute is <c>[Local]</c> too.
	/// </summary>
	[AttributeUsage( AttributeTargets.Property | AttributeTargets.Field )]
	public sealed class LocalAttribute : Attribute { }

	/// <summary>The player slot that owns the instance (an int; -1 = nobody). One per component (GLSL <c>[Owner]</c>).</summary>
	[AttributeUsage( AttributeTargets.Property | AttributeTargets.Field )]
	public sealed class OwnerAttribute : Attribute { }

	/// <summary>
	/// The owning client keeps its own value of this [State] over snapshots (GLSL <c>[Predicted]</c>); with a
	/// Tolerance the host's value wins once they differ by more than that in any component.
	/// </summary>
	[AttributeUsage( AttributeTargets.Property | AttributeTargets.Field )]
	public sealed class PredictedAttribute : Attribute { public float Tolerance { get; set; } }

	/// <summary>Sampler wrap mode of a Texture property: "repeat" or "clamp".</summary>
	[AttributeUsage( AttributeTargets.Property | AttributeTargets.Field )]
	public sealed class WrapAttribute : Attribute { public WrapAttribute( string mode ) { } }

	/// <summary>Sampler filter of a Texture property: "nearest", "linear" or "mipmap".</summary>
	[AttributeUsage( AttributeTargets.Property | AttributeTargets.Field )]
	public sealed class FilterAttribute : Attribute { public FilterAttribute( string mode ) { } }

	/// <summary>Show a Vector3/Vector4 property as a colour picker (Color properties always are).</summary>
	[AttributeUsage( AttributeTargets.Property | AttributeTargets.Field )]
	public sealed class ColorPickerAttribute : Attribute { }

	/// <summary>Fixed length of an array field: <c>[State, Size( 8 )] public float[] History { get; set; }</c>.</summary>
	[AttributeUsage( AttributeTargets.Property | AttributeTargets.Field )]
	public sealed class SizeAttribute : Attribute { public SizeAttribute( int length ) { } }

	/// <summary>
	/// On a GpuComponent: split (true) or never split (false) its screen UI into parts, whatever its size. Without it the
	/// compiler splits an OnUpdate that ends by drawing one of several screens only when the UI code it reaches is big
	/// (docs/gsharp.md "Big UIs compile in parts").
	/// </summary>
	[AttributeUsage( AttributeTargets.Class )]
	public sealed class UiPartsAttribute : Attribute { public UiPartsAttribute( bool split = true ) { } }

	/// <summary>
	/// On a component with Animate: the scratch each instance gets. Joints: the most joints a skeleton it animates has
	/// (more are left at rest; default 96). Poses: how many scratch poses one Animate call may hold at once (default 8).
	/// GPU memory per instance is about Joints × (Poses × 48 + 160) bytes.
	/// </summary>
	[AttributeUsage( AttributeTargets.Class )]
	public sealed class AnimationAttribute : Attribute
	{
		public int Joints { get; set; } = 96;
		public int Poses { get; set; } = 8;
		/// <summary>
		/// false (the default): clips play in place: Clip.Sample keeps the root joint's height and rotation but not its
		/// horizontal travel, so a character moved by code does not run ahead of its GameObject and snap back each loop.
		/// true: clips keep their root travel; move the GameObject with Clip.RootDelta and call Pose.LockRoot.
		/// </summary>
		public bool RootMotion { get; set; } = false;
	}

	/// <summary>Execution order of the component type (lower runs first; default 0, ties by name).</summary>
	[AttributeUsage( AttributeTargets.Class )]
	public sealed class OrderAttribute : Attribute { public OrderAttribute( int order ) { } }

	/// <summary>Same as <see cref="OrderAttribute"/>: the order in which rendering types draw each pixel.</summary>
	[AttributeUsage( AttributeTargets.Class )]
	public sealed class RenderOrderAttribute : Attribute { public RenderOrderAttribute( int order ) { } }

	/// <summary>
	/// A method other components call to change this one (GLSL <c>[Message]</c>). Calling it on another entity
	/// queues the call; it runs on the receiver at the start of the next tick, one receiver per thread. Calling it on
	/// this component is a plain call.
	/// </summary>
	[AttributeUsage( AttributeTargets.Method )]
	public sealed class MessageAttribute : Attribute { }

	/// <summary>Where an [Rpc] call runs.</summary>
	public enum RpcTarget { All, Owner, Host, Others }

	/// <summary>RPC targets, s&amp;box style: <c>[Rpc( To = Rpc.Owner )]</c>.</summary>
	public static class Rpc
	{
		public const RpcTarget All = RpcTarget.All;
		public const RpcTarget Owner = RpcTarget.Owner;
		public const RpcTarget Host = RpcTarget.Host;
		public const RpcTarget Others = RpcTarget.Others;
	}

	/// <summary>
	/// A message delivered over the network (GLSL <c>[Rpc(Owner|Host|All|Others)]</c>): sent only by the machine that
	/// controls the sender, run on the target machines before their next tick.
	/// </summary>
	[AttributeUsage( AttributeTargets.Method )]
	public sealed class RpcAttribute : Attribute
	{
		public RpcAttribute() { }
		public RpcAttribute( RpcTarget to ) { }
		public RpcTarget To { get; set; }
	}

	/// <summary>Rendering stages a screen-space [Draw] method can run after.</summary>
	public enum Stage { Lighting }

	/// <summary>
	/// A draw method. Its parameter type decides where it runs: <c>in Vertex</c>/<c>in SkinnedVertex</c> = the vertex
	/// stage of the mesh named by the argument (an Entity/ModelRenderer property; none = this GameObject's mesh),
	/// <c>in Surface</c> = that mesh's pixels, <c>in Ray</c> + <c>ref float hitT, ref Vector3 color</c> = ray traced
	/// (like OnRenderPixel), <c>in ScreenPixel</c> = screen space after <see cref="After"/>. Draw methods can't change
	/// fields.
	/// </summary>
	[AttributeUsage( AttributeTargets.Method )]
	public sealed class DrawAttribute : Attribute
	{
		public DrawAttribute() { }
		public DrawAttribute( string target ) { }
		public Stage After { get; set; }
		/// <summary>Mesh draws: draw the back faces too (no culling); <see cref="Render.FrontFacing"/> tells the sides apart in the pixel method.</summary>
		public bool TwoSided { get; set; }
		/// <summary>
		/// Mesh draws: the mesh in the scene's ray scene (<see cref="Scene.Trace(Ray, float)"/>, GI). On a vertex method,
		/// true traces the deformed geometry: the hook runs in a compute pass into per-instance vertices whose BLAS is
		/// refitted every few frames (wind sway, bending). false leaves the mesh out. Unset: left out when a vertex method
		/// deforms it (procedural carriers: terrain patches, grass, ocean), else traced as authored.
		/// </summary>
		public bool Trace { get; set; }
		/// <summary>
		/// Mesh pixel methods: shade once per visible pixel instead of once per rasterised fragment. The mesh first writes
		/// only its depth and the pixel method's inputs (position, normal, uv, ids); a screen pass then runs the method on
		/// the pixels it won, in full 2x2 quads, so tiny or grazing triangles stop paying for partly covered quads. Every
		/// coverage discard must come before the method's <see cref="Render.IsDepthPass"/> return. Screen derivatives
		/// (dFdx) see the neighbouring pixels' own surface points rather than each triangle's plane.
		/// </summary>
		public bool Deferred { get; set; }
	}

	/// <summary>When a <see cref="KernelAttribute"/> method runs.</summary>
	public enum KernelStage
	{
		/// <summary>Every tick after OnFixedUpdate (of every type), before the project's tick passes and the physics step.</summary>
		Tick,
		/// <summary>Every tick after the physics step.</summary>
		AfterPhysics,
		/// <summary>Every frame after OnUpdate, before the frame passes and rendering.</summary>
		Frame,
		/// <summary>
		/// Inside every main render (each view, not texture views): after the opaque meshes, traced draws and direct views,
		/// before translucent meshes and screen passes. Reads the thin G-buffer, depth, velocity and history
		/// (<see cref="Scene"/>: Normal, Albedo, Velocity, PreviousColor...). Without Threads: one thread per pixel of the view
		/// (id = y * width + x, <see cref="Scene.PixelUv"/>). Turns the G-buffer on.
		/// </summary>
		AfterOpaque,
	}

	/// <summary>
	/// A GPU compute kernel (GLSL <c>[Kernel(Threads = n, Local = 64, Stage = Tick, Count = Field)]</c>): the method runs on
	/// <see cref="Threads"/> GPU threads per enabled instance, <c>void Simulate( uint id )</c> with id = 0..Threads-1, in
	/// workgroups of <see cref="Local"/> threads (<see cref="Kernel"/>: LocalIndex, Barrier, [Shared] fields). A type's
	/// kernels run in declaration order at their stage, each after the previous one finished. Kernels read and write
	/// this instance's fields and <see cref="BufferAttribute"/> arrays; threads that write the same element race (use
	/// <see cref="Atomic"/>), as in HLSL / GLSL. The GameObject's transform is read-only here.
	/// </summary>
	[AttributeUsage( AttributeTargets.Method )]
	public sealed class KernelAttribute : Attribute
	{
		public KernelAttribute() { }
		public KernelAttribute( int threads ) { Threads = threads; }
		/// <summary>Threads per instance (the dispatch size; at most 65535 workgroups).</summary>
		public int Threads { get; set; }
		/// <summary>Threads per workgroup (a power of two up to 1024; default 64): the scope of [Shared] fields and Kernel.Barrier.</summary>
		public int Local { get; set; } = 64;
		public KernelStage Stage { get; set; }
		/// <summary>
		/// An int / uint field of this component (<c>Count = nameof( Live )</c>) limiting the threads that run this time:
		/// workgroups past it return at once (0 = the kernel costs almost nothing, e.g. while a room sleeps).
		/// </summary>
		public string Count { get; set; }
	}

	/// <summary>
	/// A big per-instance GPU array for kernels (GLSL <c>[Buffer] float Name[n]</c>): <c>[Buffer( 16384 )] public float[] Depth;</c>
	/// holds up to 64M scalars (MB-scale simulation state), zeroed on spawn, kept across hot reloads while its layout
	/// stays, never saved or replicated. Read and write elements anywhere in this component (<c>Depth[i]</c>,
	/// <c>Depth.Length</c>); other components read elements (<c>flood.Depth[i]</c>).
	/// </summary>
	[AttributeUsage( AttributeTargets.Property | AttributeTargets.Field )]
	public sealed class BufferAttribute : Attribute { public BufferAttribute( int length ) { } }

	/// <summary>
	/// Workgroup memory of this type's kernels (GLSL <c>shared</c>): <c>[Shared( 256 )] float[] Sums;</c> is one array
	/// per workgroup, visible to its threads (Kernel.Barrier between writes and reads). Only kernels (and what they call)
	/// use it. At most 32 KB per type.
	/// </summary>
	[AttributeUsage( AttributeTargets.Property | AttributeTargets.Field )]
	public sealed class SharedAttribute : Attribute { public SharedAttribute() { } public SharedAttribute( int length ) { } }

	/// <summary>
	/// Every <c>for</c> / array <c>foreach</c> loop written in this method (not in what it calls) stays a loop:
	/// <c>[[dont_unroll]]</c>, as <c>Loop.Rolled( n )</c> on its bound. One copy of the body instead of one per iteration.
	/// </summary>
	[AttributeUsage( AttributeTargets.Method | AttributeTargets.Constructor )]
	public sealed class RolledAttribute : Attribute { }

	/// <summary>Every loop written in this method asks to be unrolled (<c>[[unroll]]</c>), as <c>Loop.Unrolled( n )</c>.</summary>
	[AttributeUsage( AttributeTargets.Method | AttributeTargets.Constructor )]
	public sealed class UnrolledAttribute : Attribute { }

	/// <summary>
	/// #include a GLSL file (relative to the .gs file, the project, or an engine include) into the generated GLSL of
	/// this class, so [Glsl]-bound members can use what it declares.
	/// </summary>
	[AttributeUsage( AttributeTargets.Class | AttributeTargets.Struct, AllowMultiple = true )]
	public sealed class IncludeAttribute : Attribute { public IncludeAttribute( string path ) { } }

	/// <summary>
	/// Binds a member to GLSL: the compiler emits the template instead of compiling the member. Placeholders:
	/// <c>{this}</c> the receiver, <c>{0}</c>.. the arguments, <c>{value}</c> the assigned value (setters),
	/// <c>{entity}</c>/<c>{inst}</c> the entity id / instance index of another component (Remote templates),
	/// <c>{0:key}</c> an input action or key name as a key code, <c>{0:hash}</c> a string's FNV-1a hash,
	/// <c>{0:sound}</c> a sound path's index, <c>{action:Name}</c> the key of an input action.
	/// Usable in game code too, to call functions of an included GLSL file.
	/// </summary>
	[AttributeUsage( AttributeTargets.Method | AttributeTargets.Property | AttributeTargets.Field | AttributeTargets.Constructor )]
	public sealed class GlslAttribute : Attribute
	{
		public GlslAttribute( string template ) { }
		/// <summary>The template when the receiver is another entity's component.</summary>
		public string Remote { get; set; }
		/// <summary>The result is assignable (swizzles, struct fields).</summary>
		public bool Lvalue { get; set; }
	}

	/// <summary>Setter template of a property (<c>{this}</c>, <c>{value}</c>).</summary>
	[AttributeUsage( AttributeTargets.Property )]
	public sealed class GlslSetAttribute : Attribute { public GlslSetAttribute( string template ) { } }

	/// <summary>The GLSL type a struct maps to (vec3, vec4, uint, a struct name...).</summary>
	[AttributeUsage( AttributeTargets.Struct | AttributeTargets.Class | AttributeTargets.Enum )]
	public sealed class GlslTypeAttribute : Attribute { public GlslTypeAttribute( string type ) { } }

	/// <summary>Members of this class map to GLSL functions/variables of the same name (raw GLSL API).</summary>
	[AttributeUsage( AttributeTargets.Class )]
	public sealed class GlslBuiltinsAttribute : Attribute { }

	/// <summary>A member the compiler implements itself (Scene.All, Get, IsValid...).</summary>
	[AttributeUsage( AttributeTargets.Method | AttributeTargets.Property )]
	public sealed class GlslIntrinsicAttribute : Attribute { public GlslIntrinsicAttribute( string name ) { } }

	/// <summary>
	/// A component declared in a .glsl file of the project (GPU# generates these declarations so .gs code can read
	/// GLSL components and send them messages). Not compiled by GPU#.
	/// </summary>
	[AttributeUsage( AttributeTargets.Class )]
	public sealed class GlslComponentAttribute : Attribute { public GlslComponentAttribute( string file ) { } }

	/// <summary>Engine component types that are entity ids in GLSL (ModelRenderer...): usable as [Property] references.</summary>
	[AttributeUsage( AttributeTargets.Struct | AttributeTargets.Class )]
	public sealed class GlslEntityAttribute : Attribute { }
}
