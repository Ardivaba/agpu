#!/bin/sh
# run.sh NAME SHOTS SCRIPT : scripted editor run on a private copy of the demo project, prints condensed scene lines
cd /Users/ardivaba/workspace/agpu/editor-rs
T=/private/tmp/claude-501/-Users-ardivaba-sgpu-public/89eb7c67-14ce-43bd-8d28-1612ca524663/scratchpad/scene-team
rm -f $T/layout-$1.json
AGPU_LAYOUT_FILE=$T/layout-$1.json lockf -k .build.lock tools/shoot.py shots/$1 $2 -- ${PROJECT:-$T/proj} --origin 6,0 $EXTRA --script "$3" 2>&1 | grep -E "AGPU_SCENE|AGPU_RESULT|front|shot|killed" | python3 -c "
import sys,json
r=lambda v:[round(x,2) for x in v]
for l in sys.stdin:
    if l.startswith('AGPU_SCENE'):
        d=json.loads(l[11:]); c=d['camera']; print('SCENE cam',r(c['position']),'yaw',round(c['yaw'],2),'pitch',round(c['pitch'],2),'focus',round(c['focus'],2),'sel',d['selection'],d['front'],d['mode'],d['space'],'snap',d['snapping'],'ev',d['events'],'picks',d['picks'],'rects',d['rect_selects'],'drags',d['drags'],'pose_ms',round(d['pose_readback_ms'],2),'render_ms',round(d['scene_render_ms'],2),'verts',d['overlay_vertices'],'gamecam',d.get('game_camera') and r(d['game_camera']))
        for e in d['entities']:
            doc=e['document']; live=e['live']
            print('   ',e['id'],'doc',r(doc['position']),r(doc['rotation']),r(doc['scale']),'| live',live and r(live['position']),live and r(live['rotation']),live and r(live['scale']))
    elif l.startswith('AGPU_RESULT'):
        d=json.loads(l[12:]); print('RESULT fps',d['fps'],'interval',d['interval_ms'],'step',d['game_step_ms'],'cpu',d['cpu_percent'],'view',d['view'])
    else: print(l.strip()[:300])
"
grep -E "panicked|invalid message|not in view|could not|error:|gizmo-drag:" -A2 shots/$1.log | head -12
