#!/usr/bin/env node
// Check the occlusion proof independently of scene rendering: four selected pyramid texels must never report a
// nearer occluder than ANY source pixel touched by a projected rectangle, including odd mip dimensions and sky.
import assert from 'node:assert/strict';
let seed=0x7694ac21;
const random=()=>{ seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return(seed>>>0)/4294967296; };
let cases=0;
for(const [width,height] of [[1,1],[1,97],[127,1],[3,5],[7,11],[31,17],[63,65],[191,107],[320,181],[801,451]]) {
    const levels=[{w:width,h:height,d:Float64Array.from({length:width*height},()=>random()<0.04?0:random())}];
    while(levels.at(-1).w>1 || levels.at(-1).h>1) {
        const src=levels.at(-1),w=Math.max(1,src.w>>1),h=Math.max(1,src.h>>1),d=new Float64Array(w*h);
        for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
            let z=1;
            for(let sy=Math.floor(y*src.h/h);sy<Math.ceil((y+1)*src.h/h);sy++)
                for(let sx=Math.floor(x*src.w/w);sx<Math.ceil((x+1)*src.w/w);sx++) z=Math.min(z,src.d[sy*src.w+sx]);
            d[y*w+x]=z;
        }
        levels.push({w,h,d});
    }
    for(let trial=0;trial<2000;trial++) {
        const xs=[random(),random()].sort((a,b)=>a-b),ys=[random(),random()].sort((a,b)=>a-b);
        const span=Math.max((xs[1]-xs[0])*width,(ys[1]-ys[0])*height);
        const mip=Math.min(levels.length-1,Math.max(0,Math.ceil(Math.log2(Math.max(1,span))))),level=levels[mip];
        let gathered=1,reference=1;
        for(const v of ys) for(const u of xs) gathered=Math.min(gathered,level.d[Math.floor(v*level.h)*level.w+Math.floor(u*level.w)]);
        for(let y=Math.floor(ys[0]*height);y<=Math.floor(ys[1]*height);y++)
            for(let x=Math.floor(xs[0]*width);x<=Math.floor(xs[1]*width);x++) reference=Math.min(reference,levels[0].d[y*width+x]);
        assert.ok(gathered<=reference,`unsafe occlusion ${width}x${height} mip${mip}: ${gathered}>${reference}`);
        cases++;
    }
}
console.log(`PASS ${cases} conservative rectangle/depth checks across odd and degenerate mip dimensions`);
