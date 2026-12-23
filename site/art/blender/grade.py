"""Grade a linear EXR into a display picture.
blender -b --factory-startup --python grade.py -- in.exr out.webp key=value ..."""
import bpy, sys, numpy as np
a = sys.argv[sys.argv.index('--') + 1:]; src, out = a[:2]
o = dict(exp=1.0, sat=1.12, con=1.08, warm=0.0, lift=0.0, q=88, w=0, h=0, lr=.02, lg=.0, lb=.05, hr=1.04, hg=1.0, hb=.95, mixl=.35, alpha=0, mask=0, soft=0)
for k, v in (x.split('=') for x in a[2:]): o[k] = float(v)
im = bpy.data.images.load(src); W, H = im.size; px = np.empty(W * H * 4, 'f4'); im.pixels.foreach_get(px); px = px.reshape(H, W, 4); A = np.clip(px[..., 3:4], 0, 1).astype('f8'); c = px[..., :3].astype('f8')
def soften(a, r):                                                               # the denoiser leaves alpha alone
    k = np.exp(-.5 * (np.arange(-3 * int(r + 1), 3 * int(r + 1) + 1) / r) ** 2); k /= k.sum(); m = len(k) // 2
    for ax in (0, 1):
        q = np.pad(a, [(m, m) if i == ax else (0, 0) for i in range(3)], mode='edge'); a = sum(w * np.take(q, np.arange(i, i + a.shape[ax]), axis=ax) for i, w in enumerate(k))
    return a
if o['soft']: A = soften(A, o['soft'])
if o['alpha']: c = c / np.maximum(A, .02)
c = np.maximum(c, 0) * o['exp']; c *= np.array([1 + o['warm'], 1, 1 - o['warm']])
f = lambda x: (x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14)       # filmic shoulder
Lw = np.array([.2126, .7152, .0722]); l = (c @ Lw)[..., None]
t = f(c) * (1 - o['mixl']) + (c / np.maximum(l, 1e-6) * f(l)) * o['mixl']; t = np.clip(t, 0, None)
l = (t @ Lw)[..., None]; t = l + (t - l) * o['sat']
s = np.where(t < .0031308, t * 12.92, 1.055 * np.power(np.maximum(t, 1e-6), 1 / 2.4) - .055)
s = .5 + (s - .5) * o['con']
l = np.clip((s @ Lw)[..., None], 0, 1); s = s * (1 + (np.array([o['hr'], o['hg'], o['hb']]) - 1) * l) + np.array([o['lr'], o['lg'], o['lb']]) * (1 - l) ** 2
s += (np.random.default_rng(1).random(s.shape) - .5) * 1.4 / 255                                                                 # dither the sky
s = np.clip(s, 0, 1).astype('f4')
if o['mask']: s = np.repeat(np.clip(A, 0, 1), 3, 2).astype('f4')
n = bpy.data.images.new('o', W, H, alpha=bool(o['alpha'])); n.pixels.foreach_set(np.concatenate([s, A.astype('f4') if o['alpha'] else np.ones((H, W, 1), 'f4')], 2).ravel())
if o['w']: n.scale(int(o['w']), int(o['h'] or o['w'] * H / W))
sc = bpy.context.scene; st = sc.render.image_settings; n.file_format = 'WEBP' if out.endswith('webp') else 'JPEG' if out.endswith('jpg') else 'PNG'
n.save(filepath=out, quality=int(o['q'])) ; print('GRADED', out, W, H)
