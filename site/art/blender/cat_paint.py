"""Paint the coat onto the smoothed cat and pack it for the site.
blender -b --factory-startup --python cat_paint.py -- build_dir public_dir [cat-colours.blend]
With the .blend, the colours are the ones picked in that file. See cat_colours.py."""
import sys, os, json, struct
import numpy as np
args = sys.argv[sys.argv.index('--') + 1:]
src, out = args[:2]
Z = np.load(src + '/raw.npz'); bones = json.load(open(src + '/bones.json')); names = [b['name'] for b in bones]
ss = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
mix = lambda a, b, t: a + (b - a) * (t[..., None] if np.ndim(a) and np.ndim(t) else t)
rng = np.random.default_rng(9); G = rng.random((32, 32, 32))
def noise(p, f):
    q = p * f + 100.; i = np.floor(q).astype(int); t = q - i; t = t * t * (3 - 2 * t); r = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = (t[:, 0] if dx else 1 - t[:, 0]) * (t[:, 1] if dy else 1 - t[:, 1]) * (t[:, 2] if dz else 1 - t[:, 2])
                r = r + w * G[(i[:, 0] + dx) % 32, (i[:, 1] + dy) % 32, (i[:, 2] + dz) % 32]
    return r * 2 - 1
lin = lambda h: np.array([((c / 255 + .055) / 1.055) ** 2.4 if c > 10 else c / 255 / 12.92 for c in (int(h[i:i + 2], 16) for i in (0, 2, 4))])
COAT = {'Main fur': 'E3893A', 'Lighter fur': 'F2B06A', 'Stripes': 'AE5418', 'White fur': 'FFF8EE', 'Nose skin': 'E58B86', 'Inside the ears': 'F0A79C'}
COAT = {k: lin(v) for k, v in COAT.items()}
if __name__ == '__main__' and len(args) > 2:
    import bpy
    with bpy.data.libraries.load(os.path.abspath(args[2])) as (there, here): here.materials = ['Cat']
    for i in next(n for n in here.materials[0].node_tree.nodes if n.type == 'GROUP').inputs:
        if i.name in COAT: COAT[i.name] = np.array(i.default_value[:3])
GINGER, PALE, DARK, WHITE, PINK, INNER = COAT.values()
def region(I, W, *keys):
    m = np.array([any(n == k or n.startswith(k) for k in keys) for n in names]); return (W * m[I]).sum(1)
def paint(P, N, I, W):
    x, y, z = P.T; ax = np.abs(x)
    head = region(I, W, 'head', 'ear', 'mouth', 'eye'); tail = region(I, W, 'tail'); ear = region(I, W, 'ear')
    lf = region(I, W, 'leg.upper.F', 'leg.lower.F', 'foot.F'); lb = region(I, W, 'thigh', 'leg.upper.B', 'leg.lower.B', 'foot.B'); leg = np.clip(lf + lb, 0, 1)
    torso = np.clip(1 - head - tail - leg, 0, 1)
    n1, n2, n3 = noise(P, 3.1), noise(P, 7.3), noise(P, 15.)
    # base: darker along the back, paler towards the sides
    back = ss(-.35, .25, y - .15 * head) * (1 - .4 * leg)
    c = mix(np.broadcast_to(PALE, P.shape), GINGER, ginger := ss(-.1, .8, back + n1 * .15)); c = np.array(c)
    # tabby bands
    wob = n1 * .55 + n2 * .22
    band = np.sin(z * 17 + wob * 3.2 + ax * 2.2 + (y * 2.0)); body = ss(.12, .62, band) * torso * ss(-.42, -.05, y + n2 * .06)
    spine = ss(.10, .02, ax + n2 * .03) * ss(-.02, .12, y) * torso * .8
    ringT = ss(.0, .5, np.sin(z * 19 + n1 * 1.2)) * ss(.5, .9, tail)
    ringL = ss(.15, .6, np.sin(y * 24 + n1 * 2 + z * 3)) * ss(.45, .9, leg) * ss(-.72, -.5, y)
    # face: the M, and cheek lines running back from the eyes
    top = ss(.62, .74, y) * ss(.55, .9, head)
    m = ss(-.1, .5, np.cos(ax * 44 - 2.6 + (z - .8) * 2)) * ss(.62, .70, y) * ss(.5, .85, head) * ss(.40, .28, ax) * ss(.02, .06, ax)
    ck = ss(.35, .8, np.sin((y * 1.0 + z * .55) * 34 + n1)) * ss(.55, .9, head) * ss(.24, .32, ax) * ss(.62, .5, y) * ss(.15, .25, y) * ss(1.02, .86, z)
    dark = np.clip(np.maximum.reduce([body, spine, ringT * .95, ringL * .8, m * .9, ck * .8]), 0, 1)
    c = mix(c, DARK, dark * .86)
    # white: muzzle and blaze, chin, bib, belly, socks, tip of the tail
    muz = ((x / .235) ** 2 + ((y - .27) / .17) ** 2 + ((z - 1.12) / .27) ** 2)
    w = ss(1.25, .85, muz + n3 * .12)
    w = np.maximum(w, ss(.056, .034, ax - .045 * ss(.70, .42, y) + n3 * .006) * ss(.76, .66, y) * ss(.75, .9, z) * head)
    under = ss(-.05, -.35, N[:, 1] + n2 * .12) * torso * ss(.05, -.12, y); w = np.maximum(w, under)
    bib = ss(.33, .5, z + n2 * .05) * ss(.28, .12, y) * ss(-.2, .15, N[:, 2]) * (1 - ss(.6, 1, head) * ss(.1, .3, y)); w = np.maximum(w, bib)
    chin = ss(.16, .06, y + n3 * .02) * ss(.5, .7, z) * ss(.4, .9, head); w = np.maximum(w, chin)
    w = np.maximum(w, ss(-.52, -.62, y + n2 * .05 - .10 * (lb > .5)) * leg)
    w = np.maximum(w, ss(-1.40, -1.47, z + n2 * .03) * tail)
    c = mix(c, WHITE, w)
    # ears: pink inside; nose
    inner = ear * ss(.25, .55, N[:, 2]) ; c = mix(c, INNER, inner * .9)
    nose = ss(1.35, .85, (x / .062) ** 2 + ((y - .440) / .034) ** 2 + ((z - 1.235) / .09) ** 2); c = mix(c, PINK, nose)
    eye = np.minimum(((ax - .172) / .145) ** 2 + ((y - .522) / .145) ** 2, 9) + 9 * (z < .8)
    under_eye = ss(1.7, 1.1, eye) * ss(.46, .40, y) * .8; c = mix(c, PALE * .55 + WHITE * .45, under_eye)
    masks = dict(ginger=ginger, stripes=dark * .86, white=w, ears=inner * .9, nose=nose, under_eye=under_eye)
    return np.clip(c, 0, 1), masks
def pack(level, path):
    P, N, T, I, W = (Z[f'{k}{level}'] for k in 'PNTIW'); M = Z[f'M{level}']
    c, _ = paint(P, N, I, W)
    s8 = lambda a: np.concatenate([np.round(np.clip(a, -1, 1) * 127).astype('i1'), np.zeros((len(a), 1), 'i1')], 1)
    w8 = np.round(W * 255).astype(int); w8[:, 0] += 255 - w8.sum(1)
    srgb = np.where(c < .0031308, c * 12.92, 1.055 * np.power(np.maximum(c, 1e-6), 1 / 2.4) - .055)
    col = np.concatenate([np.round(srgb * 255), np.round(np.clip(1 - M, 0, 1) * 255)[:, None]], 1).astype('u1')
    tp, tn, tt = Z['trimP'], Z['trimN'], Z['trimT']
    q = lambda a: np.concatenate([np.round(a / 2 * 32767).astype('<i2'), np.zeros((len(a), 1), '<i2')], 1)
    blobs = dict(position=q(P), normal=s8(N), coat=col, skinIndex=I.astype('u1'), skinWeight=w8.astype('u1'), index=T.astype('<u2').reshape(-1), trimPosition=q(tp), trimNormal=s8(tn), trimIndex=tt.astype('<u2').reshape(-1))
    head, body = dict(bones=bones, scale=2, parts={}), b''
    for k, a in blobs.items():
        while len(body) % 4: body += b'\0'
        head['parts'][k] = [len(body), a.size]; body += a.tobytes()
    h = json.dumps(head, separators=(',', ':')).encode(); h += b' ' * (-len(h) % 4)
    open(path, 'wb').write(struct.pack('<I', len(h)) + h + body); print('PACKED', path, len(P), 'verts', len(T), 'tris', round((len(h) + len(body)) / 1024), 'KB')
if __name__ == '__main__':
    os.makedirs(out, exist_ok=True)
    pack(2, out + '/cat.bin'); pack(1, out + '/cat-small.bin')
