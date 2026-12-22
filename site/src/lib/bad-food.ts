// Programs that go wrong on purpose. Each one gets a different face out of the cat, because each
// ends in a different kind of error (see ErrorKind in crates/meowscript/src/error.rs).

import type { Example } from "@/generated/examples";

export const badFood: Example[] = [
  {
    id: "bad-endless",
    file: "an endless loop",
    description: "Never finishes. Use the bottle.",
    source: "// This never finishes. There is a spray bottle for that.\nfurrever { }\n",
  },
  {
    id: "bad-zero",
    file: "a division by zero",
    description: "Hiss.",
    source: "scratch treats = 0;\nscratch cats = 3;\n\nmeow(\"Each cat gets\", cats / treats, \"treats\");\n",
  },
  {
    id: "bad-typo",
    file: "a typo",
    description: "It noticed.",
    source: "scratch whiskers = 24;\n\nmeow(\"I have\", wiskers, \"whiskers\");\n",
  },
  {
    id: "bad-type",
    file: "words minus a number",
    description: "Furbidden.",
    source: "scratch lives = \"nine\";\n\namew lives = lives - 1;\nmeow(lives, \"lives left\");\n",
  },
  {
    id: "bad-args",
    file: "too many hands",
    description: "One hand per cat.",
    source: "pawction pet(hand) {\n    meow(\"Fine.\", hand, \"may stay.\");\n}\n\npet(\"Left\");\npet(\"Left\", \"Right\");\n",
  },
  {
    id: "bad-lost",
    file: "a missing pawckage",
    description: "Nobody knows where it went.",
    source: "pawckage \"nya:dog\";\n\nmeow(\"Good boy\");\n",
  },
  {
    id: "bad-files",
    file: "a diary",
    description: "The browser has no files. It checked.",
    source:
      "pawckage \"nya:scratchpad\";\n\n// This cat lives in your browser, so it has no files to read.\nmeow(read_file(\"diary.txt\"));\n",
  },
  {
    id: "bad-syntax",
    file: "a missing bracket",
    description: "Something hard in there.",
    source: "purrhaps purrfect {\n    meow(\"crunch\";\n}\n",
  },
];
