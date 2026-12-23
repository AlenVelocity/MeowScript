"""What boxes.py and tv.py both need: getting a model in, and getting it out as one small file."""
import bpy, json, struct
import numpy as np
from mathutils import Matrix
def load(path, name=''):
    bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=path); o = next(o for o in bpy.data.objects if o.type == 'MESH' and name in o.name)
    o.data.transform(o.matrix_world); o.parent = None; o.matrix_world = Matrix(); return o
def arrays(o):
    """x is across, y is up, z is towards you."""
    me = o.data; me.calc_loop_triangles(); uv = me.uv_layers[0].data; n = me.corner_normals; seen, P, N, U, T = {}, [], [], [], []
    for t in me.loop_triangles:
        for l in t.loops:
            v = me.vertices[me.loops[l].vertex_index].co; k = (me.loops[l].vertex_index, *(round(x, 2) for x in n[l].vector), *(round(x, 4) for x in uv[l].uv))
            if k not in seen: seen[k] = len(P); P.append((v.x, v.z, -v.y)); N.append((n[l].vector.x, n[l].vector.z, -n[l].vector.y)); U.append(uv[l].uv[:])
            T.append(seen[k])
    return np.array(P), np.array(N), np.array(U), np.array(T)
def pixels(image): W, H = image.size; p = np.empty(W * H * 4, 'f4'); image.pixels.foreach_get(p); return p.reshape(H, W, 4)
def pack(things, path):
    head, body = dict(parts={}), b''
    for name, (P, N, U, T) in things.items():
        assert len(P) < 65536 and np.abs(P).max() < 4
        for k, a in dict(position=np.c_[np.round(P / 4 * 32767), np.zeros(len(P))].astype('<i2'), normal=np.c_[np.round(np.clip(N, -1, 1) * 127), np.zeros(len(N))].astype('i1'), uv=np.round(np.clip(np.c_[U[:, 0], 1 - U[:, 1]], 0, 1) * 65535).astype('<u2'), index=T.astype('<u2')).items():
            while len(body) % 4: body += b'\0'
            head['parts'][f'{name}.{k}'] = [len(body), a.size]; body += a.tobytes()
        print('PACKED', name, len(P), 'verts', len(T) // 3, 'tris')
    h = json.dumps(head, separators=(',', ':')).encode(); h += b' ' * (-len(h) % 4); open(path, 'wb').write(struct.pack('<I', len(h)) + h + body); print('PACKED', path, round((len(h) + len(body)) / 1024), 'KB')
