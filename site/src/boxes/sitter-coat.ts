import { blob, PALETTE, stripe } from "@/cat/paint";
import type { Coat } from "@/cat/pelt";
import { headLie, paintHead } from "@/cat/small-head";

export const SITTER = { width: 240, height: 260 };
export const SITTER_HEAD = { x: 120, y: 142, r: 86 };

/** Head and shoulders; the box hides the rest. */
export const sitterCoat: Coat = {
  hairLength: 15,
  hairWidth: 1.15,
  paint(ctx, w) {
    const s = w / SITTER.width;
    ctx.save();
    ctx.scale(s, s);
    ctx.fillStyle = PALETTE.gingerDeep;
    blob(ctx, 120, 270, 92, 82);
    ctx.fillStyle = PALETTE.rust;
    for (const side of [-1, 1]) {
      stripe(ctx, [[120 + side * 96, 236], [120 + side * 80, 232], [120 + side * 64, 236], [120 + side * 50, 246]], 14, "tip");
    }
    ctx.fillStyle = PALETTE.cream;
    blob(ctx, 120, 262, 40, 60);
    paintHead(ctx, SITTER_HEAD);
    ctx.restore();
  },
  lie(x, y, w) {
    const s = w / SITTER.width;
    return headLie(x / s, y / s, SITTER_HEAD) ?? [(x / w - 0.5) * 0.7, 0.9];
  },
};

/** Two paws, hooked over the edge of the box. */
export const pawsCoat: Coat = {
  hairLength: 9,
  hairWidth: 1.1,
  paint(ctx, w, h) {
    for (const side of [-1, 1]) {
      const x = w / 2 + side * w * 0.31;
      ctx.fillStyle = PALETTE.cream;
      blob(ctx, x, h * 0.42, w * 0.125, h * 0.34);
      for (const toe of [-1, 0, 1]) blob(ctx, x + toe * w * 0.07, h * 0.66, w * 0.05, h * 0.22);
      ctx.fillStyle = "#c98d55";
      for (const gap of [-1, 1]) {
        const gx = x + gap * w * 0.036;
        stripe(ctx, [[gx, h * 0.5], [gx, h * 0.6], [gx, h * 0.7], [gx, h * 0.84]], w * 0.016, "both");
      }
    }
  },
  lie: () => [0, 1],
};
