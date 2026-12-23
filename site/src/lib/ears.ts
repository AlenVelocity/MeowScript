// What the cat makes of what a program prints. `nap` and errors come from the interpreter and aren't guessed at. This is for
// the words, and a cat only knows a few.

export type Cue = "treat" | "play" | "sulk" | "wary" | "yawn";

/** The first of these that fits. */
const known: [Cue, RegExp][] = [
  ["sulk", /\b(betray\w*|treats?\b.*\b0|no (more )?(treats?|food|dinner|fish)|empty|bath|vet)\b/i],
  ["wary", /\b(dogs?|hoover|vacuum|thunder|cucumber|hedgehog|doorbell)\b/i],
  ["treat", /\b(treats?|fish|tuna|salmon|kibble|dinner|snacks?|milk|catnip)\b/i],
  ["play", /\b(play\w*|toys?|yarn|mouse|mice|feathers?|chas\w+|pounc\w+|laser|birds?|squeak\w*)\b/i],
  ["yawn", /\b(nap|naps|sleepy?|tired|bedtime|yawn\w*)\b/i],
];

/** `meow` announces itself and `purr` doesn't, so the cat only opens its mouth for one of them. */
export interface Heard {
  text: string;
  loud: boolean;
  cue: Cue | null;
}

export function hear(line: string): Heard {
  const text = line.replace(/^Meow! (?=.)/, "");
  return { text, loud: line.startsWith("Meow!"), cue: known.find(([, words]) => words.test(text))?.[0] ?? null };
}
