"""A city at night, seen from a wet roof by something the height of a cat. Metres, camera above the origin.
Every building and everything on the roof is somebody's open model, see /credits. This only stands them in rows, puts the lights on and lets the fog in.
blender -b --factory-startup --python city.py -- models_dir out.exr key=value ..."""
import bpy, sys, math, glob, random, time
from mathutils import Vector, Matrix
a = sys.argv[sys.argv.index('--') + 1:]; models, out = a[:2]
o = dict(w=1000, h=700, spp=64, lon0=-52, lon1=52, lat0=-46, lat1=32, eye=.78, seed=4, persp=0, yaw=0, pitch=-4, fov=60, roof=1, city=1, far=1000)
for k, v in (x.split('=') for x in a[2:]): o[k] = type(o[k])(float(v))
R = random.Random(o['seed'])
bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene; sc.render.engine = 'CYCLES'
p = bpy.context.preferences.addons['cycles'].preferences
for kind in ('OPTIX', 'METAL', 'HIP', 'CUDA'):                                                 # whatever this computer has
    try: p.compute_device_type = kind; p.get_devices()
    except TypeError: continue
    if any(d.type == kind for d in p.devices): break
for d in p.devices: d.use = d.type == p.compute_device_type
print('ON', [d.name for d in p.devices if d.use])
c = sc.cycles; c.device = 'GPU'; c.samples = o['spp']; c.use_adaptive_sampling = True; c.adaptive_threshold = .015; c.use_denoising = True; c.denoiser = 'OPENIMAGEDENOISE'; c.denoising_use_gpu = True
c.max_bounces = 6; c.diffuse_bounces = 3; c.glossy_bounces = 4; c.transparent_max_bounces = 16; c.sample_clamp_indirect = 4; c.caustics_reflective = False; c.caustics_refractive = False
sc.render.resolution_x, sc.render.resolution_y = o['w'], o['h']; sc.render.film_transparent = True
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; bg = w.node_tree.nodes['Background']; bg.inputs[0].default_value = (.055, .075, .20, 1); bg.inputs[1].default_value = .55

# ————— night, for materials that were made in daylight —————
FOG = (.105, .062, .150)
class Mat:
    def __init__(s, m):
        s.m = m if not isinstance(m, str) else bpy.data.materials.new(m); s.m.use_nodes = True; s.t = s.m.node_tree
        if isinstance(m, str): s.t.nodes.clear()
    def n(s, kind, **kw):
        n = s.t.nodes.new('ShaderNode' + kind)
        for k, v in kw.items(): setattr(n, k, v)
        return n
    def l(s, a, b): s.t.links.new(a, b)
    def math(s, op, a, b=None, c=None):
        n = s.n('Math', operation=op)
        for i, v in enumerate((a, b, c)):
            if v is None: continue
            if isinstance(v, (int, float)): n.inputs[i].default_value = v
            else: s.l(v, n.inputs[i])
        return n.outputs[0]
    def mix(s, f, a, b, how='MIX'):
        n = s.n('Mix', data_type='RGBA', blend_type=how)
        for i, v in ((0, f), (6, a), (7, b)):
            if isinstance(v, (int, float)): n.inputs[i].default_value = v
            elif isinstance(v, tuple): n.inputs[i].default_value = (*v[:3], 1)
            else: s.l(v, n.inputs[i])
        return n.outputs[2]
    def ramp(s, v, lo, hi, a=0., b=1.):
        n = s.n('MapRange', interpolation_type='SMOOTHSTEP'); s.l(v, n.inputs[0]); n.inputs[1].default_value, n.inputs[2].default_value, n.inputs[3].default_value, n.inputs[4].default_value = lo, hi, a, b; return n.outputs[0]
    def xyz(s, v): n = s.n('SeparateXYZ'); s.l(v, n.inputs[0]); return n.outputs
    def vec(s, *v):
        n = s.n('CombineXYZ')
        for i, q in enumerate(v): (s.l(q, n.inputs[i]) if not isinstance(q, (int, float)) else setattr(n.inputs[i], 'default_value', q))
        return n.outputs[0]
    def done(s, surface, far=420., most=.93):
        """The further away, the more of it is weather."""
        cam = s.n('CameraData'); f = s.math('MULTIPLY', s.math('SUBTRACT', 1., s.math('EXPONENT', s.math('DIVIDE', cam.outputs['View Distance'], -far))), most)
        low = s.ramp(s.xyz(s.n('NewGeometry').outputs['Position'])['Z'], 40., -50.); e = s.n('Emission'); s.l(s.mix(low, FOG, (.52, .20, .12)), e.inputs[0])
        m = s.n('MixShader'); s.l(f, m.inputs[0]); s.l(surface, m.inputs[1]); s.l(e.outputs[0], m.inputs[2])
        for u in [n for n in s.t.nodes if n.type == 'OUTPUT_MATERIAL']: s.t.nodes.remove(u)
        s.l(m.outputs[0], s.n('OutputMaterial').inputs[0]); return s.m
    def somebody(s, seed, lit):
        """Who is in: a colour, and how bright. The same seed is the same room."""
        wn = s.n('TexWhiteNoise', noise_dimensions='3D'); s.l(seed, wn.inputs['Vector']); r = s.n('SeparateColor'); s.l(wn.outputs['Color'], r.inputs[0]); r = r.outputs
        warm = s.mix(s.ramp(r[1], .15, .95), (1., .30, .055), (1., .56, .20)); warm = s.mix(s.math('GREATER_THAN', r[1], .94), warm, (.35, .65, 1.)); warm = s.mix(s.math('LESS_THAN', r[1], .05), warm, (1., .22, .30))
        return warm, s.math('MULTIPLY', s.math('LESS_THAN', r[0], lit), s.math('ADD', .16, s.math('MULTIPLY', s.math('POWER', r[2], 2.), 1.15))), r[2]

def night(m, glass='', lit=.36, cell=(2.4, 3.2), dim=.8, gain=1., tint=(1, 1, 1)):
    """glass: '' nothing is lit. 'object' or 'island': all of it is window, lit by the piece. 'pane' the same, but only where the texture is not a bar.
    'blue', 'dark', 'gloss': the windows are painted on, and that is how to tell them from wall. 'photo': they were lit when it was made."""
    s = Mat(m); b = next((n for n in s.t.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if not b or glass == 'gloss' and not b.inputs['Specular Tint'].is_linked: return
    i = b.inputs['Base Color']; base = i.links[0].from_socket if i.is_linked else tuple(i.default_value[:3]); info = s.n('ObjectInfo'); co = s.n('TexCoord'); P = s.xyz(co.outputs['Object'])
    wall = s.mix(1., s.mix(1., base, tuple(dim * q for q in tint), 'MULTIPLY'), info.outputs['Color'], 'MULTIPLY'); s.l(wall, i); own = b.outputs[0]; b.inputs['Emission Strength'].default_value = 0
    if m.name.lower().startswith('redlight'): b.inputs['Emission Color'].default_value = (1., .06, .03, 1); b.inputs['Emission Strength'].default_value = 14
    mask = None
    if glass:
        if isinstance(base, tuple): base = s.mix(0., base, base)
        rgb = s.n('SeparateColor'); s.l(base, rgb.inputs[0]); r, g, bl = rgb.outputs[:3]; tall = s.math('FRACT', s.math('DIVIDE', P['Z'], cell[1])); rnd = info.outputs['Random']
        if glass in ('object', 'island', 'pane'): mask = 1. if glass != 'pane' else s.ramp(g, .03, .07)
        elif glass == 'blue': mask = s.math('MULTIPLY', s.ramp(s.math('DIVIDE', bl, s.math('ADD', r, .004)), 1.12, 1.35), s.ramp(bl, .42, .30))
        elif glass == 'either': mask = s.math('MAXIMUM', s.ramp(s.math('DIVIDE', bl, s.math('ADD', r, .004)), 1.0, 1.2), s.ramp(s.math('MAXIMUM', s.math('MAXIMUM', r, g), bl), .09, .05))
        elif glass == 'dark': mask = s.ramp(s.math('MAXIMUM', s.math('MAXIMUM', r, g), bl), .10, .04)
        elif glass == 'photo': mask = s.ramp(g, .03, .30)
        elif glass == 'gloss': q = s.n('SeparateColor'); s.l(b.inputs['Specular Tint'].links[0].from_socket, q.inputs[0]); mask = s.ramp(q.outputs[1], .14, .24)
        if glass == 'object': seed = s.vec(s.math('MULTIPLY', rnd, 911.), 0, 0)
        elif glass == 'island': seed = s.vec(s.math('MULTIPLY', s.n('NewGeometry').outputs['Random Per Island'], 911.), s.math('MULTIPLY', rnd, 97.), 0)
        else:
            N = s.xyz(co.outputs['Normal']); side = s.math('GREATER_THAN', s.math('ABSOLUTE', N['X']), .5); u = s.math('ADD', s.math('MULTIPLY', P['Y'], side), s.math('MULTIPLY', P['X'], s.math('SUBTRACT', 1., side)))
            seed = s.vec(s.math('FLOOR', s.math('DIVIDE', u, cell[0])), s.math('FLOOR', s.math('DIVIDE', P['Z'], cell[1])), s.math('ADD', s.math('MULTIPLY', rnd, 91.), side)); mask = s.math('MULTIPLY', mask, s.math('LESS_THAN', s.math('ABSOLUTE', N['Z']), .5))
        col, level, blind = s.somebody(seed, lit)
        if glass == 'object': level = s.math('MULTIPLY', level, s.math('SUBTRACT', 1., s.math('MULTIPLY', s.math('GREATER_THAN', tall, s.math('ADD', .42, s.math('MULTIPLY', blind, .5))), .74)))
        level = s.math('MULTIPLY', s.math('MULTIPLY', level, mask), gain)
        # Glass at night is a black mirror until somebody comes home.
        s.l(s.mix(mask, wall, (.012, .016, .035)), i); q = b.inputs['Roughness']; s.l(s.math('ADD', s.math('MULTIPLY', s.math('SUBTRACT', 1., mask), .85), s.math('MULTIPLY', mask, .13)), q); b.inputs['Alpha'].default_value = 1
        for k in ('Alpha', 'Metallic', 'Normal'):
            for l_ in list(b.inputs[k].links) if glass in ('object', 'island') or k != 'Normal' else (): s.t.links.remove(l_)
        b.inputs['Metallic'].default_value = 0
        for l_ in list(b.inputs['Emission Color'].links) + list(b.inputs['Emission Strength'].links): s.t.links.remove(l_)
        s.l(col, b.inputs['Emission Color']); s.l(level, b.inputs['Emission Strength'])
    # Street light coming up the walls.
    e = s.n('Emission'); s.l(s.mix(.5, wall, (1., .42, .14)), e.inputs[0]); up = s.math('MULTIPLY', s.ramp(s.xyz(s.n('NewGeometry').outputs['Position'])['Z'], -6., -46.), .34)
    s.l(up if mask is None else s.math('MULTIPLY', up, s.math('SUBTRACT', 1., mask)), e.inputs[1]); ad = s.n('AddShader'); s.l(own, ad.inputs[0]); s.l(e.outputs[0], ad.inputs[1]); s.done(ad.outputs[0])

# ————— taking models in —————
def bring(path):
    before = set(bpy.data.objects), set(bpy.data.materials); bpy.ops.import_scene.gltf(filepath=path); bpy.context.view_layer.update(); new = [q for q in bpy.data.objects if q not in before[0]]
    parts = []
    for q in new:
        if q.type == 'MESH' and not q.name.startswith('Icosphere'): me = q.data.copy(); me.transform(q.matrix_world); parts.append((q.name.split('.')[0] if path.endswith('.gltf') else q.name, me))
    for q in new: bpy.data.objects.remove(q)
    return parts, [m for m in bpy.data.materials if m not in before[1]]
def bounds(meshes): P = [v.co for m in meshes for v in m.vertices]; return [min(q[i] for q in P) for i in range(3)], [max(q[i] for q in P) for i in range(3)]
class Thing:
    """Some meshes with their feet on the ground, at the size they would be."""
    def __init__(s, meshes, scale=1.):
        lo, hi = bounds(meshes); at = Matrix.Scale(scale, 4) @ Matrix.Translation((-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2]))
        for m in meshes: m.transform(at)
        s.meshes = meshes; s.w, s.d, s.h = [(hi[i] - lo[i]) * scale for i in range(3)]
    def put(s, x, y, z=0., turn=0., scale=1., tilt=0.):
        for m in s.meshes: q = bpy.data.objects.new('t', m); q.location = (x, y, z); q.rotation_euler = (math.radians(tilt), 0, math.radians(turn)); q.scale = (scale,) * 3; sc.collection.objects.link(q)
def model(k, scale, how, skip=()):
    parts, mats = bring(f'{models}/{k}/model.glb')
    for m in mats: night(m, **next((v for q, v in how.items() if m.name.startswith(q)), how.get('', {})))
    return [(n, m) for n, m in parts if not any(n.startswith(q) for q in skip)], scale
def one(k, scale, how, skip=()): parts, scale = model(k, scale, how, skip); return Thing([m for _, m in parts], scale)
def link(me, M, col=(1, 1, 1)): q = bpy.data.objects.new('p', me); q.matrix_world = M; q.color = (*col, 1); sc.collection.objects.link(q); return q
def face(turn): return Matrix.Rotation(math.radians(turn), 4, 'Z')

class Kit:
    """A modular facade: three metres of wall at a time."""
    def __init__(s, name, how): parts, mats = bring(glob.glob(f'{models}/{name}/*.gltf')[0]); [night(m, **next((v for q, v in how.items() if q in m.name), dict(dim=.8))) for m in mats]; s.p = dict(parts)
    def tile(s, wall, M, col, room=True):
        lo, _ = bounds([s.p[wall]]); shift = M @ Matrix.Translation((-lo[0], -round(lo[1]), -lo[2])); link(s.p[wall], shift, col); win = wall.replace('wall_', '', 1)
        if win != wall and win in s.p and room: link(s.p[win], shift, col)
    def strip(s, name, M, col, z=0.): lo, hi = bounds([s.p[name]]); link(s.p[name], M @ Matrix.Translation((-(lo[0] if hi[0] - lo[0] > 2 else (lo[0] + hi[0]) / 2), 0, z - lo[2])), col)
    def block(s, x, y, top, cols, floors, deep, walls, crown, col=(1, 1, 1), pier=None, cornice=None, turn=0.):
        """x, y is the near left corner, top is the top of the crown."""
        at = Matrix.Translation((x, y, 0)) @ face(turn); lo, hi = bounds([s.p[crown]]); z0 = top - (hi[2] - lo[2]); rhythm = [R.choice(walls) for _ in range(5)]
        sides = [(at, cols, 1), (at @ Matrix.Translation((0, deep * 3, 0)) @ face(-90), deep, 0), (at @ Matrix.Translation((cols * 3, 0, 0)) @ face(90), deep, 0)]
        for M, n, front in sides:
            for i in range(n):
                T = M @ Matrix.Translation((i * 3, 0, 0)); s.strip(crown, T, col, z0)
                for k in range(floors):
                    name = rhythm[(i if i <= (n - 1) / 2 else n - 1 - i) % 5] if front else (rhythm[0] if (i + 1) % 3 == 0 else 'wall_standard_standard_01'); s.tile(name, T @ Matrix.Translation((0, 0, z0 - 3 * (k + 1))), col)
                    if pier and front: s.strip(pier, T, col, z0 - 3 * (k + 1))
                    if cornice and k % 2 == 0: s.strip(cornice, T, col, z0 - 3 * k - .2)
        flat = s.p['wall_standard_standard_01']; lo, _ = bounds([flat]); link(flat, at @ Matrix.Translation((0, 0, z0 + .1)) @ Matrix.Diagonal((cols, deep, 1, 1)) @ Matrix.Rotation(math.radians(-90), 4, 'X') @ Matrix.Translation((-lo[0], -lo[1], -lo[2])), (.12, .12, .15))

moon = bpy.data.lights.new('moon', 'SUN'); moon.energy = .42; moon.color = (.46, .56, 1.); moon.angle = .06; q = bpy.data.objects.new('moon', moon); sc.collection.objects.link(q); q.rotation_euler = (math.radians(52), 0, math.radians(-38))
lat = lambda v, d: o['eye'] + d * math.tan(math.radians(v))
if o['city']:
    apart = Kit('modular_urban_apartments_facade', {'_glass': dict(glass='object', lit=.52), '_plaster': dict(dim=.62, tint=(1., .82, .82)), '_trim_02': dict(dim=2.6)}); fact = Kit('modular_factory_facade', {'_glass': dict(glass='object', lit=.40), '_brick': dict(dim=.7)})
    A = [f'wall_window_centered_{q}' for q in ('large_02', 'large_01', 'double_02', 'small_02', 'double_01')]; F = [f'wall_window_centered_{q}' for q in ('large_02', 'large_01', 'double_01', 'medium_02', 'large_04')] + ['wall_window_tall_large_04']
    AC, FC = 'crown_standard_standard_01', 'crown_standard_standard_01'
    brick = one('ff25dd59', .0123, {'Window': dict(glass='pane', lit=.6, cell=(2.0, 3.4)), '': dict(dim=.6)}); walkup = one('a6ea9f1b', .0103, {'glass': dict(glass='island', lit=.5), '': dict(dim=.7)})
    corner = one('0ff23934', .0108, {'': dict(glass='blue', lit=.55, cell=(1.8, 3.2), dim=.8)}); clinic = one('9f4938b0', .0105, {'': dict(glass='blue', lit=.45, cell=(2.3, 3.9), dim=1.)}); low = one('0774fde5', .0107, {'': dict(glass='blue', lit=.5, cell=(2.2, 3.1), dim=.9)})
    downtown = one('45579f49', .030, {'Translucent': dict(glass='island', lit=.45), '': dict(dim=.8)}); hall = one('d0db0e12', 1., {'Material.090': dict(glass='either', lit=.42, cell=(2.1, 3.7), dim=.5, gain=1.3), 'Material.091': dict(glass='either', lit=.5, cell=(2.6, 4.2), dim=.5), '': dict(dim=.5)})
    hotel = one('98faceef', .19, {'': dict(glass='gloss', lit=.5, cell=(2.4, 3.6), dim=.6, gain=1.1)}, ['Object_8']); slab = one('44123441', .01, {'': dict(glass='blue', lit=.45, cell=(2.9, 3.8), dim=.9, gain=1.2)})
    lit1 = one('0a32caef', 1., {'': dict(glass='photo', lit=.95, cell=(90, 90), dim=.5, gain=.9)}); lit2 = one('f38a12b2', .32, {'Material': dict(glass='photo', lit=.9, cell=(9, 9), dim=.5, gain=1.1)})
    parts, _ = model('e7922fe0', 1., {'': dict(glass='dark', lit=.55, cell=(3.4, 3.8), dim=.32, gain=1.5)}, ['Object_33', 'Object_39', 'Object_43']); famous = []
    for n, m in parts: lo, hi = bounds([m]); famous.append(Thing([m], R.uniform(70, 150) / (hi[2] - lo[2]) if hi[2] - lo[2] > 2 else 34.))
    tank = [one('e5b70b26', .95, {'': dict(dim=.55)}), one('1c2f86dc', .0125, {'': dict(dim=.5)})]; mast = one('959d5351', .5, {'': dict(dim=.35)}); dish = one('929f056a', .005, {'': dict(dim=.6)})
    TINTS = [(1, 1, 1), (.75, .85, 1.1), (1.15, .9, .75), (.8, .7, .8), (.6, .75, .8), (1.2, 1.1, .95)]

    # ————— the building with the sign —————
    D = 61.; roof = lat(1.2, D); apart.block(-25.5, D, roof, 17, 4, 5, A[:4], AC, (1, .92, .92), 'wall_pier_standard_01', 'cornice_standard_standard_01')
    esc, m = bring(glob.glob(f'{models}/modular_fire_escape/*.gltf')[0]); [night(q, dim=.5) for q in m]; esc = dict(esc)
    for x in (-13.5, 16.5):
        for k in range(1, 4):
            z = roof - .75 - 3 * k
            for name in ('platform_middle', 'railing_middle', 'stairs'):
                me = esc['modular_fire_escape_' + name]; lo, _ = bounds([me]); link(me, Matrix.Translation((x, D - .75, z)) @ Matrix.Diagonal((1, 1, .75 if name == 'stairs' else 1, 1)) @ Matrix.Translation((0, 0, -lo[2] + (0 if name == 'platform_middle' else .72))))
    # Stage truss, three metres a piece, for the letters to stand on. The page brings the letters.
    parts, m = bring(f'{models}/f43719b6/model.glb'); [night(q, dim=.16) for q in m]; bar = parts[0][1]; bar.transform(Matrix.Scale(.024, 4))
    for v in (2.75, 6.9, 11.0):
        for i in range(-7, 8): link(bar, Matrix.Translation((i * 3, D + 1.2, lat(v, D))))
    for i in range(-3, 4):
        z = roof - .3
        while z < lat(11.0, D) - .4: link(bar, Matrix.Translation((i * 7.2, D + 2., z + 1.5)) @ Matrix.Rotation(math.radians(90), 4, 'Y')); z += 3
    for back, turn in ((D - .5, 90), (D - .3, -90)):
        L = bpy.data.lights.new('sign', 'AREA'); L.shape = 'RECTANGLE'; L.size, L.size_y = 36, 5.6; L.energy = 2300; L.color = (1., .20, .075); q = bpy.data.objects.new('sign', L); sc.collection.objects.link(q); q.location = (0, back, lat(6.6, D)); q.rotation_euler = (math.radians(turn), 0, 0); q.visible_camera = False
    tank[0].put(22.6, D + 9, roof - .5); dish.put(-23, D + 2.4, roof - .4, 30)

    # ————— the neighbours —————
    fact.block(-51, D + 4, lat(-1.0, D), 6, 5, 5, F, FC, (.9, .8, .85)); walkup.put(-30.4, D + 9, lat(3.1, D) - walkup.h, 90)
    brick.put(31.6, D + 5, lat(-1.6, D) - brick.h, 0); fact.block(37, D + 3, lat(.6, D), 6, 5, 5, F[::-1], FC, (.75, .8, 1.)); corner.put(63, D + 8, lat(4.2, D) - corner.h, 0); corner.put(-63, D + 10, lat(5, D) - corner.h, 90)
    # Then rows of blocks, with streets between them.
    near, middle, away = [walkup, clinic, downtown, corner, low, brick], [hall, hotel, clinic, slab, downtown], [lit1, lit2, slab, hall] + famous
    y = 92.; row = 0
    while y < o['far']:
        x = -y * 1.45 - 40 + R.uniform(0, 14); deepest = 14.
        while x < y * 1.45 + 40:
            lon = abs(math.degrees(math.atan2(x + 9, y))); deg = R.uniform(-5., 1.4) if y < 140 else R.uniform(-2., 5.2)
            if R.random() < (.20 if y > 110 else 0) + (.26 if lon > 24 else 0): deg += R.uniform(4, 11.5) * min(1, .45 + lon / 60)
            top = lat(deg, y); need = top - lat(-7.2 if y < 130 else -5.6, y); turn = R.choice((0, 90, 180, 270)); r = R.random()
            if y < 190 and (r < .34 or need > 40 and r < .6):
                kit, walls, crown = R.choice(((apart, A, AC), (fact, F, FC))); n = R.randint(4, 7); deepest = max(deepest, 15); kit.block(x, y, top, n, min(11, math.ceil(need / 3) + 1), 4, walls, crown, R.choice(TINTS)); wide = n * 3; roofed = (x + wide / 2, y + 6)
            else:
                pool = [q for q in (near + middle if y < 150 else middle + [hall, hotel] if y < 300 else away if y < 640 else famous + [hall, slab]) if q.h >= need] or [lit1, lit2, hall]; q = R.choice(pool); wide, d = (q.w, q.d) if turn % 180 == 0 else (q.d, q.w); q.put(x + wide / 2, y + d / 2, top - q.h, turn); deepest = max(deepest, min(d, 40)); roofed = (x + wide / 2, y + d / 2) if q in (clinic, low, slab) else None
            if roofed and y < 230 and R.random() < .42: R.choice(tank).put(roofed[0] + R.uniform(-3, 3), roofed[1] - 2, top - .8, R.uniform(0, 90), 1 + y / 400)
            elif top > lat(5.4, y) and y > 160 and R.random() < .16: mast.put(x + wide / 2, y + 12, top - 1, R.uniform(0, 90), .34 + y / 900)
            x += wide + R.choice((.6, .6, 1.5, 9))
        y += deepest + (10 if row % 2 else 16) * (1 + y / 500); row += 1
    # What is down there is only ever seen as light.
    s = Mat('street'); b = s.n('BsdfPrincipled'); b.inputs['Base Color'].default_value = (.03, .03, .035, 1); b.inputs['Roughness'].default_value = .35; b.inputs['Emission Color'].default_value = (1., .42, .13, 1); b.inputs['Emission Strength'].default_value = .42
    bpy.ops.mesh.primitive_plane_add(size=2600, location=(0, 900, -46)); bpy.context.object.data.materials.append(s.done(b.outputs[0]))

# ————— our roof —————
if o['roof']:
    s = Mat('roof'); g = s.n('NewGeometry'); b = s.n('BsdfPrincipled'); big = s.n('TexNoise'); big.inputs['Scale'].default_value = .85; big.inputs['Detail'].default_value = 5; big.inputs['Roughness'].default_value = .55; s.l(g.outputs['Position'], big.inputs['Vector'])
    fine = s.n('TexNoise'); fine.inputs['Scale'].default_value = 90; fine.inputs['Detail'].default_value = 4; s.l(g.outputs['Position'], fine.inputs['Vector'])
    pud = s.ramp(big.outputs[0], .50, .57); s.l(s.mix(pud, s.mix(fine.outputs[0], (.050, .052, .068), (.125, .118, .135)), (.018, .018, .026)), b.inputs['Base Color']); s.l(s.math('ADD', s.math('MULTIPLY', s.math('SUBTRACT', 1., pud), .50), .035), b.inputs['Roughness'])
    bu = s.n('Bump'); bu.inputs['Strength'].default_value = .5; bu.inputs['Distance'].default_value = .012; s.l(s.math('MULTIPLY', fine.outputs[0], s.math('SUBTRACT', 1., pud)), bu.inputs['Height']); s.l(bu.outputs[0], b.inputs['Normal'])
    bpy.ops.mesh.primitive_plane_add(size=1, location=(0, 0, 0)); q = bpy.context.object; q.scale = (40, 9.6, 1); q.location.y = .6; q.data.materials.append(s.done(b.outputs[0], 1e6))
    parts, m = bring(glob.glob(f'{models}/modular_urban_apartments_facade/*.gltf')[0]); [night(q, dim=6., tint=(1.05, .95, 1.1)) for q in m if 'trim_02' in q.name]; edge = dict(parts)['crown_standard_standard_01']; lo, hi = bounds([edge])
    for i in range(-7, 7): link(edge, Matrix.Translation((i * 3 - lo[0], 5.02 - lo[1], .23 - hi[2])))
    def prop(name, only, x, y, turn=0., z=0., scale=1.): parts, _ = bring(glob.glob(f'{models}/{name}/*.gltf')[0]); t = Thing([m for n, m in parts if only is None or n in only]); t.put(x, y, z, turn, scale); return t
    prop('exterior_aircon_unit', ['exterior_aircon_unit'], -2.05, 4.35, -10, -.33); prop('exterior_aircon_unit', ['exterior_aircon_unit_rusted'], -3.2, 4.3, 5, -.33)
    prop('modular_airduct_circular_01', ['modular_airduct_circular_double'], -4.6, 4.2, 90, .1); prop('utility_box_02', None, 3.5, 4.45, 6)
    prop('potted_plant_02', None, 1.62, 3.2, 40); prop('potted_plant_04', None, 1.02, 2.62, 0); prop('wooden_lantern_01', None, 1.28, 2.18, -30, 0, .74); prop('plastic_crate_02', None, 2.4, 3.7, 24); prop('outdoor_table_chair_set_01', ['outdoor_table_chair_set_01_chair_01'], 2.55, 2.7, 150)
    prop('Lantern_01', None, -.95, 5.12, 25, .23); prop('Lantern_01', None, 2.9, 5.12, -40, .23)
    def lamp(x, y, z, col, watts, size=.04): L = bpy.data.lights.new('l', 'POINT'); L.energy = watts; L.color = col; L.shadow_soft_size = size; q = bpy.data.objects.new('l', L); sc.collection.objects.link(q); q.location = (x, y, z)
    lamp(1.21, 2.02, .22, (1., .46, .13), 5.); lamp(-1.6, -1.2, 2.2, (.42, .55, 1.), 26., .8); lamp(2.6, .1, 1.6, (1., .62, .36), 9., .4)
    for m in bpy.data.materials:                                                          # lit, because somebody is expected
        if m.name.startswith('Lantern_01_glass'): s = Mat(m); s.t.nodes.clear(); e = s.n('Emission'); e.inputs[0].default_value = (1., .42, .10, 1); e.inputs[1].default_value = 5.; s.l(e.outputs[0], s.n('OutputMaterial').inputs[0])
    for x in (-.95, 2.9): lamp(x, 4.9, .23 + .16, (1., .46, .13), 3.4, .03)
cd = bpy.data.cameras.new('c'); co = bpy.data.objects.new('c', cd); sc.collection.objects.link(co); sc.camera = co; co.location = (0, 0, o['eye']); co.rotation_euler = (math.radians(90 + (o['pitch'] if o['persp'] else 0)), 0, math.radians(-o['yaw'])); cd.clip_end = 5000; cd.clip_start = .02
if o['persp']: cd.sensor_fit = 'HORIZONTAL'; cd.angle = math.radians(o['fov'])
else:
    cd.type = 'PANO'; cd.panorama_type = 'EQUIRECTANGULAR'; cd.latitude_min, cd.latitude_max, cd.longitude_min, cd.longitude_max = [math.radians(o[k]) for k in ('lat0', 'lat1', 'lon0', 'lon1')]
im = sc.render.image_settings; im.file_format = 'OPEN_EXR'; im.color_depth = '16'; im.color_mode = 'RGBA'; sc.render.filepath = out
print('BUILT', len(bpy.data.objects), 'objects', round(time.process_time(), 1), 's', flush=True)
t0 = time.time(); bpy.ops.render.render(write_still=True); print('RENDERED', out, round(time.time() - t0, 1), 's')
