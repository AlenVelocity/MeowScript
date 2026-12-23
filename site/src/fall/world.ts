import { voice } from "@/lib/voice";
import { Beside } from "./beside";
import { loadGoods, type Goods } from "./boxes";
import { Fall, type Act } from "./fall";
import { Lost } from "./lost";
import { Roof } from "./roof";
import type { SceneName } from "./scenes";
import { Trip } from "./trip";

/** What each kind of page has going on behind it, by what it says in `data-act`. */
const opens: Record<string, SceneName> = { trip: "dawn", beside: "dawn", roof: "night", lost: "space" };
const asked = () => document.querySelector<HTMLElement>("[data-act]")?.dataset.act ?? "trip";

export async function createWorld(canvas: HTMLCanvasElement, options: { still: boolean; small: boolean }): Promise<Fall> {
  let goods: Goods | null = null;
  const loading = loadGoods().then((all) => (goods = all));
  const cast = (fall: Fall): Act | null => {
    const act = asked();
    if (act === "beside") return new Beside();
    if (act === "lost") return new Lost();
    if (!goods) {
      void loading.then(() => fall.arrive());
      return null;
    }
    const made = act === "roof" ? new Roof(fall, goods) : new Trip(fall, goods);
    made.onLand = () => voice.thump();
    return made;
  };
  // Nothing on these can be drawn without the boxes.
  if (["trip", "roof"].includes(asked())) await loading;
  return Fall.create(canvas, opens[asked()] ?? "dawn", cast, options);
}
