# Design notes for the MeowScript site

The site at `site/` is one enormous ginger tabby. These notes say what it is made of and which rules keep it from falling apart when you change it.

## The idea

**The cat is the interpreter.** You type a program into its mouth, boop its nose to run it, and read the output off its tongue. It chews. An error changes its face, and each kind of error has its own face. A program that never ends makes the cat delirious until you use the spray bottle.

Every page is the same cat, met a different way:

| Page | The cat | What you came for |
| --- | --- | --- |
| Home | From ears to tail, wider than the window | Run a program, learn the words |
| Docs | On an X-ray table | Read. The spine is the table of contents |
| Download | Sitting in a cardboard box | The box it sits in is the build that fits your machine |
| 404 | Lying on the page you wanted | A way home |

A new page should answer "where is the cat?" before anything else. If it has no answer, it is a section of an existing page.

## Rules that hold it together

1. **Joke and job are the same object.** The nose is the Run button, the tongue is the output panel, the vertebrae are links. Nothing is a decoration with a normal control next to it.
2. **It has to work as a tool.** A program runs within a second or two of arriving, the docs are plain text at a readable width, and the right download is one click. A joke that gets in the way of that goes.
3. **Real results only.** The face follows what the interpreter did. Moods are never random and never faked for show.
4. **Everything has a name.** Whatever a picture does, a real button, link or heading does too, with a label a screen reader can say.
5. **Each joke is told once.** The belly is a trap on the home page and nowhere else.
6. **All of it is drawn here.** The fur is a shader, the rest is hand-written SVG and CSS, the sounds are synthesised. No memes, no stock, no borrowed cats.

## Look

Two materials, and the contrast between them is the style:

- **Fur** is soft, directional and has no outline. Its edges are hairs.
- **Everything else** (eyes, nose, tongue, pads, claws, boxes, buttons) is flat colour inside a thick ink line.

Tokens are in `site/src/app/globals.css`. The painted coats use `PALETTE` in `site/src/cat/paint.ts`, which has a few extra shades of the same cat.

| Token | Value | Role |
| --- | --- | --- |
| `ginger`, `ginger-light`, `rust`, `cream` | `#f28a26` `#ffb25a` `#8f3509` `#ffeccf` | the coat, and slips of paper |
| `ink` | `#2b130c` | outlines, and text on fur, paper and tongue |
| `tongue`, `tongue-deep` | `#f58ea2` `#d95f78` | output, nose, toe pads |
| `iris` | `#d5e64a` | eyes, and focus inside the mouth |
| `room`, `room-deep` | `#8fd3cb` `#1d5c5f` | the room behind the cat |
| `gullet*`, `bone*` | `#2a0a12` `#fff0e2` | inside the mouth: any code on a dark surface |
| `film*`, `ray*` | `#06131d` `#e2f3f8` | the X-ray: docs only |

**Type.** Bagel Fat One for headings: it is shaped like a loaf, and it is heavy enough to stay legible when it is grown out of fur. Baloo 2 (500 and 700) for text and controls. Fira Code for code and output.

**Words in the fur.** Headings on the cat are dyed into the coat, with the hair cut short so the letters hold. Wrap them in `FurText`. The real text stays in the page, turns transparent once the fur is drawn, and is simply visible if it never is. Keep these at 40px or larger and in few words. Body copy on fur is ordinary text on shorter hair.

**Voice.** Plain, dry, short. Say what happened and stop. The interpreter shouts ("Meow!", "Hiss!"); the site doesn't.

## How the parts work

**Fur** (`src/cat/pelt.ts`). A patch is a coat (a flat picture painted on a 2D canvas) plus a lie (a coarse grid of directions, where a longer vector means longer hair). The shader works out which hair covers each pixel and colours it from that hair's root. To add a patch, write a `Coat` and render `<Fur coat={…} />`. Patches that meet need the same colour, direction and hair length along the seam.

**Brain** (`src/cat/brain.ts`). Moods are fixed poses and springs move between them. Any element with the `data-eye`, `data-ear` and `data-head` parts can have one, which is how the small cats on the other pages look at you.

| What happened | Mood |
| --- | --- |
| Running | `chewing`, then `stuck`, then `delirious` (or `asleep`, if the program naps) |
| Finished | `content` |
| Hiss! | `hiss` |
| Meowch! | `ouch` |
| Meow-sterious! | `puzzled` |
| Furbidden! | `forbidding` |
| Paws off! | `pawsOff`, and a paw comes in |
| Lost kitten! | `lost` |
| Scratched! | `scratched` |
| Stopped with the bottle | `wet`, then `grudge` |

A new error kind in the interpreter needs a row in `FACES` (`src/cat/Face.tsx`) and, ideally, a program in `src/lib/bad-food.ts`. Without a row the cat hisses.

**The playground.** `Face.tsx` owns it. The interpreter runs in a Web Worker (`src/lib/meow.worker.ts`), and stopping a program means ending that worker and starting another. The head straightens when you go near the code, because nobody wants to edit on a slope and CodeMirror mismeasures tilted lines. There is room for a Share button in the mouth bar, before Clear; a comment marks the spot.

**Stripes** (`src/components/CheatSheet.tsx`). Each stripe on the flank is a small program. Pressing one feeds it to the cat.

**X-ray** (`src/xray/`). The fur and the skeleton share one set of coordinates in `skeleton.ts`, so the plate always shows the right bone. `Swallowed.tsx` has a drawing for each section of the docs, and one for sections it doesn't know.

**Boxes** (`src/boxes/`). `machine.ts` guesses the build in the browser. If it can't tell, the cat picks a box anyway and no box says it fits.

## Motion

- Things move because of what you did or what the program did. The exceptions are blinking, and one sweep of the X-ray plate on arrival.
- Movement uses `transform` and `opacity`. A fur patch is drawn once. Stroking it redraws the part under the pointer.
- Every loop stops when nothing is moving or the cat is off screen. A settled page draws no frames between blinks.
- With `prefers-reduced-motion`, poses change without travel: no chewing, shaking, blinking, sweep or tail. The faces and the output stay, because they carry information.

## Sound

Off until someone turns it on with the button in the header, and the choice is remembered. Everything is generated in `src/cat/voice.ts`.

## Floor

- Text is at least 4.5:1 against what is behind it. On fur that means ink on ginger or cream, never on rust.
- Focus is two rings, ink and cream, so it shows on ginger, pink and black. In the mouth it is `iris`.
- Controls are 44px on touch screens, and the editor is 16px there so Safari doesn't zoom.
- Escape stops a running program from anywhere on the home page. Ctrl or Cmd with Enter runs one.
- Without WebGL 2 the cat is flat and everything still works.
- The keyword list lives in `src/lib/meowscript-language.ts`. Don't write how many keywords, functions or packages there are; the generated files know.
