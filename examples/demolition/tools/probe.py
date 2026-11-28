import json,sys
d=json.load(open(sys.argv[1]))
b=[c for c in d if c['type']=='BlastBody']
g=[c for c in d if c['type']=='Demolition'][0]
mv=sorted(x['Moved'] for x in b)
print('pieces',len(b),'moved max %.3f p50 %.3f'%(mv[-1],mv[len(mv)//2]),'speed max %.3f'%max(x['Speed'] for x in b))
print({k:g[k] for k in ['Down','Outside','Touched','Moving','BrokenPieces','WeldsHolding','WeldsSnapped','WeldsCut','ProtectedHits','BlastImpulse','Score','Settled','Fired','ArmedNow','DelayTicks','SinceFired']})
print({k:g[k] for k in g if k.startswith('Phys')})
