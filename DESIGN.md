# Design notes for the MeowScript site

These notes say what the site at `site/` is made of, and which rules keep it from falling apart when you change it.

## The idea

**There is a cat under this page.** The site is one long sheet of fine horizontal lines. The cat is never drawn. You see it because the lines bend over it, and so does anything written in them.

| Page | What the cat does | What you came for |
| --- | --- | --- |
| Home | Walks in under the name, sits beside the editor, follows you down | Run a program, learn the words |
| Docs | Keeps you company in the right margin | Read |
| Download | Lies under the system your computer runs | The right file |
| 404 | Lies on the page | A way home |

Everything the interpreter does happens to the sheet:

| In the program | On the sheet |
| --- | --- |
| It prints | The line is written across the top of the page, over the name |
| `meow` | A ripple runs out from the Run button |
| `purr` | The cat buzzes |
| An error | Four claws go through the word it shouted, and the cat arches |
| It never ends | The cat runs laps until you stop it |

## Rules that hold it together

1. **Position is the cat, thickness is the writing.** A line moves only because something is under it. It gets thicker only because something is written on it, or because it faces away from the light. Nothing else is drawn with lines.
2. **Never draw the cat.** No eyes, no outline, no mascot. The one exception is the tail that hangs out where the sheet ends.
3. **One colour.** It is what lies under the sheet, so it shows where the sheet is torn, where it ends, and as a marker for hover, the current section, and errors.
4. **Real results only.** The big lettering is the last line the program printed. The log under the editor has all of it, and never waits for the show.
5. **It has to work as a tool.** Text you read or type sits on blank paper, never on lines. The cat goes under it, not over it.
6. **Long is good.** The page is one column of enormous words because that gives the cat somewhere to walk. Don't fold sections into cards or columns to save height.

## Look

| Token | Value | Role |
| --- | --- | --- |
| `paper` | `#f4f4f0` | the sheet |
| `ink` | `#121210` | lines, lettering, text, the tail |
| `soft` | `#5c5c55` | comments and hints |
| `line` | `#c9c9c1` | table rules, and the flat lines when there is no WebGL |
| `under` | `#d3f23c` | what is under the sheet |

There is no dark mode. A black sheet would lose the shading that makes the shape readable.

**Type.** Archivo for everything but code. At weight 800 it survives being cut into strips. Fira Code for code and output, with ligatures off, since joined operators ruin faces like `=^.^=`.

**Voice.** Plain, dry, short. Say what happened and stop. The interpreter shouts ("Meow!", "Hiss!"). The site doesn't.

## How the sheet works

All of it is in `site/src/sheet/`.

- `cloth.ts` is a grid of heights with tension and gravity, held up by whatever is under it.
- `cat.ts` is a spine, a tail and a table of poses. It pushes balls and two spikes up into the cloth.
- `brain.ts` decides where the cat goes and what it does there.
- `letters.ts` turns text into rows of line thickness, one row per line on the page. Gaps thinner than a line are widened to one, or a small c would read as an o. Safari's canvas can't condense a font or space its letters, so there each word is squeezed to the width it should have had.
- `marks.ts` puts lettering, blank paper and claw marks into one texture.
- `plotter.ts` is the shader. Each pixel walks the lines that could cover it, nearest first.
- `engine.ts` runs all of that once a frame. `Sheet.tsx` puts it in the root layout, so the cat is still there after you follow a link.

The canvas is part of the page. It is a little taller than the window, scrolls with everything else, and moves only when the window gets near its edge. That is what keeps lettering and ordinary text from sliding against each other.

### Putting something on it

| In the markup | What it does |
| --- | --- |
| `<Inked>` | Writes text into the lines. The real text stays in the page. Give it a height |
| `data-clear="16"` | Blank paper behind an element, with that much room around it |
| `data-spot="sit"` | A place for the cat to stop, in that pose. Poses are in `cat.ts` |
| `data-right` | On a spot: the cat ends up with its head on the right |
| `data-hang` | On a spot just above the hem: the tail hangs over the edge |
| `data-roam` | A column for the cat to keep to where there are no spots |
| `data-hem` | The sheet ends at the top of this element |

Lettering never leaves its box, and lettering that fills one is cut short with an ellipsis before it gets too small to read. Give `<Inked most={2}>` a box two lines high.

A spot is where the cat touches the ground. It is drawn upwards from there, so leave about 200px of open sheet above, and don't put the ground on blank paper or the lines that make up its front will be missing.

`<Inked>` needs about 80px of type on a computer and 50px on a phone. Below that there are too few lines to read.

## The playground

`components/Playground.tsx`. The interpreter runs in a Web Worker (`lib/meow.worker.ts`), and stopping a program ends that worker and starts another. The cat starts its laps when a program has run for 0.7 seconds. That is only a guess that it might not end, so the page never says it won't.

A comment marks the room for a Share button, next to the program menu.

The words further down (`components/Words.tsx`) are each a small program. Pressing one runs it.

## Motion

- The cat has a place on each part of the page and walks to it. It moves when you scroll, when the program does something, or when the pointer rests on open sheet for a while. Then it hunts it. It never goes past the hem, whatever is down there. Pressing the sheet makes it stop waiting. Stroking it makes it purr.
- While you type it watches the cursor and stays where it is.
- While the cat is only breathing it draws at most 60 times a second, and half that on a phone. With no cat in view it draws nothing. If frames keep arriving late it lowers the resolution. The cloth takes 480 steps a second however fast the screen is, so it feels the same everywhere.
- With `prefers-reduced-motion` the sheet is a still drawing, redrawn when you scroll or run something. The cat is already where it would have gone.

## Sound

Off until someone turns it on in the header, and the choice is remembered. It is all generated in `lib/voice.ts`.

## Floor

- Text is at least 4.5:1 against what is behind it. Ink on `under` is about 15:1. `soft` is for paper only.
- Focus is an ink ring with `under` inside it. Anything that jumps up the page takes the focus with it.
- Controls are 44px on touch screens, and the editor is 16px there so Safari doesn't zoom.
- Escape stops a running program from anywhere on the home page. Ctrl or Cmd with Enter runs one.
- Without WebGL 2, or if drawing ever fails, the lines are a CSS background, the lettering is ordinary type shrunk to fit, and everything still works.
- The keyword list lives in `lib/meowscript-language.ts`. Don't write how many keywords, functions or packages there are. The generated files know.
- The cat, the lettering and the sounds are all made here. No memes, no stock, no borrowed cats.
