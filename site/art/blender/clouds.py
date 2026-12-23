"""Clouds, built out of cloud models other people made (see art/README.md for who). 1 unit = 100 m.
blender -b --factory-startup --python clouds.py -- models/clouds out.exr key=value ...
A sea of them by default. one=1 is a bank to write on, one=2 an edge as wide as a screen, one=3 a loose cloud.
Those are lit one lamp at a time (lamp=1 the side, 2 the sky, 3 behind), so that a page can mix the lamps itself."""
import bpy, bmesh, sys, math, time, random
from mathutils import Vector, Matrix, noise
argv = sys.argv[sys.argv.index('--') + 1:]; src, out = argv[:2]
o = dict(w=960, h=540, spp=24, el=6., az=38., cam=9., pitch=-6., fov=60., pano=0, lat0=-60, lat1=12, lon0=-52, lon1=52, dens=2.6, seed=1, bounces=10, sun=1., sky=1.,
         gap=0., size=13., depth=260., back=-30., clear=0, front=0., aniso=.35, one=0, lamp=0, span=20., fine=.0055)
for a in argv[2:]:
    k, v = a.split('='); o[k] = type(o[k])(float(v))
R = random.Random(o['seed'])
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene; sc.render.engine = 'CYCLES'
p = bpy.context.preferences.addons['cycles'].preferences
for kind in ('OPTIX', 'METAL', 'HIP', 'CUDA'):                                                 # whatever this computer has
    try: p.compute_device_type = kind; p.get_devices()
    except TypeError: continue
    if any(d.type == kind for d in p.devices): break
for d in p.devices: d.use = d.type == p.compute_device_type
print('ON', [d.name for d in p.devices if d.use])
c = sc.cycles; c.device = 'GPU'; c.samples = o['spp']; c.use_adaptive_sampling = True; c.adaptive_threshold = .02
c.volume_bounces = o['bounces']; c.max_bounces = max(12, o['bounces']); c.transparent_max_bounces = 64; c.volume_biased = False
c.use_denoising = True; c.denoiser = 'OPENIMAGEDENOISE'; c.denoising_use_gpu = True
sc.render.resolution_x, sc.render.resolution_y = o['w'], o['h']; sc.render.film_transparent = bool(o['clear'])

# ————— the models: each separate cloud in the files, on its own base, one unit wide —————
shapes = []
def roughen(bm, name):
    """The same cloud, with the small billows real ones have all over the big ones."""
    me = bpy.data.meshes.new(name); bm.to_mesh(me); q = bpy.data.objects.new(name, me); sc.collection.objects.link(q)
    v = q.modifiers.new('v', 'REMESH'); v.mode = 'VOXEL'; v.voxel_size = o['fine']
    for i, (scale, depth) in enumerate(((.16, .055), (.065, .028), (.026, .011))):
        t = bpy.data.textures.new(f'{name}{i}', 'VORONOI'); t.noise_scale = scale; t.distance_metric = 'DISTANCE'; t.noise_intensity = 1.
        d = q.modifiers.new(f'd{i}', 'DISPLACE'); d.texture = t; d.texture_coords = 'LOCAL'; d.strength = -depth; d.mid_level = .35
    # All that pushing leaves the surface crossing itself in places, which shows up as dark chips. Once more into voxels sorts out what is inside.
    v = q.modifiers.new('w', 'REMESH'); v.mode = 'VOXEL'; v.voxel_size = o['fine'] * 1.05; v = q.modifiers.new('s', 'SMOOTH'); v.factor = .5; v.iterations = 2
    dg = bpy.context.evaluated_depsgraph_get(); done = bpy.data.meshes.new_from_object(q.evaluated_get(dg)); bpy.data.objects.remove(q)
    # Only the cloud itself, without the crumbs.
    bm = bmesh.new(); bm.from_mesh(done); bm.verts.ensure_lookup_table(); seen, parts = set(), []
    for v in bm.verts:
        if v.index in seen: continue
        st, part = [v], []; seen.add(v.index)
        while st:
            x = st.pop(); part.append(x)
            for e in x.link_edges:
                y = e.other_vert(x)
                if y.index not in seen: seen.add(y.index); st.append(y)
        parts.append(part)
    most = max(map(len, parts)); lost = [x for part in parts if len(part) < most for x in part]; print('CRUMBS', name, len(parts) - 1, len(lost)); bmesh.ops.delete(bm, geom=lost, context='VERTS'); bm.to_mesh(done); bm.free()
    done.name = name; done.shade_smooth(); return done
for name in ('cumulus', 'stylized-clouds'):
    before = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=f'{src}/{name}.glb'); new = [q for q in bpy.data.objects if q not in before]
    for q in [q for q in new if q.type == 'MESH']:
        bm = bmesh.new(); bm.from_mesh(q.data); bm.transform(q.matrix_world); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4 * max(q.dimensions))
        seen = set(); bm.verts.ensure_lookup_table()
        for v in bm.verts:
            if v.index in seen: continue
            st, part = [v], []; seen.add(v.index)
            while st:
                x = st.pop(); part.append(x)
                for e in x.link_edges:
                    y = e.other_vert(x)
                    if y.index not in seen: seen.add(y.index); st.append(y)
            if len(part) < 5000: continue                                          # the ground under one of them, and the plain round ones
            keep = {x.index for x in part}; one = bm.copy(); one.verts.ensure_lookup_table(); bmesh.ops.delete(one, geom=[x for x in one.verts if x.index not in keep], context='VERTS')
            lo = Vector([min(x.co[i] for x in one.verts) for i in range(3)]); hi = Vector([max(x.co[i] for x in one.verts) for i in range(3)]); wide = max(hi.x - lo.x, hi.y - lo.y)
            bmesh.ops.transform(one, matrix=Matrix.Scale(1 / wide, 4) @ Matrix.Translation(-Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))), verts=one.verts); bmesh.ops.recalc_face_normals(one, faces=one.faces)
            me = roughen(one, f'{name}{len(shapes)}'); shapes.append(me); print('CLOUD', me.name, len(me.polygons), 'open edges', sum(e.is_boundary for e in one.edges), 'tall', round((hi.z - lo.z) / wide, 2)); one.free()
        bm.free()
    for q in new: bpy.data.objects.remove(q)

m = bpy.data.materials.new('cloud'); m.use_nodes = True; nt = m.node_tree; nt.nodes.clear()
vol = nt.nodes.new('ShaderNodeVolumeScatter'); vol.inputs['Color'].default_value = (.996, .996, .996, 1); vol.inputs['Anisotropy'].default_value = o['aniso']; vol.inputs['Density'].default_value = o['dens']
om = nt.nodes.new('ShaderNodeOutputMaterial'); nt.links.new(vol.outputs[0], om.inputs['Volume'])
for me in shapes: me.materials.clear(); me.materials.append(m)
def put(me, x, y, z, size, tall=1., turn=None, tip=0.):
    q = bpy.data.objects.new('c', me); sc.collection.objects.link(q); q.location = (x, y, z); q.scale = (size, size, size * tall); q.rotation_euler = (tip, 0, R.uniform(0, 6.283) if turn is None else turn); return q
camera = Vector((0, 0, o['cam'])); count = 0
if o['one'] == 1:
    # A long low heap with a flat enough face, everything big in the middle.
    for x, z, big, tall in ((-7.4, -1.5, 5.4, .62), (-4.4, -1., 8.2, .62), (-.6, -1.1, 9.6, .60), (3.4, -.9, 8.8, .62), (7.2, -1.4, 5.6, .6)): put(shapes[R.choice((0, 0, 1))], x + R.uniform(-.7, .7), R.uniform(0, 1.2), z - big * .16, big * R.uniform(.92, 1.06), tall)
    for x in (-7, -5, -3, -1, 1, 3, 5, 6.8): put(R.choice(shapes), x + R.uniform(-.5, .5), -2.6 + R.uniform(-.3, .3), -2.9 + R.uniform(-.25, .35), R.uniform(4.2, 5.8), .62)
    for x in (-5, -2, 1, 4): put(R.choice(shapes), x + R.uniform(-.7, .7), -3.2, -3.4 + R.uniform(-.2, .3), R.uniform(4., 5.4), .42)
elif o['one'] == 2:
    x = -o['span'] * .6
    while x < o['span'] * .6:
        rise = 1.5 * math.exp(-(x / (o['span'] * .24)) ** 2); big = R.uniform(4.4, 7.5)
        put(R.choice(shapes), x, R.uniform(0, 2.5), -big * .30 + rise + R.uniform(-.5, .3), big, .62); put(R.choice(shapes), x + R.uniform(-1, 1), -2.6, -3.1 + rise, R.uniform(4, 6), .6); x += big * .30
elif o['one'] == 3: put(shapes[o['seed'] % len(shapes)], 0, 0, -2.6, 9.5, .8); put(R.choice(shapes), R.uniform(-3.5, 3.5), -1, -2.4, 5., .8); put(R.choice(shapes), R.uniform(-4, 4), -.5, -2., 3.6, .7)
else:
    # Laid out like a real deck: rows of them, crowded where it is thick and missing where the sea shows.
    y = o['back']
    while y < o['depth']:
        step = o['size'] * (.40 + max(0, y) / o['depth'] * .55); x = -(abs(y) * 1.5 + 40)
        while x < abs(y) * 1.5 + 40:
            px, py = x + R.uniform(-.4, .4) * step, y + R.uniform(-.4, .4) * step
            n = noise.noise((px * .021 + o['seed'] * 7.7, py * .021, 0)) * .5 + noise.noise((px * .055, py * .055 + o['seed'] * 3.1, 9)) * .25
            if n > o['gap'] - .42:
                big = o['size'] * (.55 + max(0, n + .25) * 1.5) * R.uniform(.7, 1.25); near = (Vector((px, py, 0)) - camera).length
                if near > o['size'] * .35:
                    me = shapes[0] if R.random() < .5 else R.choice(shapes); tall = R.uniform(.65, 1.); turn = R.uniform(0, 6.283)
                    if not o['front'] or near < o['front']: put(me, px, py, -big * .62 + n * 3.2 - 2.6, big, tall, turn); count += 1
            x += step
        y += step
print('PLACED', count)

w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; nt = w.node_tree; bg = nt.nodes['Background']
sky = nt.nodes.new('ShaderNodeTexSky'); sky.sky_type = 'MULTIPLE_SCATTERING'; sky.sun_elevation = math.radians(o['el']); sky.sun_rotation = math.radians(o['az']); sky.altitude = 3500; sky.sun_disc = False
sky.air_density = 1.; sky.aerosol_density = .6; sky.ozone_density = 1.6; nt.links.new(sky.outputs[0], bg.inputs[0]); bg.inputs[1].default_value = .16 * o['sky']
L = bpy.data.lights.new('sun', 'SUN'); L.energy = 5.2 * o['sun']; L.angle = math.radians(1.2); t = max(0, min(1, o['el'] / 25)); L.color = (1, .50 + .42 * t, .24 + .62 * t)
if o['lamp']:
    nt.links.remove(bg.inputs[0].links[0]); bg.inputs[0].default_value = (1, 1, 1, 1); bg.inputs[1].default_value = 1. if o['lamp'] == 2 else 0.; L.color = (1, 1, 1); L.energy = 0. if o['lamp'] == 2 else 5.; L.angle = math.radians(8)
    o['el'], o['az'] = (42., 146.) if o['lamp'] == 1 else (24., 14.)
S = bpy.data.objects.new('sun', L); sc.collection.objects.link(S); e, a = math.radians(o['el']), math.radians(o['az'])
S.rotation_euler = Vector((math.sin(a) * math.cos(e), math.cos(a) * math.cos(e), math.sin(e))).to_track_quat('Z', 'Y').to_euler()
cd = bpy.data.cameras.new('c'); co = bpy.data.objects.new('c', cd); sc.collection.objects.link(co); sc.camera = co; co.location = camera; co.rotation_euler = (math.radians(90 + (0 if o['pano'] else o['pitch'])), 0, 0); cd.clip_end = 5000
if o['one']:
    cd.type = 'ORTHO'; cd.ortho_scale = o['span']; co.location = (0, -60, 0); co.rotation_euler = (math.radians(90), 0, 0)
elif o['pano']:
    cd.type = 'PANO'; cd.panorama_type = 'EQUIRECTANGULAR'; cd.latitude_min, cd.latitude_max, cd.longitude_min, cd.longitude_max = [math.radians(o[k]) for k in ('lat0', 'lat1', 'lon0', 'lon1')]
else: cd.sensor_fit = 'HORIZONTAL'; cd.angle = math.radians(o['fov'])
im = sc.render.image_settings
if out.endswith('.exr'): im.file_format = 'OPEN_EXR'; im.color_depth = '16'; im.color_mode = 'RGBA'
else: im.file_format = 'JPEG'; im.quality = 90; sc.view_settings.view_transform = 'AgX'
sc.render.filepath = out; t0 = time.time(); bpy.ops.render.render(write_still=True); print('RENDERED', out, round(time.time() - t0, 1), 's')
