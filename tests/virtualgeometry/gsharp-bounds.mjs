#!/usr/bin/env node
// CPU-only contract tests. Supply a private gsc.dll; never replaces the installed compiler or starts Vulkan.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const compiler=path.resolve(process.argv[2] || path.join(root,'tests/out/virtualgeometry/gsharp/gsc.dll'));
const dotnet=path.join(root,'sgpu/.tools/dotnet/dotnet.exe');
const out=path.join(root,'tests/out/virtualgeometry/gsharp-contracts');
fs.mkdirSync(out,{recursive:true});
const tests=[
  ['local-bounds',true,`public sealed class BoundsProbe : GpuComponent {
    [Property] public float Expansion { get; set; } = 3f;
    [Draw(TwoSided=true)] GeometryBounds Envelope(in GeometryBounds input) {
      var b=input; b.Center+=new Vector3(0,0,1); b.Radius+=Expansion; b.Error*=2f;
      b.Visible=input.SourceMax>=input.SourceMin; b.Valid=true; return b;
    }
    [Draw] Color Pixel(in Surface surface) { if(Render.IsDepthPass) return Color.Black; return Color.White; }
  }`,['[Draw(TwoSided)] SgGeometryBounds Envelope','sgIsDepthPass','.radius','.visible']],
  ['state-write',false,`public sealed class InvalidBounds : GpuComponent {
    [State] public float Changed;
    [Draw] GeometryBounds Envelope(in GeometryBounds input) { Changed=1; return input; }
  }`,["can't change 'Changed'"]],
  ['wrong-return',false,`public sealed class InvalidReturn : GpuComponent {
    [Draw] float Envelope(in GeometryBounds input) { return 1; }
  }`,['a geometry bounds [Draw] method']],
  ['wrong-direction',false,`public sealed class InvalidDirection : GpuComponent {
    [Draw] GeometryBounds Envelope(ref GeometryBounds input) { return input; }
  }`,['a geometry bounds [Draw] method']],
];
for(const [name,success,source,needles] of tests) {
  const file=path.join(out,name+'.gs'); fs.writeFileSync(file,source);
  const run=spawnSync(dotnet,[compiler,'--check',file],{encoding:'utf8',windowsHide:true});
  const result=(run.stdout||'')+(run.stderr||'');
  fs.writeFileSync(path.join(out,name+'.log'),result);
  if((run.status===0)!==success || needles.some(n=>!result.includes(n))) throw Error(name+': '+result);
  console.log('PASS '+name);
}
