// Files that the sky needs before there is anything to look at. They are asked for while the code that draws with them is
// still on its way, and picked up here once it has come.

import { dressed } from "./season";

type Asked = Promise<ArrayBuffer> | HTMLImageElement;
const asked = new Map<string, Asked>();

/** Where a file in public/ is. With the build in it, so that a browser can keep it until there is another. */
export const at = (path: string) => (process.env.NEXT_PUBLIC_BUILD ? `${path}?v=${process.env.NEXT_PUBLIC_BUILD}` : path);

const bytes = async (path: string) => {
  const response = await fetch(at(path));
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.arrayBuffer();
};
const picture = (path: string) => {
  const image = new Image();
  image.decoding = "async";
  image.src = at(path);
  return image;
};

export const catFile = (small: boolean) => `/fall/cat${small ? "-small" : ""}.bin`;
export const plateFile = (name: string, small: boolean) => `/fall/${name}${small && !name.includes("veil") ? "-small" : ""}.webp`;
export const HAT = "/fall/hat.bin";
export const LETTERS = "/fall/letters.json";
export const PUFFS = "/fall/puffs.webp";

/** Asks for whatever this kind of page opens with. */
export function askEarly(act: string, small: boolean) {
  const sky = { roof: ["night"], lost: ["space"] }[act] ?? ["dawn", "dawn-veil"];
  const files = [catFile(small), ...(dressed() ? [HAT] : []), LETTERS, PUFFS, ...sky.filter((name) => name !== "space").map((name) => plateFile(name, small))];
  for (const path of files) {
    if (asked.has(path)) continue;
    const file = path.endsWith(".webp") ? picture(path) : bytes(path);
    // Whoever picks it up hears about it if it didn't work.
    if (file instanceof Promise) file.catch(() => {});
    asked.set(path, file);
  }
}

function pick<T extends Asked>(path: string, otherwise: (path: string) => T) {
  const file = asked.get(path) as T | undefined;
  asked.delete(path);
  return file ?? otherwise(path);
}
export const getBytes = (path: string) => pick(path, bytes);
export const getPicture = (path: string) => pick(path, picture);
