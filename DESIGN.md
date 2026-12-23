# Design notes for the MeowScript site

These notes say what the site at `site/` is made of, and which rules keep it from falling apart when you change it.

## The idea

**The page is one fall.** A cat starts above the clouds at sunrise and comes down on a wet roof at night, in a cardboard box that says it is free to a good home. Scrolling is how it gets there, and it takes about eight screens. There is one way down and nothing to stop for.

| Where | What is there | What you came for |
| --- | --- | --- |
| Home, sunrise | The name, standing in the clouds, and "Let go", which falls all the way by itself | |
| Home, the sky | Four words a person would use. The cat goes through each one and leaves the MeowScript one behind | What the joke is |
| Home, sunset | Five boxes on parachutes, each a package, and one for the cat | That there are packages |
| Home, the roof | A television with the playground on it, a neon sign that says what it prints, and the cat in its box, with the download on the side | Run a program, or take it home |
| Docs | A strip of the same fall down one side. It goes as far as you have read | Read |
| Download | The roof again | The right file |
| Credits | The strip again | Who made the things in the sky |
| 404 | Space. The cat is the zero | A way home |

The four words are the ones in the program that is on the television, so by the time you get there you can read it.

What the interpreter does happens to the roof:

| In the program | On the roof |
| --- | --- |
| It prints | The sign says it. The television has all of it |
| An error | The sign has the word it shouted, and the cat is cross |
| It never ends | Everything shakes harder until you stop it |

## Everything you read is on something

There is no interface in front of the sky. What you read is on something that is up there, and lit by the same sun.

| It is | On |
| --- | --- |
| The playground | A television on the roof. In the docs it is a bank of the cloud you are reading in, and only once you press Try it |
| A package, "Free to a good home" | Printed on the cardboard, by the same shader that draws the cardboard |
| The download, how to build it | A label glued to a box |
| The docs and the credits | The inside of a cloud. Its edge is on the right, with the fall going past, and it is lit by the part of the sky you have read down to |

So there are no cards, no panels and no glass. Text doesn't go on a white cloud in front of the sky. That was tried, and it looked stuck on.

The real text is always in the page, where a browser can find it and read it out. When the canvas shows the same words, the ones in the page are see-through and can't be selected, because two copies of a word look like a mistake.

## Rules that hold it together

1. **Nothing jumps.** The cat has one path from the first screen to the last (`paths` in `trip.ts`), and a layer of cloud covers the screen while one sky is swapped for the next. If you add something, it has to come from somewhere.
2. **No lists on the way down.** The docs have every word and every package. The fall shows a few.
3. **Nothing to press while falling**, apart from the boxes, which are links, and the cat, which can be thrown.
4. **It always lands on its feet.** It turns over in the air the way a cat does, front half first.
5. **Real results only.** The sign says what the program printed. The television has all of it, and never waits for the show.
6. **One loud colour.** Coral is for the letters and for buttons.
7. **Every model is somebody's.** Clouds, city, boxes, parachute, television, plants and cat are open models found online. Recolour them, bend them and light them, but don't model things here, and don't use generated textures. Only the letters are made here, out of a font.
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
| `coral` | `#ff5a34` | `#ff5a34` | letters and marks. Buttons are a deeper one, `#d63f16` to `#c43510`, so that white can be read on it |
| `air` | `#30579d` | `#553c50` | the very top of that sky. It is what shows when a phone pulls the page down, so it has to match |
| `foot` | `#ccd2e6` | `#261231` | the same for the bottom |

A label is paper in any light, so `.label` has its own brown ink.

**Type.** Bagel Fat One for headings and for everything built out of letters. It is round and heavy, so it looks blown up when it has a side to it, and it stays readable. Onest for text and buttons. Fira Code for code, with ligatures off, since joined operators ruin faces like `=^.^=`.

**Buttons.** One kind, `.key`: a pill with white text. `key-small` and `key-big` are the other sizes.

**Voice.** Plain, dry, short. Say what happened and stop. The interpreter shouts ("Meow!", "Hiss!"). The site doesn't.

## How the sky works

All of it is in `site/src/fall/`, drawn with three.js on one canvas in the root layout, so the cat is still falling after you follow a link.

- `fall.ts` keeps time: how far the page has been scrolled, which sky that is, and how one becomes the next. What happens in a sky is up to an act.
- An act is what goes on behind one kind of page. `trip.ts` is the home page, `beside.ts` the docs and credits, `roof.ts` the download and `lost.ts` the 404. `world.ts` picks one by `data-act`.
- `way.ts` turns a table of places into a smooth path. `deck.ts` is the cloud between two skies. `talk.ts` is the words, `television.ts` the television.
- `scenes.ts` has the light, the colours and the picture for each sky. Start here to change how one looks.
- `dome.ts` draws the sky, the sun, the moon and the stars, and wraps the rendered clouds or city round the inside.
- `letters.ts` cuts letters out of font outlines. `boxes.ts` is the boxes and parachutes, and `print.ts` puts what an element says on a box. `weather.ts` is what goes past, and keeps it off the big letters and the menu.
- `cat-model.ts`, `coat.ts` and `cat.ts` are the cat: the mesh, what it is painted with, and how it holds itself. Poses and moods are tables in `cat.ts`.
- `stage.ts` owns the canvas, the glow and the final picture.

The far clouds and the city are pictures rendered in Blender. The camera only ever turns, so a picture taken from the same spot lines up with the letters and the cat. The near clouds were rendered under three lamps each, and the page mixes those to match the time of day. `site/art/README.md` says how to make all of it again.

### What the page tells it

| In the markup | What it does |
| --- | --- |
| `data-act="trip"` | On `main`. Which act goes with this page |
| `data-scene="dusk"` | This section is in that sky. How tall it is in `home.css` is how long that sky lasts |
| `data-word`, `data-was` | A word, and what it was before the cat |
| `data-crate` | A link that goes on a crate. When each comes down is in `drops` in `trip.ts` |
| `data-tv`, `data-lands` | Where the television stands and where the box comes down. The models go wherever CSS has these, at whatever size |
| `data-home` | What goes on the side of the cat's box |
| `data-box` | On the download page, a box with this element's child as its label |
| `data-ledge` | On a phone, the cat sits on top of this |
| `data-zero` | On the 404 page, where the cat goes |
| `data-sheet` | This page covers the sky once you scroll |

## The playground

`lib/use-playground.ts` is all of it, and `components/Playground.tsx` has the parts. `Television.tsx` puts them on the roof and `Dock.tsx` puts them at the foot of the docs. The program is kept when you follow a link from one to the other.

The interpreter runs in a Web Worker (`lib/meow.worker.ts`), and stopping a program ends that worker and starts another. Things start to shake when a program has run for 0.7 seconds. That is only a guess that it might not end, so the page never says it won't.

A comment marks the room for a Share button, next to the program menu.

## Motion

- With `prefers-reduced-motion` every sky is a still picture, redrawn when you scroll or run something. "Let go" goes straight to the roof.
- Phones get a lighter cat, smaller pictures and fewer clouds. Safari colours its bars from whatever solid colour is fixed at the edge of the page, so `.sky`, `.sky-foot` and the bank have one that you never see. If frames keep arriving late anywhere, the resolution goes down.
- Nothing is drawn while the tab is hidden, or while the docs cover the whole sky on a phone.

## Sound

Off until someone turns it on in the header, and the choice is remembered. It is all generated in `lib/voice.ts`.

## Floor

- Text is at least 4.5:1 against what is behind it, or 3:1 when it is large.
- The cat is a button. It can be thrown with a keyboard. Labels and the roof lie over it, so it never takes a click meant for something else.
- Whatever the keyboard gets to is brought into view (`bringIntoView` in `components/Sky.tsx`). A crate says itself where the page has to be for that (`best` in `trip.ts`). Tab goes straight through the editor until something has been typed. After that it indents, and Escape then Tab leaves.
- Controls are 44px on touch screens, and the editor is 16px there so Safari doesn't zoom.
- Escape stops a running program. Ctrl or Cmd with Enter runs one.
- Until the sky has loaded, each light has a plain backdrop, text is on paper, and after a second the headings are plain ones. Nothing moves when the real thing arrives.
- Without WebGL the clouds are a background, the letters are ordinary type, the boxes and the television are plain rectangles, and everything still works.
- The keyword list lives in `lib/meowscript-language.ts`. Don't write how many keywords, functions or packages there are. The generated files know.

## Credits

Everybody whose work is in the sky is on [`/credits`](site/src/lib/credits.ts), with what was changed. Most of it is CC BY 4.0, which asks for the credit, the link and the note about changes, so that page and the line in the footer have to stay. Bagel Fat One, Onest and Fira Code are under the SIL Open Font License. The sounds were made here.
