#!/bin/sh
# usage: prof.sh <project> <frames> : profile scopes over 0.3 ms plus the animation ones
cd /Users/ardivaba/workspace/agpu
SGPU_GPU_PROFILE=1 build/sgpu-player $1 --tools .toolchain --headless --frames $2 --dt 0.016666 --width 960 --height 540 2>&1 | grep "SGPU_PROFILE\|SGPU_CPU_PROFILE\|SGPU_RESULT\|error\|CPU components" | node -e '
let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{for(const l of s.split("\n")){const m=/SGPU_PROFILE (\{.*\})/.exec(l);if(!m){if(l.trim())console.log(l.slice(0,300));continue;}const j=JSON.parse(m[1]);if(j.mean_ms>0.3||/Animate|anim|pose|skin|event:/i.test(j.scope))console.log(j.scope.padEnd(34),"mean",j.mean_ms.toFixed(3),"self",j.self_ms.toFixed(3),"calls",j.calls_per_frame.toFixed(2));}})'
