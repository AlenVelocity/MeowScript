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
| Docs | A strip of the same fall down one side. The cat lands on the roof while you read the last few entries | Read |
| Download | The roof again | The right file |
| Credits | The strip again | Who made the things in the sky |
| 404 | Space. The cat is the zero | A way home |

The four words are the ones in the program that is on the television, so by the time you get there you can read it. The words start out white like the clouds and turn coral as the cat goes through them. On a phone the cat moves to the other side as each package passes.

What the interpreter does happens to the roof:

| In the program | On the roof |
| --- | --- |
| It starts | The cat looks up |
| `meow` | The sign says it, and so does the cat. The television has all of it |
| `purr` | The sign says it. The cat only purrs |
| It mentions something a cat knows | It licks its lips at a treat, bats at yarn, sulks when the treats are gone, and is wary of dogs. The words are in `lib/ears.ts`, and there aren't many |
| `nap` | The cat is asleep until the nap is over, and snores in Ukrainian. Being woken up makes it yawn |
| An error | The sign has the word it shouted, and the cat hisses |
| It never ends | Everything shakes harder until you stop it, and the cat gets down in its box |
| It ends without having printed anything | The cat sulks. It watched all of that for nothing |

A program prints faster than a cat can keep up, so what it says is shown one thing at a time, and anything more than six behind is only on the television.

## Everything you read is on something

There is no interface in front of the sky. What you read is on something that is up there, and lit by the same sun.

| It is | On |
| --- | --- |
| The playground | The glass of a television on the roof. In the docs it is a bank of the cloud you are reading in, and only once you press Try it |
| Which program it is | A channel. You turn the dial for the next one, or open the guide, which fills the screen |
| A package, "Free to a good home", Download | Printed on the cardboard, by the same shader that draws the cardboard |
| The download, how to build it | A label glued to a box |
| The docs and the credits | The inside of a cloud. Its edge is on the right, with the fall going past, and it is lit by the part of the sky you have read down to |

So there are no cards, no panels and no glass. Text doesn't go on a white cloud in front of the sky. That was tried, and it looked stuck on.

The real text is always in the page, where a browser can find it and read it out. When the canvas shows the same words, the ones in the page are see-through and can't be selected, because two copies of a word look like a mistake.

## Rules that hold it together

1. **Nothing jumps.** The cat has one path from the first screen to the last (`paths` in `trip.ts`), and a layer of cloud covers the screen while one sky is swapped for the next. If you add something, it has to come from somewhere.
2. **No lists on the way down.** The docs have every word and every package. The fall shows a few.
3. **Nothing to press while falling**, apart from the boxes, which are links, and the cat, which can be petted or thrown.
4. **It always lands on its feet.** It turns over in the air the way a cat does, front half first.
5. **Real results only.** The sign says what the program printed. The television has all of it, and never waits for the show.
6. **One loud colour.** Coral is for the letters and for what you can press.
7. **Every model is somebody's.** Clouds, city, boxes, parachute, television, plants and cat are open models found online. Recolour them, bend them and light them, but don't model things here, and don't use generated textures. Only the letters are made here, out of a font.
8. **Everybody gets credit.** Every model is on `/credits` with a link, CC0 or not, and so is every sound. The list is `site/src/lib/credits.ts`.

## Look

The colours come from the light, so most of them change on the way down. `data-light` on the root says which light the page is in, and `globals.css` has a set of these for each:

| Token | At dawn | At night | Role |
| --- | --- | --- | --- |
| `cloud` | `#ffefe6` | `#14173a` | what text is on |
| `cloud-shade`, `cloud-rim` | `#a9b6e2`, `#ffc08f` | `#0b0d26`, `#8a4a62` | its shadows and its lit edge |
| `ink` | `#1b1638` | `#f1edf8` | text |
| `soft` | `#5d5478` | `#b6bcde` | hints and comments |
| `line` | ink at 15% | white at 14% | table rules |
| `coral` | `#ff5a34` | `#ff5a34` | letters and marks |
| `key` | `#bd330e` | `#bd330e` | a deeper one, so that cream can be read on it. Printed buttons |
| `air` | `#30579d` | `#553c50` | the very top of that sky. It is what shows when a phone pulls the page down, so it has to match |
| `foot` | `#ccd2e6` | `#261231` | the same for the bottom |

A label is paper in any light, so `.label` has its own brown ink.

Each token is registered with `@property`, and in the docs it is the token on the root that fades from one light to the next, not the things that use it. So the bank of cloud, its edge and the page behind it are always the same colour as each other. Ink changes halfway in one step, because halfway between dark ink and pale ink is no ink.

Words on a box are moved to where the box is and never turned or put in perspective with it. Browsers draw live text that has been through a 3D transform badly, and some can't be read at all.

**Type.** Bagel Fat One for headings and for everything built out of letters. It is round and heavy, so it looks blown up when it has a side to it, and it stays readable. Onest for text and buttons. Fira Code for code, with ligatures off, since joined operators ruin faces like `=^.^=`. VT323 is on the television and nowhere else: everything on that glass is a picture on a tube, so all of it is in the tube's type, with its lines going over the words.

**Buttons.** A button is made of whatever it is on, and there is no button that would work anywhere.

| Button | What it is |
| --- | --- |
| Let go | White letters standing in the clouds. They turn coral and hop when you point at them and fall off when you press (`Ask` in `talk.ts`) |
| Download, on the cat's box | A red stamp on the cardboard, with worn ink |
| Run, and the dial | The television's own |
| Try it, in the docs | The corner of the listing |
| Run in the docs, and the download on the label | `.key`, a flat block of ink. `key-big` is the other size |

Nothing has a gloss, a gradient or a shadow to say that it is a button. Nothing native either: the list of programs is ours (`Programs.tsx`), and works like a listbox should, with the arrows, Home, End, letters, Enter and Escape.

**Voice.** Plain, dry, short. Say what happened and stop. The interpreter shouts ("Meow!", "Hiss!"). The site doesn't.

## How the sky works

All of it is in `site/src/fall/`, drawn with three.js on one canvas in the root layout, so the cat is still falling after you follow a link.

- `fall.ts` keeps time: how far the page has been scrolled, which sky that is, and how one becomes the next. What happens in a sky is up to an act.
- An act is what goes on behind one kind of page. `trip.ts` is the home page, `beside.ts` the docs and credits, `roof.ts` the download and `lost.ts` the 404. `landing.ts` is how the cat comes down on the roof in `beside.ts` and `roof.ts`. `world.ts` picks one by `data-act`.
- `way.ts` turns a table of places into a smooth path. `deck.ts` is the cloud between two skies. `talk.ts` is the words, and the ones you can press. `television.ts` is the television.
- `scenes.ts` has the light, the colours and the picture for each sky. Start here to change how one looks.
- `dome.ts` draws the sky, the sun, the moon and the stars, and wraps the rendered clouds or city round the inside.
- `letters.ts` cuts letters out of font outlines. `boxes.ts` is the boxes and parachutes, and `print.ts` puts what an element says on a box, in up to three inks. `weather.ts` is what goes past, and keeps it off the big letters and the menu.
- `cat-model.ts`, `coat.ts` and `cat.ts` are the cat: the mesh, what it is painted with, and how it holds itself. Poses, moods and tricks are tables in `cat.ts`. `snore.ts` is what comes out of its nose. `hat.ts` is the hat, with a tip that goes wherever the air does.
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
| `data-channel`, `data-running` | On the same element as `data-tv`: where the dial points, and whether the button is down |
| `data-key="dial"`, `data-key="run"` | The real buttons. The ones on the model light up and go in with these |
| `data-ask` | Something to press that is shown in letters |
| `data-home` | What goes on the side of the cat's box |
| `data-block` | Inside that: a block of red ink with its words in cream |
| `data-box` | On the download page, a box with this element's child as its label |
| `data-ledge` | On a phone, the cat sits on top of this |
| `data-zero` | On the 404 page, where the cat goes |
| `data-sheet` | This page covers the sky once you scroll |

## Loading

The page is there before the sky is, so what you see first is plain: a backdrop, the heading in ordinary type exactly where the big letters will be, and a cat a long way off, turning over as it falls. That one is a strip of twelve small pictures of our own cat (`far.webp`), moved with CSS, so it works before any script has arrived. When the sky is ready the canvas fades in over it.

- In December and on New Year's Day the cat has a hat on. `lib/season.ts` is one line in the head of the page that looks at the visitor's calendar and puts `data-hat` on the root, before anything is drawn, so that the far cat (`far-hat.webp`) has it on too. The rest of the year nobody downloads it.
- `lib/early.ts` asks for the files the first sky needs while three.js is still on its way.
- The home page starts with the cat, the sky and the letters. The boxes and the television come after, and are ready long before you have fallen that far. The download page waits for its boxes, since it starts with them.
- The editor is loaded once the sky is up. Until then the program is there as text.
- Files in `public/fall` and `public/sound` are asked for with the build in the address and kept by the browser until there is another.

## The playground

`lib/use-playground.ts` is all of it, and `components/Playground.tsx` has the parts. `Television.tsx` puts them on the roof and `Dock.tsx` puts them at the foot of the docs. The program is kept when you follow a link from one to the other.

On a phone the sign sits above the cat’s ears. Both the link in the header and “Let go” stop with Run in reach. The footer is further down.

The interpreter runs in a Web Worker (`lib/meow.worker.ts`), and stopping a program ends that worker and starts another. Things start to shake when a program has run for 0.7 seconds. That is only a guess that it might not end, so the page never says it won't.

A channel is a program's place in `programs`, so the numbers move by themselves when programs are added. The dial has ten places and points at the last digit.

There is no hint about where the output goes, and no line drawn for it. It takes up no room until something has been printed, and then it is a block along the bottom of the picture.

On a phone the cat, its box, the television and Run all have to be on the screen together, or nobody sees what a program does. `--tv` and `--box` in `home.css` are worked out from the height of the screen for that, "Let go" stops there (`lib/rest.ts`), and Run comes back up to it from further down.

A comment marks the room for a Share button, on the top line of the picture.

## Motion

The first time the box hits the roof, the cat ducks, peeks out and looks around. The television comes on, the cat looks back at you, slow-blinks and meows, and the sign lights up. The three seconds start at impact. Go back to the top to see it again. Using the playground takes over immediately. Going straight to the playground or asking for reduced motion skips the greeting.

- With `prefers-reduced-motion` every sky is a still picture, redrawn when you scroll or run something. "Let go" goes straight to the roof, and the television changes channel without static.
- Phones get a lighter cat, smaller pictures and fewer clouds. Safari colours its bars from whatever solid colour is fixed at the edge of the page, so `.sky`, `.sky-foot` and the bank have one that you never see. If frames keep arriving late anywhere, the resolution goes down.
- Nothing is drawn while the tab is hidden, or while the docs cover the whole sky on a phone.

## Sound

Off until someone turns it on in the header, and the choice is remembered. Nothing is downloaded before that.

Every sound is a recording cut down by `art/sounds.sh`. The cat has four meows, a hiss, a purr and a snore. It uses the same small meow to say hello on the roof.

The wind follows the speed of the fall and rises as each word goes past. Fabric snaps and flutters, the wind gives way to distant traffic, and the box lands with a double thump. The television has a switch and a dial. `lib/voice.ts` fades the mix out when the tab is hidden.

## Floor

- Text is at least 4.5:1 against what is behind it, or 3:1 when it is large.
- The cat is a button. Tap it or press Enter or Space to pet it. Hold and stroke to keep it purring. Drag it away or press Shift+Enter to throw it. A vertical swipe on a phone still scrolls the page. Labels and the roof lie over it, so it never takes a click meant for something else.
- Whatever the keyboard gets to is brought into view (`bringIntoView` in `components/Sky.tsx`). A crate says itself where the page has to be for that (`best` in `trip.ts`). Tab goes straight through the editor until something has been typed. After that it indents, and Escape then Tab leaves.
- Controls are 44px on touch screens, and the editor is 16px there so Safari doesn't zoom.
- Escape stops a running program. Ctrl or Cmd with Enter runs one.
- While the sky loads, the opening uses the same cloud bank as the first frame. The headings stand where the letters will be, and the labels have paper under them.
- Without WebGL the clouds are a background, the letters are ordinary type, the boxes and the television are plain rectangles, and everything still works.
- The keyword list lives in `lib/meowscript-language.ts`. Don't write how many keywords, functions or packages there are. The generated files know.

## Credits

Everybody whose work is in the sky, or in the speakers, is on [`/credits`](site/src/lib/credits.ts), with what was changed. Most of it is CC BY 4.0, which asks for the credit, the link and the note about changes, so that page and the line in the footer have to stay. Bagel Fat One, Onest, Fira Code and VT323 are under the SIL Open Font License. The sounds are CC0, which asks for nothing, and are credited anyway.
