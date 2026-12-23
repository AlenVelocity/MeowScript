"""Make a Blender file for trying other colours on the cat. Each part of the coat is one swatch.
blender -b --factory-startup --python cat_colours.py -- build_dir cat-colours.blend [picture.png]
To put the colours on the site, give the saved file to cat_paint.py."""
import bpy, os, sys, math
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cat_paint as cp
args = sys.argv[sys.argv.index('--') + 1:]
blend, picture = os.path.abspath(args[1]), args[2] if len(args) > 2 else None
bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.delete()
ss, Z = cp.ss, cp.Z
KEYS = ('ginger', 'stripes', 'white', 'ears', 'nose', 'under_eye', 'eye', 'iris', 'middle', 'pupil', 'lid', 'mouth')
points, faces, masks = [], [], {k: [] for k in KEYS}
def add(P, F, **m):
    start = sum(map(len, points)); points.append(np.asarray(P, float)); faces.extend([[i + start for i in f] for f in F])
    for k in KEYS: masks[k].append(np.broadcast_to(m.get(k, 0.), len(P)).astype(float))
def ball(at, size, turn, u=96, v=64):
    a, b = np.meshgrid(np.linspace(0, math.pi, v + 1), np.linspace(0, 2 * math.pi, u, endpoint=False), indexing='ij')
    q = np.stack([np.sin(a) * np.cos(b), np.cos(a), np.sin(a) * np.sin(b)], -1).reshape(-1, 3)
    F = [[i * u + j, i * u + (j + 1) % u, (i + 1) * u + (j + 1) % u, (i + 1) * u + j] for i in range(v) for j in range(u)]
    cx, sx, cy, sy = math.cos(turn[0]), math.sin(turn[0]), math.cos(turn[1]), math.sin(turn[1])
    R = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]]) @ np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    return q, (q * size) @ R.T + np.array(at), F
# The coat, painted by the same rules as the one on the site.
P, N, T, I, W = (Z[f'{k}2'] for k in 'PNTIW')
*_, coat = cp.paint(P, N, I, W); add(P, T.tolist(), **coat)
# The mouth is a thin line laid on the skin, where the fur parts on the site.
from mathutils import Vector
from mathutils.bvhtree import BVHTree
skin_at = BVHTree.FromPolygons(P.tolist(), T.tolist())
line = []
for x in np.linspace(-.11, .11, 41):
    hit = skin_at.ray_cast(Vector((x, .300 + .05 * float(ss(0, .09, .09 - abs(x))), 3)), Vector((0, 0, -1)))[0]
    if hit: line.append(np.array(hit))
turns = np.linspace(0, 2 * math.pi, 8, endpoint=False); ring = np.stack([0 * turns, np.cos(turns), np.sin(turns)], 1) * .0055
add(np.concatenate([p + ring for p in line]), [[i * 8 + j, i * 8 + (j + 1) % 8, (i + 1) * 8 + (j + 1) % 8, (i + 1) * 8 + j] for i in range(len(line) - 1) for j in range(8)], mouth=1.)
q, p, F = ball((0, .385, 1.222), (.058, .037, .034), (-.35, 0), 32, 20); add(p, F, nose=1.)
for side in (1, -1):
    q, p, F = ball((side * .172, .522, .948), (.132, .136, .122), (-.12, side * .3))
    t = side * .21; g = np.array([-math.sin(t), .10, math.cos(t)]); g /= np.linalg.norm(g)
    r = np.cross([0, 1, 0], g); r /= np.linalg.norm(r); up = np.cross(g, r); x, y = q @ r, q @ up
    front = q @ g > 0; d = np.hypot(x, y) / .8; pd = np.hypot(x / .46, y / .86) / .70
    lid = np.maximum(ss(-.02, .02, q[:, 1] - (.56 - .20 * q[:, 0] ** 2)), ss(-.02, .02, -.95 + .30 * q[:, 0] ** 2 - q[:, 1]))
    add(p, F, eye=1., iris=ss(1.03, .97, d) * front, middle=ss(.62, .28, d), pupil=ss(1.03, .95, pd) * front, lid=lid)
    for k in range(4):
        a = np.array([side * (.13 + .012 * k), .345 - k * .028, 1.135 - .012 * k]); b = a + [side * (.62 - .05 * k), .10 - k * .09, -.02 - .05 * k]
        s = np.linspace(0, 1, 10); c = a + (b - a) * s[:, None]; c[:, 1] += np.sin(s * math.pi) * .05; w = .0036 * (1 - s * .85)
        V = np.concatenate([[c[i] + [0, m * w[i], n * w[i]] for m, n in ((0, 1), (.87, -.5), (-.87, -.5))] for i in range(10)])
        add(V, [[i * 3 + j, i * 3 + 3 + j, i * 3 + 3 + (j + 1) % 3, i * 3 + (j + 1) % 3] for i in range(9) for j in range(3)], white=1.)
P = np.concatenate(points); P = np.stack([P[:, 0], -P[:, 2], P[:, 1]], 1); P[:, 2] -= P[:, 2].min()
me = bpy.data.meshes.new('Cat'); me.from_pydata(P.tolist(), [], faces); me.shade_smooth()
for k in KEYS: me.attributes.new(k, 'FLOAT', 'POINT').data.foreach_set('value', np.concatenate(masks[k]).astype('f4'))
cat = bpy.data.objects.new('Cat', me); bpy.context.scene.collection.objects.link(cat)

# One node with all the swatches on it.
g = bpy.data.node_groups.new('Cat colours', 'ShaderNodeTree'); nodes, wire = g.nodes, g.links.new
g.interface.new_socket('Shader', in_out='OUTPUT', socket_type='NodeSocketShader')
EYES = {'Eyes': (.98, .66, .13), 'Eyes near the middle': (.62, .70, .16)}
for name, c in [*cp.COAT.items(), *EYES.items()]:
    g.interface.new_socket(name, in_out='INPUT', socket_type='NodeSocketColor').default_value = (*map(float, c), 1)
ask, x = nodes.new('NodeGroupInput'), 0
def mix(a, b, t):
    global x
    n = nodes.new('ShaderNodeMix'); n.data_type = 'RGBA'; n.location = (x, 0); x += 180
    for socket, v in ((n.inputs[6], a), (n.inputs[7], b), (n.inputs[0], t)):
        if isinstance(v, str): m = nodes.new('ShaderNodeAttribute'); m.attribute_name = v; wire(m.outputs['Fac'], socket)
        elif isinstance(v, (tuple, float)): socket.default_value = (*v, 1) if isinstance(v, tuple) else v
        else: wire(v, socket)
    return n.outputs[2]
A = ask.outputs; DARK = (.02, .012, .01)
c = mix(A['Lighter fur'], A['Main fur'], 'ginger')
for name, m in (('Stripes', 'stripes'), ('White fur', 'white'), ('Inside the ears', 'ears'), ('Nose skin', 'nose')): c = mix(c, A[name], m)
c = mix(c, mix(A['Lighter fur'], A['White fur'], .45), 'under_eye'); c = mix(c, DARK, 'mouth')
e = mix(DARK, mix(A['Eyes'], A['Eyes near the middle'], 'middle'), 'iris'); e = mix(mix(e, DARK, 'pupil'), mix(A['Main fur'], A['Stripes'], .6), 'lid')
c = mix(c, e, 'eye')
skin = nodes.new('ShaderNodeBsdfPrincipled'); skin.location = (x, 0); wire(c, skin.inputs['Base Color'])
shine = mix((.9,) * 3, (.12,) * 3, 'eye'); wire(shine, skin.inputs['Roughness']); skin.inputs['Specular IOR Level'].default_value = .25
end = nodes.new('NodeGroupOutput'); end.location = (x + 300, 0); wire(skin.outputs[0], end.inputs[0])
mat = bpy.data.materials.new('Cat'); tree = mat.node_tree; tree.nodes.clear()
box = tree.nodes.new('ShaderNodeGroup'); box.node_tree = g; box.width = 260; out = tree.nodes.new('ShaderNodeOutputMaterial'); out.location = (340, 0)
tree.links.new(box.outputs[0], out.inputs[0]); me.materials.append(mat)

# Daylight, and nothing else in the room.
sc = bpy.context.scene; sc.render.engine = 'BLENDER_EEVEE'; sc.view_settings.view_transform = 'Standard'
sun = bpy.data.objects.new('Sun', bpy.data.lights.new('Sun', 'SUN')); sun.data.energy = 2.9; sun.data.angle = .3; sun.rotation_euler = (.75, .15, -.6); sc.collection.objects.link(sun)
world = sc.world or bpy.data.worlds.new('Sky'); sc.world = world
sky = next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND'); sky.inputs[0].default_value = (.24, .38, .66, 1); sky.inputs[1].default_value = 1.
cam = bpy.data.objects.new('Camera', bpy.data.cameras.new('Camera')); sc.collection.objects.link(cam); sc.camera = cam
mid = Vector((0, 0, float(P[:, 2].max()) * .5)); cam.location = mid + Vector((1.5, -6., .9)); turn = (mid - cam.location).to_track_quat('-Z', 'Y'); cam.rotation_euler = turn.to_euler(); cam.data.lens = 70
sun.hide_select = cam.hide_select = True
bpy.context.view_layer.objects.active = cat; cat.select_set(True)
for screen in bpy.data.screens:
    for area in screen.areas:
        s = area.spaces.active
        if area.type == 'VIEW_3D':
            s.shading.type = 'RENDERED'; s.overlay.show_overlays = False; s.show_gizmo = False; v = s.region_3d
            v.view_perspective = 'PERSP'; v.view_location = mid; v.view_rotation = turn; v.view_distance = 5.2
        elif area.type == 'PROPERTIES':
            try: s.context = 'MATERIAL'
            except TypeError as why: print('PROPERTIES', why)
bpy.ops.wm.save_as_mainfile(filepath=blend); print('SAVED', blend)
if picture:
    sc.render.resolution_x, sc.render.resolution_y = 1100, 900; sc.render.filepath = os.path.abspath(picture); bpy.ops.render.render(write_still=True)
