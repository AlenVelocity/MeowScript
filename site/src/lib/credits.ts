/** Who made what is in the sky, and what it all sounds like. One list, for the credits page and for anybody rebuilding the pictures from `art/`. */

export interface Work {
  name: string;
  href: string;
  by: string;
  who?: string;
  licence: keyof typeof licences;
}

export const licences = {
  "CC BY 4.0": "https://creativecommons.org/licenses/by/4.0/",
  CC0: "https://creativecommons.org/publicdomain/zero/1.0/",
  OFL: "https://openfontlicense.org",
};

const sketchfab = (name: string, slug: string, by: string, who: string): Work => ({
  name,
  href: `https://sketchfab.com/3d-models/${slug}`,
  by,
  who: `https://sketchfab.com/${who}`,
  licence: "CC BY 4.0",
});
const polyhaven = (id: string, by: string): Work => ({
  name: id.replace(/_\d+$/, "").replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase()),
  href: `https://polyhaven.com/a/${id}`,
  by,
  licence: "CC0",
});
const freesound = (name: string, id: number, by: string): Work => ({
  name,
  href: `https://freesound.org/s/${id}/`,
  by,
  who: `https://freesound.org/people/${encodeURIComponent(by)}/`,
  licence: "CC0",
});
const font = (name: string, by: string): Work => ({ name, href: `https://fonts.google.com/specimen/${name.replaceAll(" ", "+")}`, by, licence: "OFL" });

export const credits: { title: string; changed: string; works: Work[] }[] = [
  {
    title: "The cat",
    changed: "Smoothed out and repainted, then given whiskers, a mouth that opens, eyes that look at things, and a few ways to fall.",
    works: [sketchfab("Toon Cat FREE", "toon-cat-free-b2bd1ee7858444bda366110a2d960386", "Omabuarts Studio", "omabuarts")],
  },
  {
    title: "Its hat",
    changed: "Made small enough to go between two ears, dyed, and given a longer tip that flaps on the way down. It comes out in December and goes back after New Year's Day.",
    works: [sketchfab("SantaClausHat", "santaclaushat-d8d8fbb0db834cfbba56be4b2c41b38a", "ayumi ikeda", "rxf10240")],
  },
  {
    title: "Its voice",
    changed: "Seven recordings of real cats, cut down to the good part and played a little higher or lower each time.",
    works: [
      freesound("cat meow short", 412017, "skymary"),
      freesound("New Cat Meow 1", 479272, "steffcaffrey"),
      freesound("cat meow", 670693, "KarapcheevGerman"),
      freesound("Cat_Meow", 763906, "Countrygirls13"),
      freesound("catHisses1.wav", 146963, "Zabuhailo"),
      freesound("Cat purr", 656500, "druulian"),
      freesound("Pearl Sleepy snooring 3", 752418, "Sadiquecat"),
    ],
  },
  {
    title: "On the way down",
    changed: "The wind is from Perpignan and the traffic is from a roof in Toronto. Both go round and round. Two cuts of flapping fabric make the parachute snap open and flutter. The box, the switch and the dial are trimmed to a thump and two clicks.",
    works: [
      freesound("Perpignan outdoor wind - 2024 12 08", 773670, "Sadiquecat"),
      freesound("Fabric Flapping", 701647, "IENBA"),
      freesound("cardboardbox.wav", 95561, "j1987"),
      freesound("180912 Night city rumble quiet distant traffic roof urban residential TORONTO.flac", 572530, "TRP"),
      freesound("CRT TV Switches On", 693860, "Fission9"),
      freesound("Switch Klunk 1", 556633, "cookies+policy"),
    ],
  },
  {
    title: "The clouds",
    changed: "Roughened up, piled into whole skies, and lit from every side.",
    works: [
      sketchfab("Clouds model to blender", "clouds-model-to-blender-14b33cd015b048548670c7a696d71f1e", "gallanonim", "gallanonim"),
      sketchfab("Stylized clouds", "stylized-clouds-e326c36890364526910cba03c1393ebc", "lavakongen", "lavakongen"),
    ],
  },
  {
    title: "The boxes",
    changed: "Printed on, and one has been left open for the cat. The parachute used to be green. Now it is striped, which the army would not allow.",
    works: [
      sketchfab("Cardboard Boxes", "cardboard-boxes-b0e935d3008b4c2f866e1a8fffe2bc1f", "AbyssFoxDev", "AbyssFoxDev"),
      sketchfab("Army Parachute", "army-parachute-af52e08feebc4d94a244692212ac25bb", "amaraklov", "amaraklov"),
    ],
  },
  {
    title: "The television",
    changed: "Taken apart so that the dial turns, and given a bigger button. A second one was made taller, for phones.",
    works: [polyhaven("Television_01", "Gabriel Radić")],
  },
  {
    title: "The city",
    changed: "Stood in rows, painted for the night, and given people who are home.",
    works: [
      polyhaven("modular_urban_apartments_facade", "James Ray Cock"),
      polyhaven("modular_factory_facade", "James Ray Cock"),
      polyhaven("modular_fire_escape", "Juniix"),
      sketchfab("Square Truss Straight Segment 21", "square-truss-straight-segment-21-f43719b6267645a587a9d3959b5f2d2b", "akerStudio", "akerStudio"),
      sketchfab("New York Apartment", "new-york-apartment-a6ea9f1bba3d47febecba02e7c01ec0d", "SmolShadyStudios", "SmolShadyStudios"),
      sketchfab("Brick Apartment Block", "brick-apartment-block-ff25dd59f13040b59ef5034489ac66ca", "Ikarian", "shawnikaros"),
      sketchfab("New York building", "new-york-building-0ff23934346343838d56f76637a76cc7", "Harry van Alst", "HarryvanAlst"),
      sketchfab("Midwestern Apartment 1", "midwestern-apartment-1-0774fde532ee4b479f5dcca139b31abb", "hamma085", "hamma085"),
      sketchfab("Loring Medical Building", "loring-medical-building-9f4938b0477d4facbeea44a311f37a4f", "hamma085", "hamma085"),
      sketchfab("386 Wabasha Street North", "386-wabasha-street-north-44123441abb349ba9c1fb6cbdfc52f52", "hamma085", "hamma085"),
      sketchfab("City Building Downtown 03", "city-building-downtown-03-45579f49613f445f9df7043885c57740", "jimbogies", "jimbogies"),
      sketchfab("Whitehall Building", "whitehall-building-d0db0e12b3484594a1c9eb35186b7c0f", "novusod", "novusod"),
      sketchfab("New York Buildings", "new-york-buildings-98faceefdc154d60a2b8617ca5e182e7", "99.Miles", "99.Miles"),
      sketchfab("New York Buildings", "new-york-buildings-e7922fe0f7b14ed786f84529f9217dac", "sumitmangela", "sumitmangela"),
      sketchfab("Building - square - illuminated", "building-square-illuminated-0a32caef1dfe492294d9ccf81361b5e9", "MozillaHubs", "mozillareality"),
      sketchfab("city building", "city-building-f38a12b260c042c39b4906494be9c26e", "Griffin M", "GMmodels"),
      sketchfab("Water Tower", "water-tower-e5b70b26a4fc4c19a610497f6a925661", "an anonymous gothamite", "alshareef892007"),
      sketchfab("water tower", "water-tower-1c2f86dc8f794c85a91706d401d104db", "Lora", "Lora_o"),
      sketchfab("Aerial TV - Antennas - Tower TV", "aerial-tv-antennas-tower-tv-959d5351cb5843d3ad2b2c169da63b90", "arca_done", "arca_done"),
      sketchfab("Rusty House Satellite Dish", "rusty-house-satellite-dish-929f056abe02416da19d7b1aa805d235", "TomasKiniulis", "TomasKiniulis"),
    ],
  },
  {
    title: "The roof",
    changed: "These come from Poly Haven, which gives everything away and asks for nothing, not even this. The lanterns are lit.",
    works: [
      polyhaven("potted_plant_02", "Rico Cilliers"),
      polyhaven("potted_plant_04", "James Ray Cock"),
      polyhaven("wooden_lantern_01", "James Ray Cock"),
      { ...polyhaven("Lantern_01", "Rajil Jose Macatangay"), name: "Lantern" },
      polyhaven("outdoor_table_chair_set_01", "James Ray Cock"),
      polyhaven("plastic_crate_02", "Fabi_G"),
      polyhaven("exterior_aircon_unit", "Monsta3D"),
      polyhaven("modular_airduct_circular_01", "Riley Queen"),
      polyhaven("utility_box_02", "James Ray Cock"),
    ],
  },
  {
    title: "The letters",
    changed: "The big ones are Bagel Fat One, made thick. The rest is Onest, code is in Fira Code, and the television has VT323.",
    works: [font("Bagel Fat One", "Kyungwon Kim and JAMO"), font("Onest", "Dmitri Voloshin and Andrey Kudryavtsev"), font("Fira Code", "Nikita Prokopov and the Fira authors"), font("VT323", "Peter Hull")],
  },
];
