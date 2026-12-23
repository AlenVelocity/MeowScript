# Design notes for the MeowScript site

These notes say what the site at `site/` is made of, and which rules keep it from falling apart when you change it.

## The idea

**The page is one long fall.** A cat starts above the clouds at sunrise and lands on a wet roof at night, on its feet, next to the download. Scrolling is how it gets there. Whatever a program prints is written in the sky, in letters the size of buildings.

| Where | What is there | What you came for |
| --- | --- | --- |
| Home, 9,400 m | The name, standing in the clouds | Run a program |
| Home, the sky | Words falling past, each one a program | Learn the words |
| Home, sunset | Boxes on parachutes, one for each package. The cat is in one too | See what is built in |
| Home, the ground | A neon sign on a roof across the street | Download it |
| Docs | A strip of the same fall down one side. It goes as far as you have read | Read |
| Download | The roof again | The right file |
| Credits | The strip again | Who made the things in the sky |
| 404 | Space. The cat is the zero | A way home |

Everything the interpreter does happens to the sky:

| In the program | In the sky |
| --- | --- |
| It prints | The big letters sink and what it printed comes up instead. If a word or a box asked, that word or box says it |
| An error | The word it shouted, a cross cat, and the playground opens on the full message |
| It never ends | The fall gets faster until you stop it |

## Everything you read is on something

There is no interface in front of the sky. What you read is written on something that is up there, and lit by the same sun.

| It is | Written on |
| --- | --- |
| The playground | The bank of cloud at the foot of the screen. It comes up when you use it |
| What a word means, a heading's one line, the footer | A small cloud of its own |
| A package, the download, how to build it | The label on the side of a cardboard box |
| The docs and the credits | The inside of a cloud. Its edge is on the right, with the fall going past, and it is lit by the part of the sky you have read down to |
| A button | A block of the same coral as the letters |

So there are no cards, no panels and no glass. If you have something new to say, find out what it would be written on up there. If it can't be on a cloud or a box, it probably doesn't belong.

The real text is always in the page, where a browser can select it, find it and read it out. Only the cloud or the box is in the canvas, and the text goes where its box goes.

## Rules that hold it together

1. **Everything is going down.** If you add a section, decide how high up it is and what time of day that makes it. Nothing floats in from the side.
2. **It always lands on its feet.** Throw the cat as hard as you like. It turns over in the air the way a cat does, front half first.
3. **Real results only.** The letters say what the program printed. The log in the playground has all of it, and never waits for the show.
4. **The sky is not for reading.** Only the letters and the header go straight on it.
5. **One loud colour.** Coral is for the letters and for buttons that run or download something. At sunset the letters turn dark blue because coral would vanish.
6. **Long is good.** The height is the point. The altitude button is there for people who would rather not.
7. **Every model is somebody's.** Clouds, city, boxes, parachute, plants and cat are open models found online. Recolour them, bend them and light them, but don't model things here, and don't use generated textures. Only the letters are made here, out of a font.
8. **Everybody gets credit.** Every model is on `/credits` with a link, CC0 or not. The list is `site/src/lib/credits.ts`.

## Look

The colours come from the light, so most of them change on the way down. `data-light` on the root says which light the page is in, and `globals.css` has a set of these for each:

| Token | At dawn | At night | Role |
| --- | --- | --- | --- |
| `cloud` | `#ffefe6` | `#14173a` | what text is on |
| `cloud-shade`, `cloud-rim` | `#a9b6e2`, `#ffc08f` | `#0b0d26`, `#8a4a62` | its shadows and its lit edge |
| `ink` | `#1b1638` | `#f1edf8` | text |
| `soft` | `#5d5478` | `#b6bcde` | hints and comments |
| `line` | ink at 15% | white at 14% | table rules |
| `side` | `#a8351c` | `#7c2416` | the side of a coral block |
| `coral` | `#ff5a34` | `#ff5a34` | letters, Run, Download |
| `air` | `#223a7a` | `#2b2a55` | the top of the sky, for the bars Safari puts around the page |

A label is paper in any light, so `.label` has its own brown ink.

**Type.** Anton for headings and for everything built out of letters, because it is heavy enough to stand in a cloud. Figtree for text. Fira Code for code, with ligatures off, since joined operators ruin faces like `=^.^=`.

**Voice.** Plain, dry, short. Say what happened and stop. The interpreter shouts ("Meow!", "Hiss!"). The site doesn't.

## How the sky works

All of it is in `site/src/fall/`, drawn with three.js on one canvas in the root layout, so the cat is still falling after you follow a link.

- `fall.ts` reads the page and decides which sky you are in, where the camera looks, and where the cat is.
- `scenes.ts` has the light, the colours and the picture for each sky. Start here to change how one looks.
- `dome.ts` draws the sky, the sun, the moon and the stars, and wraps the rendered clouds or city round the inside.
- `letters.ts` cuts letters out of font outlines. `boxes.ts` is the boxes and parachutes, and puts each label on the side of its box. `paper.ts` is the clouds that text is on. `roof.ts` is the landing. `weather.ts` is what goes past, and keeps it off the big letters.
- `cat-model.ts`, `coat.ts` and `cat.ts` are the cat: the mesh, what it is painted with, and how it holds itself. Poses and moods are tables in `cat.ts`.
- `stage.ts` owns the canvas, the glow and the final picture.

The far clouds and the city are pictures rendered in Blender. The camera only ever turns, so a picture taken from the same spot lines up with the letters and the cat. The near clouds were rendered under three lamps each, and the page mixes those to match the time of day. `site/art/README.md` says how to make all of it again.

### Putting something in it

The canvas never decides where things go. The page does, and these attributes are how it says so:

| In the markup | What it does |
| --- | --- |
| `data-scene="dusk"` | This section is in that sky |
| `data-perch` | A place for the cat, as wide as it should be. `data-pose`, `data-heading`, `data-tilt`, `data-roll` and `data-spin` say how it holds itself |
| `data-letters="scratch"` | These letters, in this element's box. The real text stays in the page |
| `data-box="nya:furrball"` | A box, with this element's child as the label on it. In the dusk it hangs from a parachute, at night it stands on the roof |
| `data-written` | A cloud behind this element's child. `data-written="shy"` drifts off when the playground opens |
| `data-asks` | Goes round a Run button and the letters or box that should answer it |
| `data-rest="night"` | The whole page stays in one sky. `data-sign` is what the big letters say there |
| `data-descent` | The whole page is the fall, for something long beside it |
| `data-ledge` | On a phone, the cat sits on top of this |
| `data-stop` | The altitude button stops here |

## The playground

`components/Dock.tsx`. It is at the foot of every page and keeps its program when you follow a link. It is one line until you type in it. On pages with something to read it is only a button. It closes again once you scroll on.

The interpreter runs in a Web Worker (`lib/meow.worker.ts`), and stopping a program ends that worker and starts another. The fall speeds up when a program has run for 0.7 seconds. That is only a guess that it might not end, so the page never says it won't.

While it is open at the top of the page, the letters stand above it and get smaller if they have to, and the cat moves up over them.

A comment marks the room for a Share button, next to the program menu.

## Motion

- With `prefers-reduced-motion` every sky is a still picture, redrawn when you scroll or run something. The cat is already on the roof.
- Phones get a lighter cat, smaller pictures and fewer clouds. Safari colours its bars from whatever solid colour is fixed at the edge of the page, so `.sky` and the bank have one under what you see. If frames keep arriving late anywhere, the resolution goes down.
- Nothing is drawn while the tab is hidden, or while the docs cover the whole sky on a phone.

## Sound

Off until someone turns it on in the header, and the choice is remembered. It is all generated in `lib/voice.ts`.

## Floor

- Text is at least 4.5:1 against what is behind it, or 3:1 when it is large.
- The cat is a button. It can be thrown with a keyboard. Clouds and labels lie over it, so it never takes a click meant for something else.
- Whatever the keyboard gets to is brought in between the top of the page and the playground (`bringIntoView` in `components/Sky.tsx`). Tab goes straight through the editor until something has been typed. After that it indents, and Escape then Tab leaves.
- Controls are 44px on touch screens, and the editor is 16px there so Safari doesn't zoom.
- Escape stops a running program. Ctrl or Cmd with Enter runs one.
- Until the sky has loaded, each light has a plain backdrop, text is on paper, and after a second the headings are plain ones. Nothing moves when the real thing arrives.
- Without WebGL the clouds are a background, the letters are ordinary type, text gets plain paper, the page is much shorter, and everything still works.
- The keyword list lives in `lib/meowscript-language.ts`. Don't write how many keywords, functions or packages there are. The generated files know.

## Credits

Everybody whose work is in the sky is on [`/credits`](site/src/lib/credits.ts), with what was changed. Most of it is CC BY 4.0, which asks for the credit, the link and the note about changes, so that page and the line in the footer have to stay. Anton, Figtree and Fira Code are under the SIL Open Font License. The sounds were made here.
