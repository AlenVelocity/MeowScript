import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter } from "three";

/** Three inks. Each has one of the colours of the picture to itself, and what is printed on says what they really look like. */
const inks = { dark: "#f00", red: "#0f0", cream: "#00f" };
/** Dots to a CSS pixel. The boxes come close enough to be read. */
const FINE = 3;

/**
 * Prints what an element says on something else: the same words, in the same type, in the same places. Anything in it with `data-block`
 * is a block of red with its words in cream. `userData.draw` does it again, for when the page has moved it.
 */
export function print(el: HTMLElement, w: number, h: number) {
  const canvas = document.createElement("canvas"), texture = new CanvasTexture(canvas);
  canvas.width = w * FINE;
  canvas.height = h * FINE;
  texture.anisotropy = 8;
  texture.premultiplyAlpha = true;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  const draw = () => {
    const pen = canvas.getContext("2d");
    if (!pen) return;
    const before = el.style.transform;
    el.style.transform = "none";
    const from = el.getBoundingClientRect(), walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), range = document.createRange();
    pen.setTransform(FINE, 0, 0, FINE, 0, 0);
    pen.clearRect(0, 0, w, h);
    pen.textBaseline = "alphabetic";
    for (const block of el.querySelectorAll<HTMLElement>("[data-block]")) {
      const r = block.getBoundingClientRect();
      pen.fillStyle = inks.red;
      pen.beginPath();
      pen.roundRect(r.left - from.left, r.top - from.top, r.width, r.height, parseFloat(getComputedStyle(block).borderTopLeftRadius));
      pen.fill();
    }
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const parent = node.parentElement!, style = getComputedStyle(parent);
      if (!node.textContent?.trim()) continue;
      pen.fillStyle = pen.strokeStyle = parent.closest("[data-block]") ? inks.cream : inks.dark;
      range.selectNodeContents(node);
      const r = range.getBoundingClientRect();
      pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = pen.measureText("x");
      pen.fillText(node.textContent.trim(), r.left - from.left, r.top - from.top + (r.height - up - down) / 2 + up);
      const line = parseFloat(style.borderTopWidth);
      if (!line) continue;
      const box = parent.getBoundingClientRect();
      pen.lineWidth = line;
      pen.beginPath();
      pen.roundRect(box.left - from.left + line / 2, box.top - from.top + line / 2, box.width - line, box.height - line, parseFloat(style.borderTopLeftRadius));
      pen.stroke();
    }
    el.style.transform = before;
    texture.needsUpdate = true;
  };
  draw();
  texture.userData.draw = draw;
  void document.fonts?.ready.then(draw);
  return texture;
}
