"""A cardboard box, an open one, a parachute and a television, cut down for the site and packed the way the cat is (see art/README.md for whose they are).
blender -b --factory-startup --python boxes.py -- models/boxes/cardboard-boxes.glb models/boxes/army-parachute.glb models/tv/television_02/television_02.gltf public_dir picture_dir
x is across, y is up, z is towards you. The closed box is 1 by 1 by 1, for the page to stretch. The open one is 1.5 wide. The television is 1 wide and stands on y = 0."""
import bpy, bmesh, sys, json, math, struct
import numpy as np
from mathutils import Matrix, Vector
boxes, chute, tv, out, pics = sys.argv[sys.argv.index('--') + 1:]
def load(path, name=''):
    bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=path); o = next(o for o in bpy.data.objects if o.type == 'MESH' and name in o.name)
    o.data.transform(o.matrix_world); o.parent = None; o.matrix_world = Matrix(); return o
def thin(o, ratio):
    bpy.context.view_layer.objects.active = o; m = o.modifiers.new('d', 'DECIMATE'); m.ratio = ratio; bpy.ops.object.modifier_apply(modifier='d')
def arrays(o):
    me = o.data; me.calc_loop_triangles(); uv = me.uv_layers[0].data; n = me.corner_normals; seen, P, N, U, T = {}, [], [], [], []
    for t in me.loop_triangles:
        for l in t.loops:
            v = me.vertices[me.loops[l].vertex_index].co; k = (me.loops[l].vertex_index, *(round(x, 2) for x in n[l].vector), *(round(x, 4) for x in uv[l].uv))
            if k not in seen: seen[k] = len(P); P.append((v.x, v.z, -v.y)); N.append((n[l].vector.x, n[l].vector.z, -n[l].vector.y)); U.append(uv[l].uv[:])
            T.append(seen[k])
    return np.array(P), np.array(N), np.array(U), np.array(T)
def pixels(name): im = next(i for i in bpy.data.images if name in i.name); W, H = im.size; p = np.empty(W * H * 4, 'f4'); im.pixels.foreach_get(p); return p.reshape(H, W, 4)
def picture(name, change, size, of='Image_0'):
    p = pixels(of); H, W = p.shape[:2]; p[..., :3] = np.clip(change(p[..., :3]), 0, 1)
    n = bpy.data.images.new('n', W, H); n.pixels.foreach_set(p.ravel()); n.scale(size, size); n.file_format = 'PNG'; n.save(filepath=f'{pics}/{name}.png')
things = {}
o = load(boxes, 'medium'); me = o.data; uv = me.uv_layers[0].data; big = lambda f: f.area > 300
for f in me.polygons:
    if not big(f): continue
    for l in f.loop_indices:
        v = me.vertices[me.loops[l].vertex_index].co; down = 1 - (v.z - .2) / 31.7
        # A clean side for the label to go on (it is one of the bigger box's), and both ends are the end somebody wrote on.
        if f.normal.x > .9: uv[l].uv = .281 + down * .118, .425 - (v.y + 27.4) / 54.8 * .140
        elif abs(f.normal.y) > .9: across = (v.x + 11.9) / 23.8; across = 1 - across if f.normal.y > 0 else across; uv[l].uv = .879 + down * .092, .866 - across * .098
o.data.transform(Matrix.Rotation(-math.pi / 2, 4, 'Z')); P, N, U, T = arrays(o); lo, hi = P.min(0), P.max(0); things['box'] = ((P - (lo + hi) / 2) / (hi - lo), N, U, T)
# New cardboard, and nothing written on it. Nobody could read it, and it was never tuna.
def fresh(c):
    H, W = c.shape[:2]; at = lambda x, y, w, h: (slice(H - round((y + h) * H / 1024), H - round(y * H / 1024)), slice(round(x * W / 1024), round((x + w) * W / 1024)))
    for x, y, w, h, fx, fy in ((904, 126, 86, 158, 470, 224), (140, 458, 156, 104, 460, 222)):
        to, a = at(x, y, w, h), c[at(fx, fy, h, w) if h > w else at(fx, fy, w, h)]; a = np.rot90(a) if h > w else a; a = a[:to[0].stop - to[0].start, :to[1].stop - to[1].start]; b = c[to]
        u, v = np.linspace(0, 1, a.shape[1]), np.linspace(0, 1, a.shape[0])[:, None]; soft = np.clip(np.minimum(np.minimum(u, 1 - u), np.minimum(v, 1 - v)) * 9, 0, 1)[..., None]
        c[to] = b + (a * (np.median(b, (0, 1)) / np.median(a, (0, 1))) - b) * soft
    l = c.mean(-1, keepdims=True); t = np.clip((l - .16) / .16, 0, 1); return c * (1 + .52 * t) * np.array((1.02, 1., .97))
picture('box', fresh, 1024)
o = load(boxes, 'Open'); P, N, U, T = arrays(o); lo, hi = np.array((-92.4, 0, -24.1)), np.array((-44.2, 40.5, 24.1)); P = (P - ((lo[0] + hi[0]) / 2, 0, 0)) * 1.5 / 48.2
# The flap in front hangs down, or there would be no seeing what is in it.
tips = (P[:, 1] > 1.7) & (P[:, 2] > 1); flap = np.unique(T.reshape(-1, 3)[tips[T].reshape(-1, 3).any(1)]); a = math.radians(-139); turn = np.array(((1, 0, 0), (0, math.cos(a), math.sin(a)), (0, -math.sin(a), math.cos(a)))); hinge = np.array((0, 1.26, .765))
P[flap] = (P[flap] - hinge) @ turn.T + hinge; N[flap] = N[flap] @ turn.T; print('FLAP', len(flap), P[flap].min(0), P[flap].max(0)); things['open'] = (P, N, U, T)
o = load(chute); picture('chute', lambda c: np.repeat(c.mean(-1, keepdims=True) / .30 * .72, 3, 2), 512); me = o.data; bm = bmesh.new(); bm.from_mesh(me); bm.verts.ensure_lookup_table(); part = set()
WIDE, HANG = 1.62, .95                                                                    # how much bigger it is than it was, and how far its hem is above the box
for v in bm.verts:
    if v.index in part: continue
    st, mine = [v], []; part.add(v.index)
    while st:
        x = st.pop(); mine.append(x)
        for e in x.link_edges:
            y = e.other_vert(x)
            if y.index not in part: part.add(y.index); st.append(y)
    # The cords all met in one point. They go to the corners of the box instead.
    cord = min(x.co.z for x in mine) < -.9
    if cord: top = max(mine, key=lambda x: x.co.z).co.copy(); corner = Vector((math.copysign(.68, top.x), math.copysign(.44, top.y)))
    for x in mine:
        if cord and x.co.z < 0: x.co.xy = corner + x.co.xy * 1.2; x.co.z = -.03
        else: x.co.xy *= WIDE; x.co.z = HANG + (x.co.z - .317) * WIDE * .92
bm.to_mesh(me); thin(o, .55); P, N, U, T = arrays(o); lost = np.linalg.norm(N, axis=1) < .5; N[lost] = P[lost] * (1, 0, 1) / np.linalg.norm(P[lost] * (1, 0, 1), axis=1, keepdims=True); things['chute'] = (P, N, U, T); print('CHUTE', things['chute'][0].min(0), things['chute'][0].max(0))

o = load(tv); me = o.data; uv = me.uv_layers[0].data; bm = bmesh.new(); bm.from_mesh(me); L = bm.loops.layers.uv.active
# The sunburst goes, to make room for the controls.
gone = [f for f in bm.faces if all(265 < l[L].uv.x * 1024 < 318 and 150 < (1 - l[L].uv.y) * 1024 < 362 for l in f.loops)]; print('SUNBURST', len(gone)); bmesh.ops.delete(bm, geom=gone, context='FACES'); bm.to_mesh(me)
P, N, U, T = arrays(o); P = (P - (P[:, 0].mean() * 0 - .002, P[:, 1].min(), 0)) / .4; things['tv'] = (P, N, U, T); print('TV', P.min(0), P.max(0))
glass = (U[:, 0] > .684) & (U[:, 1] > .758); print('GLASS', P[glass].min(0), P[glass].max(0))
# It was grey. The tin is cream now and the plastic is the brown of an old radio.
im = bpy.data.images.load(tv.replace('television_02.gltf', 'textures/television_02_arm_1k.jpg')); im.name = 'shade'; dim = pixels('shade')[..., :1]
def retro(c):
    # The sockets that were behind it, and the name of a company that never was.
    for x, y, w, h in ((464, 630, 52, 200), (276, 456, 19, 92)): a = c[1024 - y - h:1024 - y, x:x + w]; a[:] = np.median(a, (0, 1)) if w < 20 else (.72, .72, .72); d = dim[1024 - y - h:1024 - y, x:x + w]; d[:] = np.median(d)
    l = c.mean(-1, keepdims=True); tin = np.clip((l - .38) / .14, 0, 1); return ((l / .72) ** 1.2 * np.array((.94, .80, .63)) * tin + (l ** 1.05) * 1.35 * np.array((1.12, .92, .82)) * (1 - tin)) * (.35 + .65 * dim)
picture('tv', retro, 1024, 'diff')

head, body = dict(parts={}), b''
for name, (P, N, U, T) in things.items():
    assert len(P) < 65536 and np.abs(P).max() < 4
    for k, a in dict(position=np.c_[np.round(P / 4 * 32767), np.zeros(len(P))].astype('<i2'), normal=np.c_[np.round(np.clip(N, -1, 1) * 127), np.zeros(len(N))].astype('i1'), uv=np.round(np.clip(np.c_[U[:, 0], 1 - U[:, 1]], 0, 1) * 65535).astype('<u2'), index=T.astype('<u2')).items():
        while len(body) % 4: body += b'\0'
        head['parts'][f'{name}.{k}'] = [len(body), a.size]; body += a.tobytes()
    print('PACKED', name, len(P), 'verts', len(T) // 3, 'tris')
h = json.dumps(head, separators=(',', ':')).encode(); h += b' ' * (-len(h) % 4); open(f'{out}/boxes.bin', 'wb').write(struct.pack('<I', len(h)) + h + body); print('PACKED', round((len(h) + len(body)) / 1024), 'KB')
