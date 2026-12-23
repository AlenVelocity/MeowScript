"""A cardboard box, an open one and a parachute, cut down for the site and packed the way the cat is (see art/README.md for whose they are).
blender -b --factory-startup --python boxes.py -- models/boxes/cardboard-boxes.glb models/boxes/army-parachute.glb public_dir picture_dir
x is across, y is up, z is towards you. The closed box is 1 by 1 by 1, for the page to stretch. The open one is 1.5 wide."""
import bpy, bmesh, sys, os, math
import numpy as np
from mathutils import Matrix, Vector
sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from pack import load, arrays, pack
boxes, chute, out, pics = sys.argv[sys.argv.index('--') + 1:]
def thin(o, ratio):
    bpy.context.view_layer.objects.active = o; m = o.modifiers.new('d', 'DECIMATE'); m.ratio = ratio; bpy.ops.object.modifier_apply(modifier='d')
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

pack(things, f'{out}/boxes.bin')
