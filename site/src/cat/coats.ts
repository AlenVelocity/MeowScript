// The coats: one per patch of cat.

import { boxIn } from "./box";
import type { Coat } from "./pelt";
import { blob, glow, lettering, mottle, PALETTE, place, stripe } from "./paint";

function gingerFill(ctx: CanvasRenderingContext2D, height: number): CanvasGradient {
  const g = ctx.createLinearGradient(0, 0, 0, height);
  g.addColorStop(0, "#f79a3a");
  g.addColorStop(0.4, PALETTE.ginger);
  g.addColorStop(1, "#ea7c1b");
  return g;
}

const unit = (x: number, y: number): [number, number] => {
  const len = Math.hypot(x, y) || 1;
  return [x / len, y / len];
};

/** How far below the crown the top of the head is at x. */
export function browLine(x: number, width: number, crown: number): number {
  const half = Math.min(width, 1700) / 2;
  const t = Math.min(1, Math.abs(x - width / 2) / half);
  // A narrow head has to stay flat on top, or its name would hang over the edge.
  return width < 760 ? crown + Math.pow(t, 3.6) * width * 0.11 : crown + Math.pow(t, 2.6) * Math.min(170, width * 0.24);
}

export const faceCoat: Coat = {
  hairLength: 30,
  paint(ctx, w, h, host) {
    const nose = place(host, "nose");
    const mouth = place(host, "mouth");
    const left = place(host, "eye-left");
    const right = place(host, "eye-right");
    const crown = place(host, "crown");
    if (!nose || !mouth || !left || !right || !crown) return;
    const cx = w / 2;

    ctx.beginPath();
    ctx.moveTo(-40, h + 40);
    ctx.lineTo(-40, browLine(-40, w, crown.top));
    for (let x = -40; x <= w + 40; x += 12) ctx.lineTo(x, browLine(x, w, crown.top));
    ctx.lineTo(w + 40, h + 40);
    ctx.closePath();
    ctx.fillStyle = gingerFill(ctx, h);
    ctx.fill();
    ctx.save();
    ctx.globalCompositeOperation = "source-atop";
    mottle(ctx, w, h, 3);

    const s = Math.min(1.25, Math.max(0.5, w / 1150));

    // Forehead: short streaks that run back between the ears.
    ctx.fillStyle = PALETTE.rust;
    for (const k of [-2, -1, 0, 1, 2]) {
      const x = cx + k * 58 * s;
      stripe(
        ctx,
        [
          [x + k * 16 * s, crown.top - 20],
          [x + k * 10 * s, crown.top],
          [x + k * 3 * s, crown.top + 14 * s],
          [x, crown.top + 34 * s],
        ],
        20 * s,
        "tip",
      );
    }

    // Cheeks: bands that come in from behind the head.
    const reach = Math.max(70, left.left + left.width * 0.1);
    for (const side of [-1, 1]) {
      const edge = side < 0 ? -30 : w + 30;
      const at = (d: number) => edge - side * d;
      const rows = [
        { y: left.top + left.height * 0.1, len: reach * 0.92, thick: 30, drop: 34 },
        { y: left.bottom - left.height * 0.06, len: reach * 1.12, thick: 40, drop: 30 },
        { y: mouth.top + mouth.height * 0.2, len: Math.max(60, mouth.left * 0.92), thick: 44, drop: 14 },
        { y: mouth.top + mouth.height * 0.55, len: Math.max(50, mouth.left * 0.72), thick: 42, drop: -10 },
        { y: mouth.top + mouth.height * 0.92, len: Math.max(90, mouth.left * 0.95), thick: 40, drop: -26 },
      ];
      for (const row of rows) {
        stripe(
          ctx,
          [
            [edge, row.y - row.drop * s * 1.4],
            [at(row.len * 0.4), row.y - row.drop * s * 0.6],
            [at(row.len * 0.75), row.y + row.drop * s * 0.3],
            [at(row.len), row.y + row.drop * s],
          ],
          row.thick * s,
          "tip",
        );
      }
    }

    // Pale fur around the eyes and down the bridge of the nose.
    ctx.fillStyle = PALETTE.cream;
    for (const eye of [left, right]) {
      const side = eye === left ? -1 : 1;
      ctx.globalAlpha = 0.95;
      blob(ctx, eye.cx - side * eye.width * 0.04, eye.top + eye.height * 0.12, eye.width * 0.46, eye.height * 0.22, side * -0.2);
      blob(ctx, eye.cx + side * eye.width * 0.02, eye.bottom - eye.height * 0.06, eye.width * 0.44, eye.height * 0.24, side * -0.34);
      ctx.globalAlpha = 1;
    }
    glow(ctx, cx, nose.top - 40 * s, 150 * s, PALETTE.gingerLight, 0.8);

    // The muzzle: two round pads and a chin.
    const pad = mouth.width * 0.31;
    ctx.fillStyle = PALETTE.cream;
    blob(ctx, cx - pad * 0.86, mouth.top + mouth.height * 0.12, pad * 1.06, nose.height * 0.92);
    blob(ctx, cx + pad * 0.86, mouth.top + mouth.height * 0.12, pad * 1.06, nose.height * 0.92);
    blob(ctx, cx, mouth.top + mouth.height * 0.62, mouth.width * 0.545, mouth.height * 0.62);
    ctx.globalAlpha = 0.6;
    ctx.fillStyle = PALETTE.creamShade;
    blob(ctx, cx, mouth.bottom + 16, mouth.width * 0.34, 30);
    ctx.globalAlpha = 1;

    // Rims, and the dark line running back from each eye.
    ctx.fillStyle = PALETTE.soot;
    for (const eye of [left, right]) {
      const side = eye === left ? -1 : 1;
      const outer = eye === left ? eye.left : eye.right;
      stripe(
        ctx,
        [
          [outer - side * 14 * s, eye.top + eye.height * 0.46],
          [outer + side * 24 * s, eye.top + eye.height * 0.5],
          [outer + side * 60 * s, eye.top + eye.height * 0.66],
          [outer + side * 96 * s, eye.top + eye.height * 0.98],
        ],
        22 * s,
        "tip",
      );
    }

    // The chest starts under the chin.
    const chin = mouth.bottom + 54 * s;
    const shade = ctx.createLinearGradient(0, chin - 10, 0, chin + 130 * s);
    shade.addColorStop(0, "rgba(120, 44, 8, 0)");
    shade.addColorStop(0.3, "rgba(120, 44, 8, 0.55)");
    shade.addColorStop(1, "rgba(120, 44, 8, 0)");
    ctx.fillStyle = shade;
    ctx.fillRect(0, chin - 10, w, 150 * s);

    lettering(ctx, host);
    ctx.restore();
  },
  lie(x, y, w, h) {
    // Fur grows outward from the nose, and downward once it reaches the chest.
    const cx = w / 2;
    const cy = h * 0.4;
    const dx = x - cx;
    const dy = y - cy;
    const down = Math.min(1, Math.max(0, (y - h * 0.62) / (h * 0.22)));
    const [ux, uy] = unit(dx, dy * 1.15 - 30);
    return unit(ux * (1 - down) + (dx / w) * 0.5 * down, uy * (1 - down) + down);
  },
};

function ear(flip: 1 | -1): Coat {
  return {
    hairLength: 24,
    paint(ctx, w, full) {
      // The ear itself is this tall. The rest is a stalk that hides behind the head.
      const h = w * 0.94;
      ctx.save();
      if (flip < 0) {
        ctx.translate(w, 0);
        ctx.scale(-1, 1);
      }
      // Headroom for the hairs at the tip.
      ctx.translate(0, h * 0.1);
      ctx.scale(1, 0.9);
      const outer = new Path2D();
      outer.moveTo(w * 0.1, full * 1.2);
      outer.lineTo(w * 0.09, h * 0.98);
      outer.bezierCurveTo(w * 0.08, h * 0.62, w * 0.14, h * 0.26, w * 0.28, h * 0.07);
      outer.bezierCurveTo(w * 0.31, h * 0.03, w * 0.37, h * 0.04, w * 0.42, h * 0.1);
      outer.bezierCurveTo(w * 0.62, h * 0.32, w * 0.86, h * 0.62, w * 0.93, h * 1.02);
      outer.lineTo(w * 0.93, full * 1.2);
      outer.closePath();
      ctx.fillStyle = PALETTE.gingerDeep;
      ctx.fill(outer);
      ctx.save();
      ctx.clip(outer);
      glow(ctx, w * 0.2, h * 0.5, w * 0.5, PALETTE.gingerLight, 0.7);
      ctx.fillStyle = PALETTE.soot;
      blob(ctx, w * 0.31, h * 0.03, w * 0.13, h * 0.13, 0.3);
      // The inside.
      ctx.beginPath();
      ctx.moveTo(w * 0.2, h * 1.02);
      ctx.bezierCurveTo(w * 0.17, h * 0.66, w * 0.24, h * 0.36, w * 0.35, h * 0.22);
      ctx.bezierCurveTo(w * 0.52, h * 0.4, w * 0.7, h * 0.7, w * 0.78, h * 1.02);
      ctx.closePath();
      ctx.fillStyle = "#e8798c";
      ctx.fill();
      ctx.fillStyle = "#b94a5e";
      blob(ctx, w * 0.44, h * 0.92, w * 0.18, h * 0.3, -0.25);
      ctx.fillStyle = PALETTE.cream;
      stripe(ctx, [[w * 0.18, h], [w * 0.2, h * 0.8], [w * 0.27, h * 0.6], [w * 0.38, h * 0.46]], w * 0.12, "tip");
      stripe(ctx, [[w * 0.3, h * 1.02], [w * 0.34, h * 0.85], [w * 0.42, h * 0.72], [w * 0.52, h * 0.64]], w * 0.1, "tip");
      ctx.restore();
      ctx.restore();
    },
    lie(x, y, w) {
      const t = flip > 0 ? x / w : 1 - x / w;
      return unit((t - 0.35) * 1.4 * flip, -1);
    },
  };
}

export const leftEarCoat = ear(1);
export const rightEarCoat = ear(-1);

const BODY = "#ea7c1b";

function body(ctx: CanvasRenderingContext2D, w: number, h: number, seed: number): void {
  ctx.fillStyle = BODY;
  ctx.fillRect(-60, -60, w + 120, h + 120);
  mottle(ctx, w, h, seed);
}

const down = (x: number, w: number): [number, number] => unit(((x - w / 2) / w) * 0.5, 1);

/** The flank. Every list item marked data-stripe lies on a stripe of its own. */
export const flankCoat: Coat = {
  paint(ctx, w, h, host) {
    body(ctx, w, h, 11);
    const wide = w > 860;
    ctx.fillStyle = PALETTE.soot;
    host.querySelectorAll<HTMLElement>("[data-stripe]").forEach((el, i) => {
      const box = boxIn(host, el);
      const y = box.cy;
      const thick = box.height * (wide ? 1.02 : 0.98);
      const fromLeft = i % 2 === 0;
      const edge = fromLeft ? -40 : w + 40;
      const dir = fromLeft ? 1 : -1;
      const length = wide ? box.width + (fromLeft ? box.left : w - box.right) + 60 : w + 90;
      slab(ctx, edge, y, dir, length, thick, i);
    });
    lettering(ctx, host);
  },
  lie: (x, _y, w) => down(x, w),
};

/** A wide stripe that keeps its thickness most of the way, then runs out to a point. */
function slab(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  dir: 1 | -1,
  length: number,
  thick: number,
  seed: number,
): void {
  const top: [number, number][] = [];
  const bottom: [number, number][] = [];
  const steps = 40;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const taper = t < 0.78 ? 1 : Math.cos(((t - 0.78) / 0.22) * (Math.PI / 2));
    const half = (thick / 2) * taper;
    const wave = Math.sin(t * 5 + seed * 1.7) * thick * 0.05;
    const sink = t * t * thick * 0.12;
    top.push([x + dir * length * t, y - half + wave + sink]);
    bottom.push([x + dir * length * t, y + half + wave * 0.6 + sink]);
  }
  ctx.beginPath();
  top.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
  bottom.reverse().forEach(([px, py]) => ctx.lineTo(px, py));
  ctx.closePath();
  ctx.fill();
}

export const bellyCoat: Coat = {
  hairLength: 46,
  curl: 1.15,
  paint(ctx, w, h, host) {
    body(ctx, w, h, 17);
    ctx.fillStyle = PALETTE.rust;
    for (const side of [-1, 1]) {
      const edge = side < 0 ? -30 : w + 30;
      const at = (d: number) => edge - side * d;
      for (let i = 0; i < 4; i++) {
        const y = h * (0.16 + i * 0.23);
        const len = w * 0.2;
        stripe(ctx, [[edge, y - 26], [at(len * 0.4), y - 14], [at(len * 0.75), y + 8], [at(len), y + 30]], Math.min(48, w * 0.05), "tip");
      }
    }
    ctx.fillStyle = PALETTE.creamShade;
    blob(ctx, w / 2, h / 2, w * 0.43, h * 0.43);
    ctx.fillStyle = "#f6dcb6";
    blob(ctx, w / 2, h / 2, w * 0.405, h * 0.4);
    glow(ctx, w / 2, h * 0.45, Math.min(w, h) * 0.55, "#ffe9c9", 0.75);
    lettering(ctx, host);
  },
  lie(x, y, w, h) {
    // A parting down the middle, with the fur swirling out from it.
    const edge = Math.min(1, Math.min(y, h - y) / 90);
    const side = (x - w / 2) / (w * 0.32);
    const swirl = Math.sin(y / 120) * 0.5;
    const [dx, dy] = unit(Math.max(-1.6, Math.min(1.6, side * 1.8)) + swirl, 0.9);
    const [bx, by] = down(x, w);
    const [ux, uy] = unit(bx * (1 - edge) + dx * edge, by * (1 - edge) + dy * edge);
    // As short as its neighbours where it meets them.
    const length = 0.62 + 0.38 * edge;
    return [ux * length, uy * length];
  },
};

/** A leg of any length, paw at the bottom, for grabbing. */
export const armCoat: Coat = {
  hairLength: 18,
  paint(ctx, w, h) {
    const inset = w * 0.19;
    // Everything is measured up from the claws, in leg widths.
    const up = (n: number) => h - w * n;
    // The shoulder end has the colour of the body it disappears into.
    const skin = ctx.createLinearGradient(0, 0, 0, w * 1.6);
    skin.addColorStop(0, BODY);
    skin.addColorStop(1, PALETTE.ginger);
    ctx.fillStyle = skin;
    ctx.beginPath();
    ctx.roundRect(inset, 6, w - inset * 2, up(0.42) - 6, w * 0.3);
    ctx.fill();
    ctx.save();
    ctx.globalCompositeOperation = "source-atop";
    ctx.fillStyle = PALETTE.rust;
    for (let y = up(1.25); y > w * 1.5; y -= w * 0.52) {
      stripe(ctx, [[-6, y], [w * 0.3, y + 16], [w * 0.7, y + 16], [w + 6, y]], w * 0.17, "both");
    }
    ctx.restore();
    ctx.fillStyle = "#f8dfba";
    blob(ctx, w / 2, up(0.57), w * 0.41, w * 0.39);
    for (const [x, y] of [[0.19, 0.39], [0.4, 0.285], [0.61, 0.285], [0.82, 0.39]]) blob(ctx, w * x, up(y), w * 0.135, w * 0.19);
    ctx.fillStyle = "#c98d55";
    for (const x of [0.295, 0.505, 0.715]) {
      stripe(ctx, [[w * x, up(0.13)], [w * x, up(0.24)], [w * x, up(0.36)], [w * x, up(0.48)]], w * 0.045, "both");
    }
  },
  lie: (x, y, w, h) => unit((x / w - 0.5) * (y > h - w * 0.75 ? 1.6 : 0.5), 1),
};

/** The same leg from the other side: a sole coming at the screen, toes up. */
export const slapCoat: Coat = {
  hairLength: 20,
  paint(ctx, w, h) {
    ctx.fillStyle = PALETTE.ginger;
    ctx.fillRect(w * 0.23, w * 0.6, w * 0.54, h);
    ctx.save();
    ctx.globalCompositeOperation = "source-atop";
    ctx.fillStyle = PALETTE.rust;
    for (let y = w * 1.12; y < h + 40; y += w * 0.3) {
      stripe(ctx, [[0, y], [w * 0.3, y - 14], [w * 0.7, y - 14], [w, y]], w * 0.1, "both");
    }
    ctx.restore();
    ctx.fillStyle = "#fff1da";
    blob(ctx, w * 0.5, w * 0.58, w * 0.4, w * 0.34);
    for (const [x, y] of [[0.155, 0.36], [0.378, 0.19], [0.622, 0.19], [0.845, 0.36]]) blob(ctx, w * x, w * y, w * 0.13, w * 0.155);
  },
  lie: (x, y, w) => unit((x / w - 0.5) * (y < w * 0.85 ? 1.5 : 0.8), -1),
};

/** A paw held up, sole towards you, with the pads laid out by the page. */
export const pawCoat: Coat = {
  paint(ctx, w, h, host) {
    body(ctx, w, h, 23);
    const pad = place(host, "pad");
    const toes = [...host.querySelectorAll<HTMLElement>('[data-coat="toe"]')].map((el) => boxIn(host, el));
    if (!pad) return;
    const shape = (grow: number, lift: number) => {
      toes.forEach((t) => {
        const style = t.height * 0.5;
        blob(ctx, t.cx, t.cy + lift, t.width * 0.56 + grow, style * 1.2 + grow);
      });
      ctx.beginPath();
      ctx.roundRect(pad.left - 34 - grow, pad.top - 30 - grow + lift, pad.width + 68 + grow * 2, pad.height + 100 + grow * 2, 130);
      ctx.fill();
      const top = Math.min(...toes.map((t) => t.cy));
      const left = Math.min(...toes.map((t) => t.cx));
      const right = Math.max(...toes.map((t) => t.cx));
      ctx.beginPath();
      ctx.roundRect(left - grow, top + lift, right - left + grow * 2, pad.cy - top, 60);
      ctx.fill();
    };
    ctx.fillStyle = "rgba(96, 34, 6, 0.55)";
    shape(22, 20);
    ctx.fillStyle = "#f8dfba";
    shape(6, 0);
    lettering(ctx, host);
  },
  lie(x, y, w) {
    return down(x, w);
  },
};

export const rumpCoat: Coat = {
  paint(ctx, w, h, host) {
    // The body ends in two haunches.
    ctx.beginPath();
    ctx.moveTo(-60, -60);
    ctx.lineTo(w + 60, -60);
    ctx.lineTo(w + 60, h * 0.62);
    ctx.bezierCurveTo(w * 0.98, h * 0.9, w * 0.74, h * 0.93, w * 0.5, h * 0.86);
    ctx.bezierCurveTo(w * 0.26, h * 0.93, w * 0.02, h * 0.9, -60, h * 0.62);
    ctx.closePath();
    ctx.fillStyle = BODY;
    ctx.fill();
    ctx.save();
    ctx.globalCompositeOperation = "source-atop";
    mottle(ctx, w, h, 31);
    ctx.fillStyle = PALETTE.rust;
    for (const side of [-1, 1]) {
      const edge = side < 0 ? -30 : w + 30;
      const at = (d: number) => edge - side * d;
      for (let i = 0; i < 3; i++) {
        const y = h * (0.14 + i * 0.2);
        const len = Math.max(90, (w - 900) * 0.4) * (1 - i * 0.14);
        stripe(ctx, [[edge, y - 30], [at(len * 0.4), y - 16], [at(len * 0.75), y + 12], [at(len), y + 44]], Math.min(54, w * 0.07), "tip");
      }
    }
    lettering(ctx, host);
    ctx.restore();
  },
  lie: (x, _y, w) => down(x, w),
};

export const tailCoat: Coat = {
  hairLength: 26,
  paint(ctx, w, h, host) {
    const thick = h * 0.36;
    const curve = new Path2D();
    curve.moveTo(-60, h * 0.5);
    curve.bezierCurveTo(w * 0.3, h * 0.9, w * 0.52, h * 0.72, w * 0.7, h * 0.56);
    curve.bezierCurveTo(w * 0.8, h * 0.47, w * 0.87, h * 0.4, w * 0.92, h * 0.3);
    ctx.lineCap = "round";
    ctx.lineWidth = thick;
    ctx.strokeStyle = PALETTE.ginger;
    ctx.stroke(curve);
    ctx.save();
    ctx.globalCompositeOperation = "source-atop";
    ctx.fillStyle = PALETTE.rust;
    const from = w * 0.1;
    for (let i = 0; i < 3; i++) ctx.fillRect(from + i * w * 0.115 - w * 0.02, 0, w * 0.042, h);
    ctx.fillStyle = PALETTE.soot;
    ctx.beginPath();
    ctx.moveTo(w * 0.44, 0);
    ctx.lineTo(w, 0);
    ctx.lineTo(w, h);
    ctx.lineTo(w * 0.47, h);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    lettering(ctx, host);
  },
  lie(x, _y, w) {
    const t = x / w;
    return t < 0.4 ? unit(1, 0.35) : unit(1, -0.3 - (t - 0.4) * 1.2);
  },
};
