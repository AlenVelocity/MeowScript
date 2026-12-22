import { blob, mottle, PALETTE, stripe } from "@/cat/paint";
import type { Coat } from "@/cat/pelt";
import { headLie, paintHead } from "@/cat/small-head";

export const LOAF = { width: 520, height: 400 };
export const LOAF_HEAD = { x: 236, y: 148, r: 98 };

/** Paws tucked in, tail around the front. It is not planning to move. */
export const loafCoat: Coat = {
  hairLength: 20,
  hairWidth: 1.3,
  paint(ctx, w) {
    const s = w / LOAF.width;
    ctx.save();
    ctx.scale(s, s);
    ctx.fillStyle = PALETTE.ginger;
    ctx.beginPath();
    ctx.moveTo(30, 296);
    ctx.bezierCurveTo(30, 170, 120, 110, 270, 110);
    ctx.bezierCurveTo(420, 110, 492, 190, 492, 292);
    ctx.bezierCurveTo(492, 366, 420, 376, 262, 376);
    ctx.bezierCurveTo(104, 376, 30, 366, 30, 296);
    ctx.fill();
    ctx.save();
    ctx.globalCompositeOperation = "source-atop";
    mottle(ctx, LOAF.width, LOAF.height, 8);
    ctx.fillStyle = PALETTE.rust;
    for (const side of [-1, 1]) {
      const edge = 261 + side * 236;
      for (let i = 0; i < 4; i++) {
        const y = 170 + i * 48;
        stripe(ctx, [[edge, y], [edge - side * 34, y + 8], [edge - side * 64, y + 22], [edge - side * 92, y + 40]], 25, "tip");
      }
    }
    for (const x of [330, 380]) stripe(ctx, [[x, 104], [x + 6, 130], [x + 4, 160], [x - 6, 190]], 26, "tip");
    ctx.restore();
    ctx.fillStyle = PALETTE.cream;
    blob(ctx, 236, 262, 58, 72);
    ctx.fillStyle = PALETTE.gingerDeep;
    blob(ctx, 160, 330, 58, 34);
    blob(ctx, 310, 330, 58, 34);
    ctx.fillStyle = "rgba(120, 44, 8, 0.45)";
    blob(ctx, LOAF_HEAD.x, LOAF_HEAD.y + 20, LOAF_HEAD.r * 1.08, LOAF_HEAD.r * 0.94);

    // The tail.
    ctx.lineCap = "round";
    ctx.lineWidth = 46;
    ctx.strokeStyle = PALETTE.ginger;
    ctx.beginPath();
    ctx.moveTo(474, 320);
    ctx.bezierCurveTo(440, 384, 330, 372, 236, 368);
    ctx.stroke();
    ctx.fillStyle = PALETTE.rust;
    for (const [x, y] of [[440, 352], [385, 364], [330, 367]]) blob(ctx, x, y, 11, 27, 0.1);
    ctx.fillStyle = PALETTE.soot;
    blob(ctx, 238, 368, 36, 24);
    paintHead(ctx, LOAF_HEAD);
    ctx.restore();
  },
  lie(px, py, w) {
    const s = w / LOAF.width;
    const x = px / s;
    const y = py / s;
    const head = headLie(x, y, LOAF_HEAD);
    if (head) return head;
    if (y > 338) return [-1, 0.12];
    const dx = (x - 261) / 240;
    const len = Math.hypot(dx, 0.8);
    return [dx / len, 0.8 / len];
  },
};
