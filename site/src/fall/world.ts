import { Drop, loadGoods, Pile } from "./boxes";
import { Fall } from "./fall";
import { voice } from "@/lib/voice";
import { Roof } from "./roof";

export async function createWorld(canvas: HTMLCanvasElement, options: { still: boolean; small: boolean }): Promise<Fall> {
  const goods = loadGoods();
  const fall = await Fall.create(canvas, options);
  if (!fall.cat) return fall;
  // Nobody needs these until they have fallen a good way.
  void goods.then((all) => {
    fall.add(new Drop(all));
    fall.add(new Pile(all));
  });
  const roof = new Roof();
  roof.onLand = () => voice.thump();
  fall.add(roof);
  fall.arrive();
  return fall;
}
