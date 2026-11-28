# usage: mkreal.py [key=value ...]
#  -> skytest_real/{look,raw,depth}: a private copy of the laid-out town.json (paths re-rooted, the FPS camera entity
# dropped) with environment.json applied, to test the look before the layout's generator picks it up.
# Overrides: sun=x,y,z sunint=f amb=r,g,b soft=f sdist=f bloom=f mat.<name>=r,g,b  campos=x,y,z,dx,dy,dz fov=f noshift=1
import os as _os; AGPU = _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "../../../.."))   # the repository root
import json, os, sys
R=AGPU+'/examples/frontier/'; D=R+'out/town/'
s=json.load(open(R+'town.json'))
ep=D+'environment.json'
ej=json.load(open(ep)); s['environment']=ej.get('environment',s['environment'])
for m in s['materials']: m.update(ej.get('materials',{}).get(m['name'],{}))
kv=dict(a.split('=',1) for a in sys.argv[1:])
f=lambda v:[float(x) for x in v.split(',')]
e=s['environment']
if 'sun' in kv: e['sun']['direction']=f(kv['sun'])
if 'sunint' in kv: e['sun']['intensity']=float(kv['sunint'])
if 'suncol' in kv: e['sun']['color']=f(kv['suncol'])
if 'amb' in kv: e['ambient']=f(kv['amb'])
if 'sdist' in kv: e['shadows']['distance']=float(kv['sdist'])
if 'soft' in kv: e['shadows']['softness']=float(kv['soft'])
if 'bloom' in kv: e['bloom']['intensity']=float(kv['bloom'])
for k,v in kv.items():
    if k.startswith('mat.'):
        for m in s['materials']:
            if m['name']==k[4:]: m['color']=f(v)+[1]
for k,v in kv.items():
    if k.startswith('tint.'):
        for x in s['entities']:
            if x.get('name')==k[5:]: x['tint']=f(v)
# per-name tints the look proposes (environment.json "tints"), until the layout's generator applies them itself
for x in s['entities']:
    t=ej.get('tints',{}).get(x.get('name'))
    if t and 'tint' not in x: x['tint']=t
if 'campos' in kv:
    cp=f(kv['campos']); s['camera'].update(position=cp[:3],target=[cp[0]+cp[3],cp[1]+cp[4],cp[2]+cp[5]])
if 'fov' in kv: s['camera']['fov']=float(kv['fov'])
if 'noshift' in kv: s['camera'].pop('shift',None)
s['entities']=[x for x in s['entities'] if 'components' not in x]
for m in s['meshes']:
    for k in ('gltf','obj'):
        if k in m: m[k]='../../../../'+m[k]
for m in s['materials']:
    if 'texture' in m: m['texture']='../../../../'+m['texture']
PJ='{ "info": { "name": "Town look test (real layout)" }, "renderpass": [ { "type": "image", "name": "Image", "file": "%s", "inputs": [ { "channel": 0, "type": "scene" }, { "channel": 1, "type": "scene_depth" } ] } ], "sgpu": { "scene": "scene.json" } }'
for name,img in (('look','../../skytest/image.glsl'),('raw','image.glsl'),('depth','image.glsl')):
    d=D+'skytest_real/'+name; os.makedirs(d,exist_ok=True)
    json.dump(s,open(d+'/scene.json','w'))
    open(d+'/project.json','w').write(PJ%img)
open(D+'skytest_real/raw/image.glsl','w').write('void mainImage(out vec4 fragColor, in vec2 fragCoord) { fragColor = vec4(texture(iChannel0, fragCoord / iResolution.xy).rgb, 1.0); }\n')
open(D+'skytest_real/depth/image.glsl','w').write('''// depth as 16 bits of log2: t = (log2(d) + 4) / 16 in R (high byte) and G (low byte); B = 1 where sky
void mainImage(out vec4 fragColor, in vec2 fragCoord)
{
    float d = texture(iChannel1, fragCoord / iResolution.xy).r;
    float t = clamp((log2(max(d, 0.0625)) + 4.0) / 16.0, 0.0, 0.99999);
    float v = floor(t * 65536.0);
    fragColor = vec4(floor(v / 256.0) / 255.0, mod(v, 256.0) / 255.0, d >= 3990.0 ? 1.0 : 0.0, 1.0);
}
''')
