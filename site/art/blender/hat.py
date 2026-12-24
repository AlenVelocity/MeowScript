"""Fit "SantaClausHat" (ayumi ikeda, CC BY 4.0) between the ears of the cat, dye it, and give the tip joints to hang by.
blender -b --factory-startup --python hat.py -- santa-hat.glb public_dir"""
import sys, os, json, struct
import numpy as np
from mathutils import Matrix, Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pack import load, arrays, pixels
import bpy
src, out = sys.argv[-2:]
# Where it goes, in the space the cat was modelled in: x is its left, y is up and z is forward. Angles are in degrees.
AT, SIZE = Vector((.0, .735, .735)), 1.95
LEAN, NOD, TURN = -10, 6, 118               # towards the side the tip is on, over the forehead, and how far round the tip is from the back
LONG, BOBBLE = 1.4, 1.35                  # how much is added to the tip and to what is on the end of it, so that they can be seen from far away
RED, WHITE = (.58, .016, .020), (.93, .90, .84)
JOINTS = 5
ss = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
o = load(src); P, N, U, T = arrays(o)
im = pixels(next(i for i in bpy.data.images if i.size[0])); H, W = im.shape[:2]
rgb = im[np.clip((U[:, 1] * H).astype(int), 0, H - 1), np.clip((U[:, 0] * W).astype(int), 0, W - 1), :3]
cloth = rgb[:, 0] - rgb[:, 1] > .35
# The creases are painted on, so they come across, and the colours don't.
tone = np.where(cloth, rgb[:, 0], rgb.mean(1)); tone = .55 + .45 * tone / tone.max()
C = np.where(cloth[:, None], RED, WHITE) * tone[:, None]
# It was made to sit on the back of a head. Stand it on its brim, with the tip still at the back.
y, z = P[:, 1], -P[:, 2]                  # up, and towards the back
bobble = ~cloth & (U[:, 0] < .3); band = ~cloth & ~bobble; rim = np.c_[P[band, 0], y[band], z[band]]; mid = rim.mean(0); up = np.linalg.svd(rim - mid, full_matrices=False)[2][2]; up *= np.sign(up[1])
# Down the middle of the tip, from where it leaves the hat to the bobble.
way = np.array([(.130, .112), (.122, .142), (.100, .167), (.068, .181), (.027, .172)])
fine = np.linspace(0, len(way) - 1, 200); way = np.c_[[np.interp(fine, range(len(way)), way[:, k]) for k in (0, 1)]].T
for _ in range(60): way[1:-1] = (way[:-2] + way[2:]) / 2 * .5 + way[1:-1] * .5
run = np.r_[0, np.cumsum(np.linalg.norm(np.diff(way, axis=0), axis=1))]
joints = np.array([[0, *(np.interp(s, run, way[:, k]) for k in (0, 1))] for s in np.linspace(0, run[-1], JOINTS + 1)])
near = np.array([run[np.argmin((way[:, 0] - a) ** 2 + (way[:, 1] - b) ** 2)] for a, b in zip(y, z)]) / run[-1] * JOINTS
# The back of the hat is right behind the tip, and stays where it is.
near *= np.maximum(ss(.104, .150, z) * ss(.070, .105, y), z > .141); near[band] = 0; near[bobble] = JOINTS
lo = np.clip(np.floor(near - .5), -1, JOINTS - 1).astype(int); f = np.clip(near - .5 - lo, 0, 1); hi = np.minimum(lo + 1, JOINTS - 1); f[bobble] = 1
f = f * f * (3 - 2 * f); I = np.c_[lo + 1, hi + 1, lo * 0, lo * 0]; W4 = np.c_[1 - f, f, f * 0, f * 0]     # 0 is the hat itself
# Bones to the cat.
upright = Vector(up).rotation_difference(Vector((0, 1, 0))).to_matrix()
flip = Matrix(((1, 0, 0), (0, 1, 0), (0, 0, -1)))        # the back is -z on the cat
rad = np.radians; put = Matrix.Rotation(rad(LEAN), 3, 'Z') @ Matrix.Rotation(rad(NOD), 3, 'X') @ Matrix.Rotation(rad(-TURN), 3, 'Y')
A = np.array(put @ flip @ upright @ flip); A0 = lambda q: (np.asarray(q) * (1, 1, -1) - mid * (1, 1, -1)) @ A.T * SIZE + np.array(AT)
P2 = A0(np.c_[P[:, 0], y, z]); N2 = N @ A.T; J = A0(joints)
grown = np.r_[J[:1], J[:1] + np.cumsum(np.diff(J, axis=0) * LONG, axis=0)]; moved = np.r_[[[0, 0, 0]], (grown - J)[:-1] + np.diff(grown - J, axis=0) / 2]
P2 += (W4[:, :2, None] * moved[I[:, :2]]).sum(1); J = grown; ball = P2[bobble].mean(0); P2[bobble] = ball + (P2[bobble] - ball) * BOBBLE
print('RIM', P2[band].min(0).round(3), P2[band].max(0).round(3), 'TOP', P2.max(0).round(3), 'JOINTS', J.round(3).tolist())
s8 = lambda a: np.c_[np.round(np.clip(a, -1, 1) * 127), np.zeros(len(a))].astype('i1')
srgb = np.where(C < .0031308, C * 12.92, 1.055 * np.power(np.maximum(C, 1e-6), 1 / 2.4) - .055)
w8 = np.round(W4 * 255).astype(int); w8[:, 0] += 255 - w8.sum(1)
blobs = dict(position=np.c_[np.round(P2 / 2 * 32767), np.zeros(len(P2))].astype('<i2'), normal=s8(N2), coat=np.c_[np.round(srgb * 255), np.full(len(P2), 255)].astype('u1'), skinIndex=I.astype('u1'), skinWeight=w8.astype('u1'), index=T.astype('<u2'))
head, body = dict(joints=J.round(5).tolist(), scale=2, parts={}), b''
for k, a in blobs.items():
    while len(body) % 4: body += b'\0'
    head['parts'][k] = [len(body), a.size]; body += a.tobytes()
h = json.dumps(head, separators=(',', ':')).encode(); h += b' ' * (-len(h) % 4)
open(out + '/hat.bin', 'wb').write(struct.pack('<I', len(h)) + h + body); print('PACKED', len(P2), 'verts', len(T) // 3, 'tris', round((len(h) + len(body)) / 1024), 'KB')
