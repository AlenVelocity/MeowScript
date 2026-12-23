import { voice } from "@/lib/voice";
import { Beside } from "./beside";
import { openGoods } from "./boxes";
import { Fall, type Act } from "./fall";
import { Lost } from "./lost";
import { Roof } from "./roof";
import type { SceneName } from "./scenes";
import { Trip } from "./trip";

/** What each kind of page has going on behind it, by what it says in `data-act`. */
const opens: Record<string, SceneName> = { trip: "dawn", beside: "dawn", roof: "night", lost: "space" };
const asked = () => document.querySelector<HTMLElement>("[data-act]")?.dataset.act ?? "trip";

export async function createWorld(canvas: HTMLCanvasElement, options: { still: boolean; small: boolean }): Promise<Fall> {
  const { goods, load } = openGoods();
  let here = false, coming: Promise<void> | null = null;
  const arrived = () => (coming ??= load().then(() => void (here = true)));
  const cast = (fall: Fall): Act | null => {
    const act = asked();
    if (act === "lost") return new Lost();
    if (act === "beside") {
      const made = new Beside(fall);
      made.onLand = () => voice.thump();
      return made;
    }
    // On that page there is something to read on every one of them.
    if (act === "roof" && !here) {
      // By then there may be another page in front of it. If it doesn't come at all, `rest` says so.
      void arrived().then(() => asked() === "roof" && fall.arrive(), () => {});
      return null;
    }
    const made = act === "roof" ? new Roof(fall, goods) : new Trip(fall, goods);
    made.onLand = () => voice.thump();
    return made;
  };
  if (asked() === "roof") await arrived();
  // The cat and its sky go first. There is nothing to be seen of the rest until further down.
  const fall = await Fall.create(canvas, opens[asked()] ?? "dawn", cast, options);
  fall.rest = arrived().then(() => fall.draw());
  fall.onSnore = () => voice.snore();
  return fall;
}
