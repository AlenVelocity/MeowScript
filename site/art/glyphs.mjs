// Turns a font into the outlines the giant letters are cut from.
// node glyphs.mjs font.ttf out.json   (needs opentype.js: OPENTYPE=/path/to/node_modules/opentype.js)
import fs from "node:fs";
const entry = ["opentype.mjs", "opentype.module.js"].map((n) => `${process.env.OPENTYPE}/dist/${n}`).find((n) => fs.existsSync(n));
const mod = await import(entry);
const opentype = mod.default ?? mod;
const [, , file, out] = process.argv;
const bytes = fs.readFileSync(file);
const font = opentype.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
const chars = [...Array(95)].map((_, i) => String.fromCharCode(32 + i)).concat([..."…–—‘’“”°·×÷€£¥©éèêëàâäáãåçñöôòóõøüûùúíìîïßæœÉÈÊÀÄÅÇÑÖØÜ"]);
const glyphs = {};
for (const char of chars) {
  const glyph = font.charToGlyph(char);
  if (!glyph || glyph.index === 0) continue;
  const path = glyph.getPath(0, 0, font.unitsPerEm).commands.map((c) => {
    const n = (v) => Math.round(v), y = (v) => Math.round(-v);
    if (c.type === "Z") return "Z";
    if (c.type === "Q") return `Q${n(c.x1)} ${y(c.y1)} ${n(c.x)} ${y(c.y)}`;
    if (c.type === "C") return `C${n(c.x1)} ${y(c.y1)} ${n(c.x2)} ${y(c.y2)} ${n(c.x)} ${y(c.y)}`;
    return `${c.type}${n(c.x)} ${y(c.y)}`;
  }).join("");
  glyphs[char] = [Math.round(glyph.advanceWidth), path];
}
const cap = font.tables.os2?.sCapHeight || font.charToGlyph("H").getMetrics().yMax;
fs.writeFileSync(out, JSON.stringify({ em: font.unitsPerEm, cap, glyphs }));
console.log(out, font.unitsPerEm, cap, Object.keys(glyphs).length, fs.statSync(out).size);
