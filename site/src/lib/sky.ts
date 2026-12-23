// The page talks to the sky through here, so nothing has to load three.js to say something to it.

import type { Fall, News } from "@/fall/fall";

let sky: Fall | null = null;

export function connectSky(fall: Fall): () => void {
  sky = fall;
  return () => {
    if (sky === fall) sky = null;
  };
}

export const tellSky = (news: News) => sky?.tell(news);
