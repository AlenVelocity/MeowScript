"""The television, taken apart so that its dial turns and its button goes in, and put back together twice: once as it was, and once for a screen
that is taller than it is wide, with the controls underneath (see art/README.md for whose it is).
blender -b --factory-startup --python tv.py -- models/tv/Television_01/Television_01.gltf public_dir picture_dir
It is 1 wide, stands on y = 0, and z = 0 is the front of it. The dial and the button are apart, and 1 is how wide half of the ring around them is."""
import bpy, bmesh, sys, os, math, tempfile
import numpy as np
from mathutils import Matrix
sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from pack import load, arrays, pixels, pack
src, out, pics = sys.argv[sys.argv.index('--') + 1:]
o = load(src); bpy.context.view_layer.objects.active = o; o.select_set(True)
bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.remove_doubles(threshold=1e-5); bpy.ops.mesh.separate(type='LOOSE'); bpy.ops.object.mode_set(mode='OBJECT')
def size(o): P = np.array([v.co for v in o.data.vertices]); return P.min(0), P.max(0)
parts = {}
for o in bpy.context.scene.objects:
    n, (lo, hi) = len(o.data.vertices), size(o); high = lo[2] > .3
    name = {156: 'shell', 130: 'ring' if high else '', 56: 'knob' if high else '', 48: 'push', 100: 'glass', 40: 'foot' if lo[1] < 0 else '', 8: 'panel' if hi[2] < .4 else 'plate'}.get(n, '')
    if name: parts.setdefault(name, []).append(o)
print('PARTS', {k: len(v) for k, v in parts.items()})

# ————— pictures of it, straight on, so that everything you can see shares one texture —————
m = bpy.data.materials.new('flat'); m.use_nodes = True; t = m.node_tree; t.nodes.clear(); new = t.nodes.new
tex = lambda what: (lambda n: (setattr(n, 'image', bpy.data.images.load(src.replace('Television_01.gltf', f'textures/Television_01_{what}_4k.jpg'))), n)[1])(new('ShaderNodeTexImage'))
diff, arm, split, soft, mul, glow, end = tex('diff'), tex('arm'), new('ShaderNodeSeparateColor'), new('ShaderNodeMath'), new('ShaderNodeVectorMath'), new('ShaderNodeEmission'), new('ShaderNodeOutputMaterial')
arm.image.colorspace_settings.name = 'Non-Color'; soft.operation = 'MULTIPLY_ADD'; soft.inputs[1].default_value, soft.inputs[2].default_value = .6, .4; mul.operation = 'MULTIPLY'
for a, b in ((arm.outputs[0], split.inputs[0]), (split.outputs[0], soft.inputs[0]), (diff.outputs[0], mul.inputs[0]), (soft.outputs[0], mul.inputs[1]), (mul.outputs[0], glow.inputs[0]), (glow.outputs[0], end.inputs[0])): t.links.new(a, b)
s = bpy.context.scene; s.render.engine = 'BLENDER_EEVEE'; s.view_settings.view_transform = 'Standard'; s.render.film_transparent = True; s.render.image_settings.color_mode = 'RGBA'
cam = bpy.data.cameras.new('c'); cam.type = 'ORTHO'; eye = bpy.data.objects.new('c', cam); s.collection.objects.link(eye); s.camera = eye
for o in s.objects:
    if o.type == 'MESH': o.data.materials.clear(); o.data.materials.append(m)
def shoot(what, rect, w, side=False):
    x0, y0, x1, y1 = rect; h = round(w * (y1 - y0) / (x1 - x0)); s.render.resolution_x, s.render.resolution_y = w, h; cam.ortho_scale = max(x1 - x0, y1 - y0); x, y = (x0 + x1) / 2, (y0 + y1) / 2
    eye.location, eye.rotation_euler = ((2, x, y), (math.pi / 2, 0, math.pi / 2)) if side else ((x, -2, y), (math.pi / 2, 0, 0))
    for o in s.objects: o.hide_render = o not in parts[what][:1] and o != eye
    s.render.filepath = os.path.join(tempfile.gettempdir(), f'tv-{what}{side}.png'); bpy.ops.render.render(write_still=True); p = pixels(bpy.data.images.load(s.render.filepath)); return p[..., :3]
ring, knob, face = ((*(lo := size(parts[k][0]))[0][[0, 2]], *lo[1][[0, 2]]) for k in ('ring', 'knob', 'panel')); shell, side = (-.3, .009, .3, .457), (-.191, .06, .2, .45)
W, H = 1536, 1024; atlas = np.full((H, W, 3), .2, 'f4'); spots = {}
def put(name, a, x, y): h, w = a.shape[:2]; atlas[H - y - h:H - y, x:x + w] = a; spots[name] = (x, y, w, h)
def on(name, u, v): x, y, w, h = spots[name]; return np.c_[(x + 1 + np.clip(u, 0, 1) * (w - 2)) / W, 1 - (y + 1 + (1 - np.clip(v, 0, 1)) * (h - 2)) / H]
put('shell', shoot('shell', shell, 1022), 0, 0); wipe = atlas[H - 735:H - 700, 40:340]; wipe[:] = np.median(wipe, (0, 1))
# Behind the glass there is a strip of tin, and four screws. A picture tube has neither.
atlas[H - 578:H - 305, 655:716] = atlas[H - 578:H - 305, 84:145][:, ::-1]
for x, y in ((192, 172), (604, 176), (189, 491), (608, 503)): atlas[H - y - 12:H - y + 12, x - 7:x + 7] = np.median(atlas[H - y - 12:H - y + 12, x - 18:x - 8], (0, 1))
put('ring', shoot('ring', ring, 254), 0, 766); put('knob', shoot('knob', knob, 160), 258, 766); oak = shoot('shell', side, 1000, True)
# The best of the wood on the side of it, without the chips and the sticker, for the sides and the top. It has a plastic edge in front.
grain = oak[:550, 262:442]; grain = np.concatenate([grain, grain[:, ::-1]], 1)[:, 95:265]; grain[:, :20] = np.median(oak[:, 20:110], (0, 1)); grain[:, 20:23] *= .5; put('wood', grain, 1366, 210)
# A ring with nothing written on it, for the button.
bare = shoot('ring', ring, 160); bh, bw = bare.shape[:2]; yy, xx = np.mgrid[0:bh, 0:bw]; far = np.hypot(xx - bw / 2 + .5, yy - bh / 2 + .5) / 80; bare[far < .84] = np.array((.055, .045, .045)); put('bare', bare, 1370, 44)
# The panel had places for two dials worn into it. These are the same tin, without them, and a shadow where things are now.
old = shoot('panel', face, 420); k = old.shape[0] / 1002; tin = old[-round(698 * k):-round(640 * k), 14:215]; tin = tin / tin.mean((0, 1)) * np.median(tin, (0, 1)); holes = old[8:round(280 * k), 8:-8]
def sheet(w, h, metal, grille, rings, dark=()):
    a = np.full((h, w, 3), np.median(holes, (0, 1)), 'f4'); x, y, mw, mh = metal; row = np.concatenate([tin, tin[:, ::-1]], 1); tile = np.concatenate([row, row[::-1]], 0); reps = (mh // tile.shape[0] + 1, mw // tile.shape[1] + 1, 1); metal_ = np.tile(tile, reps)[:mh, :mw]
    a[h - y - mh:h - y, x:x + mw] = metal_; yy, xx = np.mgrid[0:h, 0:w]; yy = h - 1 - yy; gx, gy, gw, gh = grille; g = (slice(h - gy - gh, h - gy), slice(gx, gx + gw))
    # The speaker had holes in it, but you had to know.
    across, down = round(gw / 10.4), round(gh / 10.4); u, v = (xx[g] - gx) / gw * across % 1 - .5, (yy[g] - gy) / gh * down % 1 - .5; r = np.hypot(u, v)
    tint = holes[:1, :1] * 0 + np.median(holes, (0, 1)) * .92; a[g] = tint * (1 - .86 * np.clip((.36 - r) * 9, 0, 1))[..., None] + (.13 * np.clip(1 - np.abs(r - .38) * 9, 0, 1) * np.clip(v * 3, 0, 1))[..., None]
    edge = np.minimum(np.minimum(xx - gx + 1, gx + gw - xx), np.minimum(yy - gy + 1, gy + gh - yy)); a *= np.where((edge < 1) & (edge > -4), .45, 1)[..., None]
    for cx, cy, r in rings: d = np.hypot(xx - cx, yy - cy) - r; a *= (1 - .62 * np.exp(-np.clip(d, 0, None) / (r * .09)))[..., None]
    return a
# ————— the two of them, in thousandths of how wide each is —————
K = 1 / .6
wide = dict(face=(.7505, .1048, .9575, .5965), dial=(.8535, .1935, .0665), run=(.8535, .3655, .0585), plate=(.7516, .0463, .9554, .0943))
tall = dict(face=(.046, .927, .954, 1.267), dial=(.182, 1.062, .112), run=(.80, 1.082, .128), plate=(.352, .950, .600, 1.010))
def panel(spec, name, x, y, w, grille):
    x0, y0, x1, y1 = spec['face']; k = w / (x1 - x0); h = round((y1 - y0) * k); at = lambda c: ((c[0] - x0) * k, (c[1] - y0) * k, c[2] * k); g = [round(q) for q in ((grille[0] - x0) * k, (grille[1] - y0) * k, (grille[2] - grille[0]) * k, (grille[3] - grille[1]) * k)]
    metal = (4, 4, w - 8, h - 8); put(name, sheet(w, h, metal, g, [at(spec['dial']), at(spec['run'])]), x, y); print('PANEL', name, spots[name])
panel(wide, 'panel', 1026, 0, 320, (.7644, .4480, .9436, .5822)); panel(tall, 'low', 674, 766, 670, (.352, 1.022, .600, 1.240))
put('plate', np.full((40, 160, 3), np.median(holes, (0, 1)), 'f4'), 1366, 0)
im = bpy.data.images.new('out', W, H, alpha=False); im.pixels.foreach_set(np.concatenate([atlas, np.ones((H, W, 1), 'f4')], 2).ravel()); im.filepath_raw = f'{pics}/tv.png'; im.file_format = 'PNG'; im.save()

# ————— and what they go on —————
P0, N0 = {}, {}
def flat(name, i=0): P, N, U, T = arrays(parts[name][i]); return P, N, T
def join(pieces):
    P, N, U, T, n = [], [], [], [], 0
    for p, no, u, t in pieces: P.append(p); N.append(no); U.append(u); T.append(t + n); n += len(p)
    return tuple(np.concatenate(q) for q in (P, N, U, T))
def body(spec, low):
    x0, y0, x1, y1 = shell; pieces = []; tallness = 1.374 if low else .4568 * K
    # Stretching it is moving the lines between its parts, so the edges stay as thick as they were.
    if low: X = ([-.3, -.289, -.271, -.249, .118, .139, .289, .3], [-.5, -.485, -.461, -.408, .408, .461, .485, .5]); Y = ([0, .009, .062, .101, .119, .399, .417, .448, .457], [0, .012, .075, .466, .520, 1.272, 1.325, 1.354, 1.374])
    else: X = ([-.3, .3], [-.5, .5]); Y = ([0, .457], [0, .457 * K])
    move = lambda P: np.c_[np.interp(P[:, 0], *X), np.interp(P[:, 1], *Y), (P[:, 2] - .188) * (1.9 if low else K)]
    # Every triangle is painted from one side only, or it gets a bit of everything.
    P, N, T = flat('shell'); P, N, T = P[T], N[T], np.arange(len(T)); mid = np.repeat(P.reshape(-1, 3, 3).mean(1), 3, 0); face = np.repeat(np.cross(*(P[1::3] - P[::3], P[2::3] - P[::3])), 3, 0); face = np.abs(face / np.maximum(1e-12, np.linalg.norm(face, axis=1, keepdims=True)))
    flank, roof = (face[:, 0] > .7) & (np.abs(mid[:, 0]) > .285), (face[:, 1] > .7) & (mid[:, 1] > .445); deep = (P[:, 2].max() - P[:, 2]) / np.ptp(P[:, 2]); px = np.where(P[:, 0] > .1391, .1391 + (P[:, 0] - .1391) * .06, P[:, 0]) if low else P[:, 0]
    U = np.where((flank | roof)[:, None], on('wood', deep, np.where(roof, (P[:, 0] + .3) / .6, P[:, 1] / .457)), on('shell', (px - x0) / (x1 - x0), (P[:, 1] - y0) / (y1 - y0))); pieces.append((move(P), N, U, T))
    for i in range(len(parts['foot'])): P, N, T = flat('foot', i); pieces.append((move(P), N, np.tile(on('shell', np.array([.5]), np.array([.03])), (len(P), 1)), T))
    for name, tex_ in (('panel', 'low' if low else 'panel'), ('plate', 'plate')):
        P, N, T = flat(name); lo, hi = P.min(0), P.max(0); u, v = (P[:, 0] - lo[0]) / (hi[0] - lo[0]), (P[:, 1] - lo[1]) / (hi[1] - lo[1]); a = spec['face' if name == 'panel' else 'plate']
        pieces.append((np.c_[a[0] - .5 + u * (a[2] - a[0]), tallness - a[3] + v * (a[3] - a[1]), (P[:, 2] - lo[2]) * K + (.0042 if name == 'plate' and low else .0004)], N, on(tex_, u, v), T))
    for c, tex_ in ((spec['dial'], 'ring'), (spec['run'], 'bare')):
        P, N, T = flat('ring'); lo, hi = P.min(0), P.max(0); k = c[2] * 2 / (hi[0] - lo[0]); mid = (lo + hi) / 2; pieces.append((np.c_[c[0] - .5 + (P[:, 0] - mid[0]) * k, tallness - c[1] + (P[:, 1] - mid[1]) * k, (P[:, 2] - lo[2]) * k * .8], N, on(tex_, (P[:, 0] - lo[0]) / (hi[0] - lo[0]), (P[:, 1] - lo[1]) / (hi[1] - lo[1])), T))
    P, N, T = flat('glass'); lo, hi = P.min(0), P.max(0); G = move(P); a, b = G.min(0), G.max(0); print('GLASS', 'tall' if low else 'wide', 'left', a[0] + .5, 'right', b[0] + .5, 'top', tallness - b[1], 'bottom', tallness - a[1], 'of', tallness)
    return join(pieces), (G, N, np.c_[(G[:, 0] - a[0]) / (b[0] - a[0]), (G[:, 1] - a[1]) / (b[1] - a[1])], T)
things = {}
(things['wide'], things['wideglass']), (things['tall'], things['tallglass']) = body(wide, False), body(tall, True)
# The dial points up, and the button is a good deal bigger than it was.
P, N, T = flat('knob'); lo, hi = P.min(0), P.max(0); mid = (lo + hi) / 2; U = on('knob', (P[:, 0] - lo[0]) / (hi[0] - lo[0]), (P[:, 1] - lo[1]) / (hi[1] - lo[1])); a = math.radians(33); turn = np.array(((math.cos(a), math.sin(a), 0), (-math.sin(a), math.cos(a), 0), (0, 0, 1)))
things['knob'] = ((P - (mid[0], mid[1], lo[2])) @ turn / .035, N @ turn, U, T)
# It had twelve sides.
o = parts['push'][0]; b = bmesh.new(); b.from_mesh(o.data); crease = b.edges.layers.float.get('crease_edge') or b.edges.layers.float.new('crease_edge')
for e in b.edges: e[crease] = .6 if e.calc_face_angle(0) > .9 else 0
for f in b.faces: f.smooth = True
b.to_mesh(o.data); mod = o.modifiers.new('round', 'SUBSURF'); mod.levels = 2; o.data = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get())); o.modifiers.clear()
P, N, T = flat('push'); lo, hi = P.min(0), P.max(0); mid = (lo + hi) / 2; k = np.array((.82 / ((hi[0] - lo[0]) / 2), .82 / ((hi[1] - lo[1]) / 2), .42 / (hi[2] - lo[2]))); n = N / k; things['push'] = ((P - (mid[0], mid[1], lo[2])) * k, n / np.maximum(1e-6, np.linalg.norm(n, axis=1, keepdims=True)), np.zeros((len(P), 2)), T)
for k, v in things.items(): print('SIZE', k, v[0].min(0).round(3), v[0].max(0).round(3))
pack(things, f'{out}/tv.bin')
