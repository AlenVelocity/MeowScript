import type { Coat } from "@/cat/pelt";
import { blob, mottle, PALETTE, stripe } from "@/cat/paint";
import { headLie, paintHead } from "@/cat/small-head";
import { along, BACK, FORELEG, HEAD, HIND_LEG, TAIL, VIEW } from "./skeleton";

export const patientCoat: Coat = {
  hairLength: 17,
  hairWidth: 1.2,
  paint(ctx, w) {
    const s = w / VIEW.width;
    ctx.save();
    ctx.scale(s, s);

    // Behind: the tail.
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.strokeStyle = PALETTE.gingerDeep;
    ctx.lineWidth = 50;
    ctx.beginPath();
    ctx.moveTo(...TAIL[0][0]);
    for (const [, b, c, d] of TAIL) ctx.bezierCurveTo(...b, ...c, ...d);
    ctx.stroke();
    ctx.fillStyle = PALETTE.rust;
    for (const t of [0.75, 0.98]) blob(ctx, ...along(TAIL[0], t), 13, 34, 0.1);
    for (const t of [0.24, 0.48]) blob(ctx, ...along(TAIL[1], t), 13, 34, -0.4 - t);
    ctx.fillStyle = PALETTE.soot;
    blob(ctx, 1124, 160, 27, 34, -0.2);

    // The body, from the chest to the haunch.
    ctx.fillStyle = PALETTE.ginger;
    ctx.beginPath();
    ctx.moveTo(262, 212);
    ctx.bezierCurveTo(280, 120, 420, 62, 580, 62);
    ctx.bezierCurveTo(780, 62, 930, 110, 938, 236);
    ctx.bezierCurveTo(942, 300, 924, 350, 880, 352);
    ctx.lineTo(340, 352);
    ctx.bezierCurveTo(280, 340, 252, 270, 262, 212);
    ctx.fill();
    ctx.save();
    ctx.globalCompositeOperation = "source-atop";
    mottle(ctx, VIEW.width, VIEW.height, 5);
    ctx.fillStyle = PALETTE.creamShade;
    blob(ctx, 560, 366, 190, 40);
    ctx.fillStyle = PALETTE.rust;
    for (let i = 0; i < 6; i++) {
      const [x, y] = along(BACK, 0.2 + i * 0.13);
      stripe(ctx, [[x - 6, y - 70], [x + 8, y - 20], [x - 4, y + 40], [x - 22, y + 90 - i * 4]], 30, "tip");
    }
    ctx.restore();

    // The haunch, and the legs folded under it.
    ctx.fillStyle = "rgba(120, 44, 8, 0.4)";
    blob(ctx, 806, 262, 122, 96);
    ctx.fillStyle = PALETTE.ginger;
    blob(ctx, 814, 262, 118, 94);
    ctx.fillStyle = PALETTE.rust;
    stripe(ctx, [[930, 214], [880, 212], [830, 220], [780, 246]], 24, "tip");
    stripe(ctx, [[934, 262], [890, 262], [840, 270], [800, 288]], 22, "tip");
    ctx.lineWidth = 42;
    ctx.strokeStyle = PALETTE.gingerDeep;
    ctx.beginPath();
    ctx.moveTo(HIND_LEG[2][0], 334);
    ctx.lineTo(HIND_LEG[3][0] + 10, 336);
    ctx.stroke();
    ctx.fillStyle = PALETTE.cream;
    blob(ctx, HIND_LEG[3][0] + 8, 336, 40, 21);
    ctx.lineWidth = 46;
    ctx.strokeStyle = PALETTE.ginger;
    ctx.beginPath();
    ctx.moveTo(FORELEG[2][0] + 40, FORELEG[2][1] - 8);
    ctx.lineTo(FORELEG[3][0] + 20, FORELEG[3][1]);
    ctx.stroke();
    ctx.fillStyle = PALETTE.cream;
    blob(ctx, FORELEG[3][0] + 10, FORELEG[3][1], 42, 23);

    // The head, looking at you.
    ctx.fillStyle = "rgba(120, 44, 8, 0.45)";
    blob(ctx, HEAD.x + 12, HEAD.y + 14, HEAD.r * 1.08, HEAD.r * 0.94);
    paintHead(ctx, HEAD);
    ctx.restore();
  },
  lie(px, py, w) {
    const s = w / VIEW.width;
    const x = px / s;
    const y = py / s;
    const head = headLie(x, y, HEAD);
    if (head) return head;
    // Head to tail, drooping towards the floor.
    const droop = 0.25 + (y / VIEW.height) * 0.6;
    const len = Math.hypot(1, droop);
    return [1 / len, droop / len];
  },
};
