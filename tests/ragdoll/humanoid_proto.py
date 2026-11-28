# Prototype of the generator's structural humanoid detection (ported to rg_humanoid in src/physics/physics_ragdoll.c).
#   python3 tests/ragdoll/humanoid_proto.py file.glb [...]
import sys, numpy as np, glbskel
SKIP = ["ik_", "_ik", "attach", "twist", "roll", "prop", "weapon", "eye", "jaw", "lip", "brow", "tongue", "teeth", "nub", "helper", "hair", "socket"]
def detect(names, parent, pos):
    n = len(names)
    low = [s.lower() for s in names]
    skip = [any(k in low[j] for k in SKIP) for j in range(n)]
    for j in range(n):
        if parent[j] >= 0 and skip[parent[j]]: skip[j] = True
    kids = [[] for _ in range(n)]
    for j in range(n):
        if parent[j] >= 0 and not skip[j]: kids[parent[j]].append(j)
    # reach: longest path length (m) from the joint down to a leaf
    reach = [0.0] * n
    for j in reversed(range(n)):   # children come after parents in skin order? not guaranteed: iterate to a fixed point
        pass
    order = sorted(range(n), key=lambda j: -depth(parent, j))
    for j in order:
        for c in kids[j]: reach[j] = max(reach[j], reach[c] + np.linalg.norm(pos[c] - pos[j]))
    S = float(np.max(pos.max(0) - pos.min(0)))
    major = lambda j: [c for c in kids[j] if reach[c] + np.linalg.norm(pos[c] - pos[j]) > 0.12 * S]
    main = lambda j: max(kids[j], key=lambda c: reach[c] + np.linalg.norm(pos[c] - pos[j])) if kids[j] else -1
    # pelvis: the first joint (closest to the root) with three major children
    cands = [j for j in sorted(range(n), key=lambda j: depth(parent, j)) if not skip[j] and len(major(j)) >= 3]
    if not cands: return None
    pelvis = cands[0]
    def has_branch(j):   # the chest: the first joint below with two major children (the arms) and some third child or none
        st = [j]
        while st:
            q = st.pop(0)
            if len(major(q)) >= 2: return q
            st += kids[q]
        return -1
    mj = major(pelvis)
    spine0 = next((c for c in mj if has_branch(c) >= 0), -1)
    if spine0 < 0: return None
    legs = sorted([c for c in mj if c != spine0], key=lambda c: -reach[c])[:2]
    if len(legs) < 2: return None
    chest = has_branch(spine0)
    spine = []
    q = chest
    while q != pelvis: spine.append(q); q = parent[q]
    spine.reverse()            # pelvis's child ... chest
    cm = major(chest)
    # arms: the two major children of the chest with the largest reach; the neck: the remaining child that goes up
    up = pos[chest] - pos[pelvis]; up /= np.linalg.norm(up)
    arms = sorted(cm, key=lambda c: -(reach[c] + np.linalg.norm(pos[c] - pos[chest])))[:2]
    rest = [c for c in kids[chest] if c not in arms]
    neck0 = max(rest, key=lambda c: np.dot(pos[c] - pos[chest], up) + reach[c]) if rest else -1
    def chain(j, maxn=8):
        out = [j]
        while kids[out[-1]] and len(out) < maxn:
            if len(kids[out[-1]]) >= 3 and len(out) >= 2: break     # a hand: fingers below
            out.append(main(out[-1]))
        return out
    res = {"pelvis": pelvis, "spine": spine, "chest": chest}
    def chain(j, maxn=8):
        out = [j]
        while kids[out[-1]] and len(out) < maxn:
            if len(kids[out[-1]]) >= 3 and len(out) >= 2: break     # a hand: fingers below
            out.append(main(out[-1]))
        return out
    if neck0 >= 0:
        nc = [neck0]
        while kids[nc[-1]]:
            c = main(nc[-1])
            if reach[c] + np.linalg.norm(pos[c] - pos[nc[-1]]) < 0.03 * S: break
            nc.append(c)
        res["neck"] = nc
    # humanoid: the legs go the other way from the spine
    legdir = sum(pos[chain(l)[-1]] - pos[pelvis] for l in legs); legdir /= np.linalg.norm(legdir)
    if np.dot(legdir, up) > -0.5: return None
    # forward from the feet (foot -> toe), else from the knees' bend, else arbitrary; left = up x forward
    fwd = np.zeros(3)
    for l in legs:
        ch = chain(l)
        if len(ch) > 3: fwd += pos[ch[3]] - pos[ch[2]]
    fwd -= up * np.dot(fwd, up)
    lat0 = pos[legs[0]] - pos[legs[1]]; lat0 -= up * np.dot(lat0, up); lat0 /= np.linalg.norm(lat0)
    if np.linalg.norm(fwd) < 1e-4: fwd = np.cross(lat0, up)
    fwd -= lat0 * np.dot(fwd, lat0); fwd /= np.linalg.norm(fwd)
    lateral = np.cross(up, fwd)
    res_axes = (up, fwd, lateral)
    side = lambda j: "l" if np.dot(pos[j] - pos[pelvis], lateral) > 0 else "r"
    for a in arms:
        ch = chain(a)
        # the hand: the first joint with >= 3 children, or by name, or the last
        h = next((i for i, j in enumerate(ch) if len(kids[j]) >= 3 or "hand" in low[j] or "wrist" in low[j]), len(ch) - 1)
        ch = ch[:h + 1]
        seg = ch[-3:] if len(ch) >= 3 else ch
        res["arm_" + side(a)] = {"clavicle": ch[:-3] if len(ch) > 3 else [], "upper": seg[0], "lower": seg[1] if len(seg) > 1 else -1, "hand": seg[2] if len(seg) > 2 else -1,
                                 "tip": main(seg[-1])}
    for l in legs:
        ch = chain(l)
        res["leg_" + side(l)] = {"thigh": ch[0], "calf": ch[1] if len(ch) > 1 else -1, "foot": ch[2] if len(ch) > 2 else -1, "toe": ch[3] if len(ch) > 3 else -1}
    return res
def depth(parent, j):
    d = 0
    while parent[j] >= 0: j = parent[j]; d += 1
    return d
if __name__ == "__main__":
    for f in sys.argv[1:]:
        js, b, names, parent, bind = glbskel.skeleton(f)
        pos = bind[:, :3, 3]
        r = detect(names, parent, pos)
        nm = lambda x: names[x] if isinstance(x, (int, np.integer)) and x >= 0 else ([names[i] for i in x] if isinstance(x, list) else ({k: nm(v) for k, v in x.items()} if isinstance(x, dict) else None))
        print(f.split("/")[-1], "->", None if r is None else {k: nm(v) for k, v in r.items()})
