"""Clean up "Toon Cat FREE" (Omabuarts Studio, CC BY 4.0), smooth it, and write it out for the site.
blender -b --factory-startup --python cat_build.py -- ../models/toon-cat-free.glb out_dir"""
import bpy, bmesh, sys, os, json
import numpy as np
from mathutils import Vector
src, out = sys.argv[-2:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
me = next(o for o in bpy.data.objects if o.type == 'MESH' and not o.name.startswith('Ico'))
arm.data.pose_position = 'REST'; bpy.context.view_layer.update()
ORG, SC = Vector((0, 18990, -11330)), 1 / 200
conv = lambda p: (p - ORG) * SC                       # x left, y up, z forward (glTF axes)
keep = [b for b in arm.data.bones if not any(k in b.name for k in ('_root', 'root_01', 'IK', 'CTRL'))]
short = lambda n: n.rsplit('_', 1)[0].replace('FL', 'F.L')
bones = []
for b in keep:
    par = b.parent.name if b.parent and b.parent in keep else None
    bones.append(dict(name=short(b.name), parent=short(par) if par else None, p=[round(x, 5) for x in conv(arm.matrix_world @ b.head_local)], t=[round(x, 5) for x in conv(arm.matrix_world @ b.tail_local)]))
idx = {b['name']: i for i, b in enumerate(bones)}
gmap = {g.index: idx.get(short(g.name)) for g in me.vertex_groups}
bm = bmesh.new(); bm.from_mesh(me.data)
bmesh.ops.transform(bm, matrix=me.matrix_world, verts=bm.verts)
for v in bm.verts: v.co = conv(v.co)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5); bm.verts.ensure_lookup_table()
seen, parts = set(), []
for v in bm.verts:
    if v.index in seen: continue
    st, comp = [v], []; seen.add(v.index)
    while st:
        x = st.pop(); comp.append(x.index)
        for e in x.link_edges:
            y = e.other_vert(x)
            if y.index not in seen: seen.add(y.index); st.append(y)
    parts.append(comp)
parts.sort(key=len, reverse=True)
body = set(parts[0])
info = []
for p in parts[1:]:
    c = np.array([bm.verts[i].co[:] for i in p]); info.append((len(p), c.min(0).round(3).tolist(), c.max(0).round(3).tolist()))
print('PARTS', info)
tb = bm.copy(); tb.verts.ensure_lookup_table(); trim = {i for q in parts[1:] if len(q) == 34 for i in q}  # the teeth
bmesh.ops.delete(tb, geom=[v for v in tb.verts if v.index not in trim], context='VERTS'); bmesh.ops.triangulate(tb, faces=tb.faces); bmesh.ops.recalc_face_normals(tb, faces=tb.faces); tb.normal_update(); tb.verts.index_update()
trimP = np.array([v.co[:] for v in tb.verts], 'f4'); trimN = np.array([v.normal[:] for v in tb.verts], 'f4'); trimT = np.array([[v.index for v in f.verts] for f in tb.faces], 'i4')
bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.index not in body], context='VERTS')
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
bmesh.ops.join_triangles(bm, faces=bm.faces, angle_face_threshold=1.0, angle_shape_threshold=1.2, cmp_seam=False, cmp_sharp=False, cmp_uvs=False, cmp_vcols=False, cmp_materials=False)
print('BODY verts', len(bm.verts), 'faces', len(bm.faces), 'boundary', sum(e.is_boundary for e in bm.edges))
# The lips are modelled one on top of the other, and smoothing opens a ledge between them. So the chin goes back a little and
# the two cushions of the muzzle come down over it, which is how a cat keeps its mouth shut.
jaw = {g.index for g in me.vertex_groups if short(g.name) == 'mouth'}; dl = bm.verts.layers.deform.active
ins = bm.verts.layers.float.new('inside')
for v in bm.verts:
    x, y, z = v.co; ax, w = abs(x), sum(v[dl].get(g, 0) for g in jaw)
    within = z > .97 and ax < .18 and .28 < y < .372 and (abs(v.normal.y) > .9 or (z < 1.05 and ax < .172))
    v[ins] = within
    if within and w < .5 and z > 1.1: v.co.y += .012
    if w > .3: v.co.z -= .030 * w; v.co.x *= 1 - .10 * w; v.co.y -= .004 * w
    elif not within and .30 < y < .372 and z > 1.10 and ax < .16: v.co.y -= .030 if ax > .03 else .018; v.co.z += .005
bm.normal_update()
nm = bpy.data.meshes.new('body'); bm.to_mesh(nm); ob = bpy.data.objects.new('body', nm); bpy.context.scene.collection.objects.link(ob)
for g in me.vertex_groups: ob.vertex_groups.new(name=g.name)
os.makedirs(out, exist_ok=True)
def dump(level):
    ob.modifiers.clear()
    m = ob.modifiers.new('s', 'SUBSURF'); m.levels = level; m.render_levels = level
    dg = bpy.context.evaluated_depsgraph_get(); ev = ob.evaluated_get(dg); d = ev.to_mesh(); d.calc_loop_triangles()
    n = len(d.vertices); P = np.empty(n * 3, 'f4'); d.vertices.foreach_get('co', P); P = P.reshape(-1, 3)
    N = np.empty(n * 3, 'f4'); d.vertices.foreach_get('normal', N); N = N.reshape(-1, 3)
    T = np.empty(len(d.loop_triangles) * 3, 'i4'); d.loop_triangles.foreach_get('vertices', T); T = T.reshape(-1, 3)
    I = np.zeros((n, 4), 'u1'); W = np.zeros((n, 4), 'f4')
    for v in d.vertices:
        g = [(gmap[x.group], x.weight) for x in v.groups if gmap.get(x.group) is not None and x.weight > 1e-4]
        g.sort(key=lambda x: -x[1]); g = g[:4]; s = sum(w for _, w in g) or 1
        if not g: g = [(0, 1.)]; s = 1
        for k, (b, w) in enumerate(g): I[v.index, k] = b; W[v.index, k] = w / s
    # How far into the mouth it is: 0 is fur, 1 is not, and the lips are half way.
    M = np.empty(n, 'f4'); d.attributes['inside'].data.foreach_get('value', M)
    return P, N, T, I, W, M
np.savez(out + '/raw.npz', trimP=trimP, trimN=trimN, trimT=trimT, **{f'{k}{l}': a for l in (1, 2) for k, a in zip('PNTIWM', dump(l))})
json.dump(bones, open(out + '/bones.json', 'w'))
print('BONES', len(bones), [b['name'] for b in bones])
