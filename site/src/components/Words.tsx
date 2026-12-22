"use client";

import { useState } from "react";
import { feed } from "@/lib/feed";
import { Inked } from "@/sheet/Inked";
import type { PoseName } from "@/sheet/cat";

interface Word {
  cat: string;
  human: string;
  does: string;
  example: string;
  /** A whole program, since most of the examples are fragments. */
  program: string;
  /** The cat stops here, at this fraction of the way across. */
  spot?: [PoseName, number];
}

const words: Word[] = [
  {
    cat: "scratch",
    human: "let",
    does: "Declare a variable.",
    example: "scratch lives = 9;",
    program: 'scratch lives = 9;\n\nmeow("I have", lives, "lives");\n',
  },
  {
    cat: "amew",
    human: "set",
    does: "Change it.",
    example: "amew lives = lives - 1;",
    program: 'scratch lives = 9;\namew lives = lives - 1;\n\nmeow("Fell off the fridge.", lives, "left");\n',
    spot: ["sit", 0.5],
  },
  {
    cat: "pawction",
    human: "function",
    does: "Declare a function.",
    example: 'pawction greet(name) { meow("Hi", name); }',
    program: 'pawction greet(name) {\n    meow("Hi", name);\n}\n\ngreet("Luna");\ngreet("whoever has the treats");\n',
  },
  {
    cat: "tail",
    human: "return",
    does: "Return a value from it.",
    example: "tail lives * 2;",
    program: 'pawction double(lives) {\n    tail lives * 2;\n}\n\nmeow(double(9), "lives, on paper");\n',
  },
  {
    cat: "purrhaps",
    human: "if",
    does: "Only do it if.",
    example: 'purrhaps hungry { meow("feed me"); }',
    program: 'scratch hungry = purrfect;\n\npurrhaps hungry {\n    meow("feed me");\n}\n',
    spot: ["stretch", 0.42],
  },
  {
    cat: "meowtually",
    human: "else",
    does: "Otherwise, do this.",
    example: "purrhaps tired { nap(10); } meowtually { meow(); }",
    program: 'scratch hungry = clawful;\n\npurrhaps hungry {\n    meow("feed me");\n} meowtually {\n    meow("feed me anyway");\n}\n',
  },
  {
    cat: "furrever",
    human: "loop",
    does: "Loop. It stops if you give it a condition.",
    example: "furrever lives > 0 { amew lives = lives - 1; }",
    program:
      'scratch lives = 9;\n\nfurrever lives > 0 {\n    meow("Knocked something over.", lives, "lives left");\n    amew lives = lives - 1;\n}\n',
  },
  {
    cat: "fur ~",
    human: "for each",
    does: "Once for everything in a list.",
    example: "fur toy ~ toys { meow(toy); }",
    program: 'scratch toys = ["yarn", "box", "sunbeam"];\n\nfur toy ~ toys {\n    meow("mine:", toy);\n}\n',
    spot: ["loaf", 0.6],
  },
  {
    cat: "hiss",
    human: "break",
    does: "Leave the loop. To skip one round, continue.",
    example: "purrhaps tired { hiss; }",
    program:
      'fur minute ~ 60 {\n    purrhaps minute % 2 == 1 { continue; }\n    purrhaps minute > 6 { hiss; }\n    meow("minute", minute, "of being petted");\n}\nmeow("Enough.");\n',
  },
  {
    cat: "purrfect",
    human: "true",
    does: "True.",
    example: "scratch asleep = purrfect;",
    program: 'scratch asleep = purrfect;\n\nmeow("asleep:", asleep);\nmeow("sorry:", !asleep);\n',
  },
  {
    cat: "clawful",
    human: "false",
    does: "False.",
    example: "scratch sorry = clawful;",
    program: 'scratch sorry = clawful;\n\nmeow("sorry:", sorry);\n',
    spot: ["sit", 0.36],
  },
  {
    cat: "mew",
    human: "null",
    does: "Nothing at all.",
    example: "scratch owner = mew;",
    program: 'scratch owner = mew;\n\npurrhaps !owner {\n    meow("Nobody owns a cat.");\n}\n',
  },
  {
    cat: "furreal",
    human: "typeof",
    does: "What kind of thing it is.",
    example: 'furreal "meow"',
    program: 'purr(furreal "meow");\npurr(furreal 9);\npurr(furreal ["yarn", "box"]);\npurr(furreal mew);\n',
  },
  {
    cat: "whiskers",
    human: "string",
    does: "Text.",
    example: '"meow"',
    program: 'scratch whiskers = "meow";\n\nmeow(whiskers * 3, "-", length(whiskers), "whiskers long");\n',
    spot: ["loaf", 0.34],
  },
  {
    cat: "furrball",
    human: "array",
    does: "A list of things.",
    example: '["yarn", "box", "sunbeam"]',
    program: 'scratch box = ["yarn", "a smaller box", "sunbeam"];\n\nmeow("At the bottom of the box:", box[-1]);\n',
  },
  {
    cat: "cat's",
    human: "cat.",
    does: "A property of something.",
    example: "cat's name",
    program: 'scratch cat = { name: "Whiskers", lives: 9 };\n\nmeow(cat\'s name, "has", cat\'s lives, "lives");\n',
  },
  {
    cat: "pawckage",
    human: "import",
    does: "Bring in a library.",
    example: 'pawckage "nya:furrball";',
    program: 'pawckage "nya:furrball";\n\nscratch naps = map(range(1, 6), pawction(n) { n * n });\nmeow("Naps this week:", join(naps, ", "));\n',
  },
];

/** The vocabulary, one word to a row, written into the lines the whole way down. */
export function Words() {
  return (
    <section id="words" aria-labelledby="words-title" className="words">
      <div className="words-intro" data-clear="16">
        <h2 id="words-title">Cat to human</h2>
        <p>Every word below is real and means one ordinary thing. Press one to see it run.</p>
      </div>
      <ul>
        {words.map((word) => (
          <WordRow key={word.cat} word={word} />
        ))}
      </ul>
    </section>
  );
}

function WordRow({ word }: { word: Word }) {
  const [translated, setTranslated] = useState(false);
  return (
    <li>
      <button
        type="button"
        onClick={() => feed(word.program)}
        onPointerEnter={(event) => event.pointerType === "mouse" && setTranslated(true)}
        onPointerLeave={() => setTranslated(false)}
        onFocus={(event) => event.currentTarget.matches(":focus-visible") && setTranslated(true)}
        onBlur={() => setTranslated(false)}
      >
        <Inked shown={translated ? word.human : word.cat} stretch="semi-condensed">
          {word.cat}
        </Inked>
        <span className="gloss" data-clear="14">
          <b>{word.human}</b>
          <span>{word.does}</span>
          <code>{word.example}</code>
        </span>
      </button>
      {word.spot && <i className="spot" data-spot={word.spot[0]} style={{ left: `${word.spot[1] * 100}%` }} />}
    </li>
  );
}
