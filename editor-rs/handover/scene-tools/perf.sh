#!/bin/sh
# perf.sh NAME PROJECT SCRIPT [SHOT_TIMES]: scripted run, prints the AGPU_PERF sections (last one) as a table
cd /Users/ardivaba/workspace/agpu/editor-rs
T=/private/tmp/claude-501/-Users-ardivaba-sgpu-public/89eb7c67-14ce-43bd-8d28-1612ca524663/scratchpad/scene-team
rm -f $T/layout-$1.json
AGPU_LAYOUT_FILE=$T/layout-$1.json perl -e "alarm shift; exec @ARGV" 150 lockf -k .build.lock tools/shoot.py shots/$1 ${4:-3} -- $2 --origin 6,0 $EXTRA --script "$3" > $T/$1.out 2>&1
python3 - $T/$1.out $1 <<'P'
import sys,json
lines=open(sys.argv[1]).read().splitlines()
perf=[l for l in lines if l.startswith('AGPU_PERF')]
res=[l for l in lines if l.startswith('AGPU_RESULT')]
print('==',sys.argv[2], 'fps', json.loads(res[-1][12:])['fps'] if res else '?', [l for l in lines if 'killed' in l or 'never ran' in l])
for i,pl in enumerate(perf):
    d=json.loads(pl[10:]); print(' -- perf',i)
    for k,v in d.items():
        if v['n'] and (v['mean']>0.05 or v['max']>5): print(f"  {k:22s} mean {v['mean']:8.3f}  p99 {v['p99']:8.2f}  max {v['max']:8.1f}  over50 {v['over50']:3d}  n {v['n']}")
P
