import { getBytes } from "@/lib/early";
import { BufferAttribute, BufferGeometry, type TypedArray } from "three";

type Maker = new (buffer: ArrayBuffer, offset: number, length: number) => TypedArray;

/** Reads a file made by one of the scripts in art/blender: a line of JSON, and then the arrays it lists. */
export async function unpack<Head extends { parts: Record<string, [offset: number, length: number]> }>(url: string) {
  const buffer = await getBytes(url);
  const length = new DataView(buffer).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length))) as Head;
  const attribute = (name: string, Type: Maker, size: number, normalized = false) => {
    const [offset, count] = head.parts[name];
    return new BufferAttribute(new Type(buffer, 4 + length + offset, count), size, normalized);
  };
  return { head, attribute };
}

/** One of the things in boxes.bin. */
export function thing(attribute: Awaited<ReturnType<typeof unpack>>["attribute"], name: string) {
  const geometry = new BufferGeometry();
  const stored = attribute(`${name}.position`, Int16Array, 4, true), points = new Float32Array(stored.count * 3);
  for (let i = 0; i < stored.count; i++) points.set([stored.getX(i) * 4, stored.getY(i) * 4, stored.getZ(i) * 4], i * 3);
  geometry.setAttribute("position", new BufferAttribute(points, 3));
  geometry.setAttribute("normal", attribute(`${name}.normal`, Int8Array, 4, true));
  geometry.setAttribute("uv", attribute(`${name}.uv`, Uint16Array, 2, true));
  geometry.setIndex(attribute(`${name}.index`, Uint16Array, 1));
  return geometry;
}
