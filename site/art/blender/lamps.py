"""Packs clouds that were rendered one lamp at a time (name1.exr the side, name2.exr the sky, name3.exr behind).
blender -b --factory-startup --python lamps.py -- atlas out.png WIDTH HEIGHT name ...    grey rows for WebGL: side, sky, behind, how solid, for each cloud
blender -b --factory-startup --python lamps.py -- edge outdir name                       three see-through pictures for CSS masks, solid all the way down"""
import bpy, sys, numpy as np
kind, *a = sys.argv[sys.argv.index('--') + 1:]
def load(path):
    im = bpy.data.images.load(path); W, H = im.size; p = np.empty(W * H * 4, 'f4'); im.pixels.foreach_get(p); return p.reshape(H, W, 4)[::-1]
def soften(x, r):
    k = np.exp(-.5 * (np.arange(-int(r * 3) - 1, int(r * 3) + 2) / r) ** 2); k /= k.sum(); m = len(k) // 2
    for ax in (0, 1): q = np.pad(x, [(m, m) if i == ax else (0, 0) for i in range(2)], mode='edge'); x = sum(v * np.take(q, np.arange(i, i + x.shape[ax]), axis=ax) for i, v in enumerate(k))
    return x
def lamps(name):
    px = [load(f'{name}{i}.exr') for i in (1, 2, 3)]; W = px[0].shape[1]; full = np.clip(px[1][..., 3], 0, 1); sure = (full > .92).astype('f4')
    # Thin at the edges, the way they are, and no speckle where the render had little to go on.
    solid = np.clip((soften(full, W / 420) - .36) / .60, 0, 1); solid = solid * solid * (3 - 2 * solid); near = soften(sure, W / 900); wide = soften(sure, W / 110); light = []
    for i, p in enumerate(px):
        g = p[..., :3].mean(2) * sure; a_, b_ = soften(g, W / 900) / np.maximum(near, 1e-3), soften(g, W / 110) / np.maximum(wide, 1e-3); t = np.clip(near * 2.2 - .4, 0, 1)
        light.append(np.clip((a_ * t + b_ * (1 - t)) / (1.05 if i < 2 else 1.1), 0, 1) ** (1 / 2.2))                                                                  # colour carries on past the edge
    return light, solid
def save(path, rgba, size=None):
    H, W = rgba.shape[:2]; n = bpy.data.images.new('o', W, H, alpha=True); n.alpha_mode = 'STRAIGHT'; n.pixels.foreach_set(rgba[::-1].astype('f4').ravel())
    if size: n.scale(*size)
    n.file_format = 'PNG'; n.save(filepath=path); print('PACKED', path, *n.size)
grey = lambda x: np.concatenate([np.repeat(x[..., None], 3, 2), np.ones((*x.shape, 1))], 2)
if kind == 'atlas':
    out, w, h, *names = a; rows = []
    for name in names:
        light, solid = lamps(name); H = solid.shape[0]; ys, xs = np.where(solid > .3); y0, y1, x0, x1 = ys.min(), ys.max(), xs.min(), xs.max(); m = 8
        # The models are flat underneath. Clouds are too, but not like that.
        solid = solid * np.clip((y1 - np.arange(H)[:, None]) / (.20 * (y1 - y0)), 0, 1) ** .8
        for x in (*light, solid):
            cut = np.pad(x, m)[y0:y1 + 2 * m, x0:x1 + 2 * m]; n = bpy.data.images.new('c', cut.shape[1], cut.shape[0], float_buffer=True); n.pixels.foreach_set(grey(cut)[::-1].astype('f4').ravel()); n.scale(int(w), int(h)); q = np.empty(int(w) * int(h) * 4, 'f4'); n.pixels.foreach_get(q); rows.append(q.reshape(int(h), int(w), 4)[::-1, :, 0])
    save(out, grey(np.clip(np.concatenate(rows, 0), 0, 1)))
else:
    out, name = a; (side, sky, behind), solid = lamps(name); H, W = solid.shape; solid = np.maximum.accumulate(solid, 0); body = np.maximum.accumulate(soften(solid, W / 200), 0); top = np.argmax(solid > .5, 0)
    # Below the edge the light evens out, so that there is somewhere to write.
    deep = np.clip((np.arange(H)[:, None] - top[None, :]) / (H * .42), 0, 1); deep = deep * deep * (3 - 2 * deep)
    for file, x in (('solid', solid), ('side', solid * np.clip(side ** 1.5 * 1.18, 0, 1) * (1 - deep) + deep), ('behind', solid * behind ** 1.4 * (1 - deep))): save(f'{out}/bank-{file}.png', np.concatenate([np.ones((H, W, 3)), np.clip(x, 0, 1)[..., None]], 2))
