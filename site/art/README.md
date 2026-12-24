# Where the pictures come from

Nothing in here is needed to build the site. It is what you need to make `public/fall/` again.

**Every model is somebody else's.** They are open models found online, and what happens to them here is recolouring, bending, lighting and standing them somewhere. Don't model anything from nothing, and don't use generated textures. When you add a model, add it to `src/lib/credits.ts` with a link, whatever its licence says. That list is the `/credits` page.

Only the cat is in the repository, because `cargo install --git` downloads all of it. The rest have to be fetched again, from the links on the credits page, into these places:

| Model | Goes in |
| --- | --- |
| SantaClausHat | `models/hat/santa-hat.glb` |
| Clouds model to blender | `models/clouds/cumulus.glb` |
| Stylized clouds | `models/clouds/stylized-clouds.glb` |
| Cardboard Boxes | `models/boxes/cardboard-boxes.glb` |
| Army Parachute | `models/boxes/army-parachute.glb` |
| Television 01 | `models/tv/Television_01/`, the glTF as it comes, with the 4K `diff` and `arm` textures |
| Everything in "The city" and "The roof" | `models/city/`, see below |

All of it runs in Blender 5 without opening a window:

```sh
b() { blender -b --factory-startup --python-exit-code 1 --python "$@"; }
```

A graphics card is used if there is one. The skies are heavy, so give those to the fastest computer you have. The city takes about half a minute on a laptop.

## The skies

Each one is rendered to a linear EXR and then developed into a WebP. The angles have to match `lon` and `lat` in `src/fall/scenes.ts`.

```sh
SEA="w=3000 h=2078 pano=1 clear=1 spp=64 bounces=24"

b blender/clouds.py -- models/clouds dawn.exr $SEA el=6.5 az=52 cam=7.5 size=15 gap=0 dens=2.4
b blender/clouds.py -- models/clouds sky.exr $SEA el=40 az=75 cam=30 size=17 gap=.34 dens=2.4 seed=3 depth=420
b blender/clouds.py -- models/clouds dusk.exr $SEA el=5 az=-24 cam=14 size=16 gap=.22 dens=2.2 seed=5 depth=320
b blender/clouds.py -- models/clouds dawn-veil.exr w=1000 h=692 pano=1 clear=1 spp=24 bounces=12 el=6.5 az=52 cam=7.5 size=15 gap=0 dens=2.4 front=34

b blender/grade.py -- dawn.exr ../public/fall/dawn.webp exp=1.5 alpha=1 soft=1.2 q=84
b blender/grade.py -- sky.exr ../public/fall/sky.webp exp=1.0 alpha=1 soft=1.2 q=84
b blender/grade.py -- dusk.exr ../public/fall/dusk.webp exp=1.7 alpha=1 soft=1.2 lr=.20 lg=.02 lb=.16 hr=1.12 hg=.84 hb=.74 sat=1.2 q=84
b blender/grade.py -- dawn-veil.exr ../public/fall/dawn-veil.webp mask=1 soft=1.5
```

The `-small` versions are the same with `w=1300 h=900 q=78`. The veil is only the clouds nearer than the letters. It hides their feet.

## The city

```sh
b blender/city.py -- models/city night.exr w=3120 h=2340 spp=128
b blender/grade.py -- night.exr ../public/fall/night.webp exp=1.4 alpha=1 q=84
b blender/grade.py -- night.exr ../public/fall/night-small.webp exp=1.4 alpha=1 w=1300 h=975 q=78
```

`models/city` has one folder for each model in "The city" and "The roof":

- From Sketchfab, the folder is the first eight characters of the id at the end of the link, with the download in it as `model.glb`. New York Apartment is `a6ea9f1b/model.glb`.
- From Poly Haven, the folder is the last part of the link, with the 1K glTF in it as it comes. `potted_plant_02/potted_plant_02.gltf`.

They were all made in daylight. `night()` in `city.py` finds the windows, by their material or by the colour they were painted, and decides who is home.

To look at part of it, add `persp=1 yaw=-20 pitch=6 fov=30 w=900 h=600 spp=24`.

## The clouds that go past, and the edge of the docs

These are rendered three times, lit from the side, by the sky and from behind, so that the page can mix the light itself and one picture does for every time of day.

```sh
for l in 1 2 3; do
  for v in 3 4 5 6; do b blender/clouds.py -- models/clouds loose$v$l.exr one=3 seed=$v lamp=$l w=640 h=420 spp=24 bounces=20 dens=2.6 clear=1 span=15; done
  b blender/clouds.py -- models/clouds bank$l.exr one=2 seed=4 lamp=$l w=1800 h=360 spp=24 bounces=20 dens=4 clear=1 span=40
done

b blender/lamps.py -- atlas puffs.png 448 256 loose3 loose4 loose5 loose6
b blender/lamps.py -- edge . bank
```

Then turn the PNGs into WebP: `puffs` at about 80, and the three `bank-*` at 60 with the alpha at 40. The banks are CSS masks, for the edge of the docs and of the playground there.

## The boxes and the parachute

```sh
b blender/boxes.py -- models/boxes/cardboard-boxes.glb models/boxes/army-parachute.glb ../public/fall pictures
```

That writes `boxes.bin`, and `box.png` and `chute.png` to turn into WebP at 80 and 60. It takes the handwriting off the cardboard and folds down the front of the open box. The stripes on the parachute are put on in `src/fall/boxes.ts`.

## The television

```sh
b blender/tv.py -- models/tv/Television_01/Television_01.gltf ../public/fall pictures
```

That writes `tv.bin`, and `tv.png` to turn into WebP at 84. There are two sets in it, `wide` and `tall`. The dial and the button are apart from both, so that the page can turn one and press the other. The sizes at the top of the second half (`wide` and `tall` in `tv.py`) are also in `makes` in `src/fall/television.ts` and in the `.tv` rules in `src/app/home.css`. If you move something, move it in all three.

`pack.py` is what `boxes.py` and `tv.py` share.

## The cat

```sh
b blender/cat_build.py -- models/toon-cat-free.glb build
b blender/cat_paint.py -- build ../public/fall cat-colours.blend
```

`cat-colours.blend` has the colours the cat has now. To try others, open it, change the swatches in the Material tab, save it, and paint again.

The coat, nose and ears come across. So does the inside of the mouth: `cat_build.py` marks which points are in there, so that the page can darken it as it opens, and moves the lips a little so that they shut. The eyes and eyelids are drawn by `src/fall/cat-model.ts`, so those colours have to be copied by hand. `blender/cat_colours.py` makes the file again from nothing.

The cat that falls while the page is loading is `far.webp`: twelve pictures of the finished cat, a whole turn, side by side. They were taken with the site's own code (`cat-model.ts` and `coat.ts`, in the light of the dawn sky), 128 pixels each, so if the coat changes a lot, take them again. `far-hat.webp` is the same twelve with the hat on.

## The hat

```sh
b blender/hat.py -- models/hat/santa-hat.glb ../public/fall
```

That writes `hat.bin`. It stands the hat between the ears, dyes it, and makes the tip longer. The places at the top of the script are in the space the cat was modelled in, so if the cat's head changes, those do too. The joints it puts down the middle of the tip are moved by `src/fall/hat.ts`.

## The sounds

```sh
sh sounds.sh ../public/sound
```

That fetches CC0 recordings from Freesound for the cat, the fall and the roof. It cuts two sounds from the flapping fabric and crossfades the ends of the wind and city recordings for looping. It needs `curl` and `ffmpeg`. If you change one, change its credit too.

## The letters

`letters.json` is the outlines of Bagel Fat One (SIL Open Font License), made with `glyphs.mjs`.
