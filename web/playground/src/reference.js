// The reference page and the "about" text. Everything here is taken from docs/gsharp.md,
// src/components/README.md ("CPU components", "Mixed components") and web/README.md: when those change,
// change this. Nothing is listed that the docs don't list.

export const ABOUT = `
<h2>What this page is</h2>
<p>This is the real A&amp;GPU runtime, the same C code as the native engine, compiled to WebAssembly and drawing
through WebGPU. The GPU# compiler runs in the page too (it is a .NET program, also WebAssembly), so what you edit is
compiled here, by the same compiler, into the same GLSL the native engine gets. From there the page makes SPIR-V
(glslang), then WGSL (naga), and WebGPU compiles that for your GPU.</p>
<p><b>One thing is different on the web.</b> A <code>CpuComponent</code> (and the CPU side of a
<code>MixedComponent</code>) is JavaScript here. The native engine compiles the same generated code as C++ into a
library for the game. The right-hand pane shows the JavaScript, because that is what runs in this page.</p>
<h3>Limits</h3>
<ul>
<li>It needs WebGPU: a recent Chrome or Edge, Firefox on Windows, or Safari 26.</li>
<li>After a save, the browser has to compile the changed shaders. That takes a moment the first time; the game keeps
running the old version until the new one is ready.</li>
<li>CPU components are new. Today they can use their own fields, their transform, <code>Time</code>,
<code>Input</code> and the maths. Natively they exist on macOS only so far.</li>
<li>Your project is kept in this browser (local storage), nowhere else. Use <b>Project &rarr; Export</b> to keep a copy.</li>
</ul>
<h3>Mock mode</h3>
<p>With <code>?mock</code> in the address the page runs without the engine: a 2D drawing stands in for the game and
the generated code comes from a table made beforehand with the native compiler. It is for working on the page itself.</p>`;

export const REFERENCE = `
<h2>Reference</h2>
<p class="dim">What exists today, by side. The full language reference is <code>docs/gsharp.md</code> in the repository.</p>

<h3>A component</h3>
<pre>[Title( "Spinner" ), Category( "Playground" )]
public sealed class Spinner : CpuComponent      // or GpuComponent, or MixedComponent
{
	[Property, Range( 0, 720 )] public float Speed { get; set; } = 90;   // saved in the scene
	[State] public float Spun;                                            // lives while the game runs

	protected override void OnFixedUpdate()
	{
		WorldRotation = Rotation.FromYaw( Speed * Time.Delta ) * WorldRotation;
		Spun += Speed * Time.Delta;
	}
}</pre>
<p>One class per component type, in <code>Code/&lt;Name&gt;.gs</code>. The scene (<code>scene.json</code>) says
which objects carry it and with which property values. Units inside a component are s&amp;box's: inches, X forward,
Y left, Z up, angles in degrees. The scene file uses metres with Y up.</p>

<h3>On both sides</h3>
<table class="mini wide">
<tr><td>Fields</td><td><code>[Property]</code> (saved in the scene, shown in the inspector; <code>Range( min, max )</code>, <code>Title</code>, <code>Description</code>), <code>[State]</code> (per instance, not saved). Types: <code>float int uint bool Vector2 Vector3 Vector4 Color Angles Rotation</code>, fixed arrays.</td></tr>
<tr><td>Callbacks</td><td><code>OnStart()</code> first tick of a new instance &middot; <code>OnFixedUpdate()</code> every tick &middot; <code>OnUpdate()</code> every frame &middot; <code>OnDestroy()</code></td></tr>
<tr><td>This object</td><td><code>WorldPosition</code>, <code>WorldRotation</code>, <code>WorldScale</code> (read and write), <code>Enabled</code></td></tr>
<tr><td>Time</td><td><code>Time.Delta</code>, <code>Time.Now</code></td></tr>
<tr><td>Input</td><td><code>Input.Down( "Run" )</code>, <code>Input.Pressed( ... )</code> (action names, or key names such as <code>"uparrow"</code>)</td></tr>
<tr><td>Maths</td><td><code>MathF</code> (<code>Sin Cos Abs Exp</code>...), <code>Vector3</code> (<code>Up Left Forward</code>, <code>Length</code>, <code>Normal</code>, <code>Lerp</code>, operators), <code>Rotation.FromYaw</code>, <code>Angles</code></td></tr>
</table>

<h3><span class="k gpu">GpuComponent</span> only</h3>
<table class="mini wide">
<tr><td>Other components</td><td>A property of a component type (<code>[Property] public Spinner Target { get; set; }</code>) and its fields (<code>Target.Spun</code>); <code>Get&lt;T&gt;()</code>; <code>foreach</code> over <code>Scene.All&lt;T&gt;()</code>. Reads only: another component's fields change through its <code>[Message]</code> / <code>[Rpc]</code> methods.</td></tr>
<tr><td>Drawing</td><td><code>[Draw] Color Shade( in Surface s )</code> with <code>Lighting.Standard( s with { Albedo = ... } )</code>; <code>OnRenderPixel</code> for components that draw themselves</td></tr>
<tr><td>Parallel work</td><td><code>[Kernel( Threads = n )]</code>: n GPU threads per instance</td></tr>
<tr><td>Physics</td><td><code>Rigidbody</code>, <code>Physics.RaycastAt</code>, <code>OnPhysicsStep</code>, <code>OnCollisionStart</code> / <code>OnCollisionStop</code></td></tr>
<tr><td>Camera, scene</td><td><code>Camera.Main.WorldPosition / WorldRotation / FieldOfView</code>, <code>Scene.Load</code>, <code>Scene.SetLight</code></td></tr>
<tr><td>Sound</td><td><code>Sound.Play2D</code>, <code>Sound.PlayAt</code>, <code>Sound.Loop</code>; <code>OnAudio</code> for procedural voices</td></tr>
<tr><td>Other</td><td><code>Random</code> (deterministic hashes), <code>Particles</code>, <code>Texture</code> properties, <code>Networking</code></td></tr>
</table>

<h3><span class="k cpu">CpuComponent</span></h3>
<p>The same members and lifecycle, one call per live instance on the game thread, before the tick's GPU work. Its
fields are copied to the GPU every tick, so GPU components read them as usual.</p>
<table class="mini wide">
<tr><td>Can use today</td><td>its own fields, its transform, <code>Time</code>, <code>Input</code>, the maths; loops whose length is data</td></tr>
<tr><td>Not in a CPU component</td><td><code>[Draw]</code> and render hooks, <code>[Kernel]</code>, <code>[Message]</code> / <code>[Rpc]</code>, <code>OnAudio</code>, particles, physics hooks, collision events, <code>Texture</code>, <code>[Local]</code> fields, <code>Camera</code>, <code>Scene</code>, <code>Sound</code></td></tr>
<tr><td>Not yet</td><td>reading other components; seeing a move that physics or another component made to its object; reading GPU-owned state; files, sockets and native libraries (planned: they are what the CPU side is for)</td></tr>
</table>

<h3><span class="k mixed">MixedComponent</span></h3>
<table class="mini wide">
<tr><td>CPU side</td><td><code>OnCpuStart()</code>, <code>OnCpuFixedUpdate()</code>, <code>OnCpuUpdate()</code>, with what a CpuComponent can use</td></tr>
<tr><td>GPU side</td><td>everything else: <code>OnStart</code>, <code>OnFixedUpdate</code>, <code>OnUpdate</code>, <code>[Draw]</code> methods, kernels</td></tr>
<tr><td><code>[Cpu]</code> fields</td><td>owned by the CPU (so is the transform): uploaded after its calls, the GPU reads this tick's value</td></tr>
<tr><td>other fields</td><td>owned by the GPU: the CPU reads them two or three frames late</td></tr>
<tr><td>Careful</td><td>nothing checks who writes what yet: a write from the wrong side is overwritten by the next upload or readback</td></tr>
</table>

<h3>Rules of the language</h3>
<ul>
<li>No heap: no <code>new</code> of a class, no collections or LINQ, no lambdas, no exceptions, no <code>async</code>.</li>
<li>Loops are bounded: <code>for</code> needs a condition; <code>while</code> and <code>do</code> are rejected. No recursion.</li>
<li>No <code>double</code>: write <code>1.0f</code>, not <code>1.0</code>.</li>
<li>Statics are constants. A component writes only its own fields.</li>
<li>C# doesn't let you change one member of a struct property: declare state you change piecewise as a field (<code>[State] public Vector3 Velocity;</code>).</li>
</ul>

<h3>Hot reload</h3>
<p>Saving a file recompiles the project. When it compiles, the new code replaces the old while the game runs, and
every field with the same name and type keeps its value. When it doesn't, the errors are shown at their file and line
and the game keeps running the last version that compiled. New fields start at their defaults; <b>Reset scene</b>
starts every object over.</p>

<h3><span class="for-keys">Keys</span><span class="for-touch">Controls</span></h3>
<table class="mini wide">
<tr class="for-keys"><td><kbd class="mod">E</kbd> or <kbd>F2</kbd></td><td>open or close the code panel</td></tr>
<tr class="for-keys"><td><kbd class="mod">S</kbd></td><td>save the shown file: the engine reloads it</td></tr>
<tr class="for-keys"><td><kbd class="mod">F</kbd></td><td>find in the file</td></tr>
<tr class="for-keys"><td>click the game</td><td>walk: <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> or the arrows, mouse to look, <kbd>Shift</kbd> runs, <kbd>Esc</kbd> releases the mouse</td></tr>
<tr class="for-touch"><td>Code</td><td>the source of the scripts; <b>Save</b> above it saves the shown file and the engine reloads it</td></tr>
<tr class="for-touch"><td>the row under the code</td><td>undo, redo, find in the file, Tab, brackets</td></tr>
<tr class="for-touch"><td>the game</td><td>the stick at its lower left walks (push it to the rim to run), dragging the picture looks around</td></tr>
</table>`;
