"use client";

import { flankCoat } from "@/cat/coats";
import { Fur } from "@/cat/Fur";
import { FurText } from "@/cat/FurText";
import { feed } from "@/lib/feed";

const rows: { cat: string; human: string; example: string }[] = [
  { cat: "scratch", human: "declare a variable", example: "scratch lives = 9;" },
  { cat: "amew", human: "change it", example: "amew lives = lives - 1;" },
  { cat: "pawction", human: "function", example: 'pawction greet(name) { meow("Hi", name); }' },
  { cat: "tail", human: "return", example: "tail lives * 2;" },
  { cat: "purrhaps / meowtually", human: "if / else", example: 'purrhaps hungry { meow("feed me") } meowtually { nap(10) }' },
  { cat: "furrever", human: "loop, with an optional condition", example: "furrever lives > 0 { amew lives = lives - 1; }" },
  { cat: "fur ~", human: "for each", example: "fur toy ~ toys { meow(toy); }" },
  { cat: "hiss / continue", human: "break / continue", example: "purrhaps tired { hiss; }" },
  { cat: "purrfect / clawful", human: "true / false", example: "scratch asleep = purrfect;" },
  { cat: "mew", human: "null", example: "scratch owner = mew;" },
  { cat: "furreal", human: "typeof", example: 'furreal "whiskers"  // "whiskers"' },
  { cat: "pawckage", human: "import", example: 'pawckage "nya:furrball";' },
  { cat: "'s", human: "property access", example: "cat's name" },
  { cat: "~", human: "is in", example: '"Tom" ~ cats' },
  { cat: "whiskers", human: "a string", example: '"meow"' },
  { cat: "furrball", human: "an array", example: '["yarn", "box", "sunbeam"]' },
];

// A whole program for each row, since most of the examples above are fragments. A row without one
// is still listed; it just can't be fed to the cat.
const programs: Record<string, string> = {
  scratch: 'scratch lives = 9;\n\nmeow("I have", lives, "lives");\n',
  amew: 'scratch lives = 9;\namew lives = lives - 1;\n\nmeow("Fell off the fridge.", lives, "left");\n',
  pawction: 'pawction greet(name) {\n    meow("Hi", name);\n}\n\ngreet("Luna");\ngreet("whoever has the treats");\n',
  tail: "pawction double(lives) {\n    tail lives * 2;\n}\n\nmeow(double(9), \"lives, on paper\");\n",
  "purrhaps / meowtually":
    'scratch hungry = purrfect;\n\npurrhaps hungry {\n    meow("feed me");\n} meowtually {\n    meow("feed me anyway");\n}\n',
  furrever:
    'scratch lives = 9;\n\nfurrever lives > 0 {\n    meow("Knocked something over.", lives, "lives left");\n    amew lives = lives - 1;\n}\n',
  "fur ~": 'scratch toys = ["yarn", "box", "sunbeam"];\n\nfur toy ~ toys {\n    meow("mine:", toy);\n}\n',
  "hiss / continue":
    'fur minute ~ 60 {\n    purrhaps minute % 2 == 1 { continue; }\n    purrhaps minute > 6 { hiss; }\n    meow("minute", minute, "of being petted");\n}\nmeow("Enough.");\n',
  "purrfect / clawful": 'scratch asleep = purrfect;\nscratch sorry = clawful;\n\nmeow("asleep:", asleep, "sorry:", sorry);\n',
  mew: 'scratch owner = mew;\n\npurrhaps !owner {\n    meow("Nobody owns a cat.");\n}\n',
  furreal: 'purr(furreal "meow");\npurr(furreal 9);\npurr(furreal ["yarn", "box"]);\npurr(furreal mew);\n',
  pawckage: 'pawckage "nya:furrball";\n\nscratch naps = map(range(1, 6), pawction(n) { n * n });\nmeow("Naps this week:", join(naps, ", "));\n',
  "'s": 'scratch cat = { name: "Whiskers", lives: 9 };\n\nmeow(cat\'s name, "has", cat\'s lives, "lives");\n',
  "~": 'scratch cats = ["Tom", "Luna", "Salem"];\n\nmeow("Tom is here:", "Tom" ~ cats);\nmeow("Rex is here:", "Rex" ~ cats);\n',
  whiskers: 'scratch whiskers = "meow";\n\nmeow(whiskers * 3, "-", length(whiskers), "whiskers long");\n',
  furrball: 'scratch box = ["yarn", "a smaller box", "sunbeam"];\n\nmeow("At the bottom of the box:", box[-1]);\n',
};

/** Every keyword, one to a stripe. */
export function CheatSheet() {
  return (
    <section id="cheat-sheet" aria-labelledby="cheat-sheet-title" className="flank">
      <Fur coat={flankCoat} pettable />
      <div className="flank-intro">
        <h2 id="cheat-sheet-title" className="fur-heading">
          <FurText>Cat to human</FurText>
        </h2>
        <p>Every stripe is a word this cat understands, and every word means one ordinary thing. Pick a stripe to feed it to the cat.</p>
      </div>
      <ul className="stripes">
        {rows.map((row) => {
          const program = programs[row.cat];
          const inside = (
            <>
              <span className="stripe-cat">{row.cat}</span>
              <span className="stripe-human">{row.human}</span>
              <code className="stripe-code">{row.example}</code>
            </>
          );
          return (
            <li key={row.cat} data-stripe>
              {program ? (
                <button type="button" className="stripe" onClick={() => feed(program)}>
                  {inside}
                </button>
              ) : (
                <div className="stripe">{inside}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
