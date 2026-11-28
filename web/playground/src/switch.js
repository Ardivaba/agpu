// The one-click base class switch: what can be offered for a source, and why not when it can't.
// Offered only where changing the one word leaves a class that compiles (tools/fixtures.mjs compiles every switch of the
// demo's files and the templates natively: the rules here agree with what the compiler said).
import { typesOf } from "./tidy.js";

export const BASES = ["GpuComponent", "CpuComponent", "MixedComponent"];
export const KIND_OF_BASE = { GpuComponent: "gpu", CpuComponent: "cpu", MixedComponent: "mixed" };

// what only exists on the GPU side (src/components/README.md, "Not in a CPU component")
const GPU_ONLY = [
  [/\[\s*Draw\b/, "it has a [Draw] method: drawing only exists on the GPU"],
  [/\[\s*Kernel\b/, "it has a [Kernel]: kernels only exist on the GPU"],
  [/\[\s*(Message|Rpc)\b/, "it has [Message] / [Rpc] methods: not on the CPU"],
  [/\bOn(Audio|Particle|PhysicsStep|PhysicsBody|CollisionStart|CollisionStop|RenderPixel)\b/, "it uses a GPU-only callback (audio, particles, physics or rendering)"],
  [/\[\s*(Buffer|Shared|Local)\b/, "it has [Buffer] / [Shared] / [Local] fields: not on the CPU"],
  [/\b(Texture|DataTexture)\b/, "it uses a texture: not on the CPU"],
  [/\b(Camera|Scene|Physics|Sound|Particles|Render|Lighting|Players|Networking|Audio|Ui)\s*\./, (m) => `it uses ${m[1]}: a CPU component can use its own fields, its transform, Time, Input and the maths today`],
  [/\b(Rigidbody|GetComponent\s*<|Get\s*<)/, "it uses other components or physics bodies: not on the CPU yet"],
];

// text: the source as it is in the editor; types: the project's component type names
export function analyseSwitch(text, types = []) {
  const all = typesOf(text);
  const decl = all.filter((t) => BASES.includes(t.base));
  if (decl.length !== 1 || all.length !== 1) return null;
  const { name, base, at } = decl[0];
  const code = text.replace(/\/\/[^\n]*/g, "");
  let cpuBlock = null;
  for (const [re, why] of GPU_ONLY) { const m = re.exec(code); if (m) { cpuBlock = typeof why === "function" ? why(m) : why; break; } }
  if (!cpuBlock) { const m = new RegExp(`\\bpublic\\s+(${types.filter((t) => t !== name).join("|") || "\\0"})\\s+\\w+`).exec(code); if (m) cpuBlock = `it reads another component (${m[1]}): a CPU component can't do that yet`; }
  const mixedOnly = /\bOnCpu(Start|FixedUpdate|Update)\b/.test(code) || /\[[^\]\n]*\bCpu\b[^\]\n]*\]/.test(code);
  const options = BASES.map((b) => {
    if (b === base) return { base: b, current: true, enabled: true, reason: "" };
    if (base === "MixedComponent" && mixedOnly) return { base: b, enabled: false, reason: `Not a one-word change: ${name} has OnCpu... methods and [Cpu] fields, which only a MixedComponent has. ${b === "GpuComponent" ? "Rename them to OnStart / OnFixedUpdate and drop [Cpu] first." : "Rename them to OnStart / OnFixedUpdate, drop [Cpu] and take the [Draw] method out first."}` };
    if (b === "CpuComponent" && cpuBlock) return { base: b, enabled: false, reason: `Can't run on the CPU as it is: ${cpuBlock}.` };
    return { base: b, enabled: true, reason: "" };
  });
  let hint = "";
  if (base === "MixedComponent" && !mixedOnly) hint = `${name} is a MixedComponent without a CPU side yet: all of it runs on the GPU. Rename the methods that should run on the CPU to OnCpuStart / OnCpuFixedUpdate / OnCpuUpdate, and mark the fields they write with [Cpu].`;
  return { name, base, at, options, hint,
    mixedHint: `As a MixedComponent ${name} compiles as it is, and all of it ${base === "CpuComponent" ? "moves to" : "still runs on"} the GPU. To give it a CPU side, rename the methods that should run there to OnCpuStart / OnCpuFixedUpdate / OnCpuUpdate and mark the fields they write with [Cpu] (see Comet.gs).` };
}
