import { Cat, describe, isCat, Mood, update } from "@cats";
import { wake } from "./cats";
import { yowl } from "./dogs";

const mia: Cat = { name: "Mia", lives: "nine" };
const tom = update(mia, { lives: 8, nam: "Tom" });
const cats = [mia, 1, "yarn"].filter(isCat).map((cat, i) => cat.toys.length + i);
cats.push(tom.name);
describe({ kind: "hungry" });
let later: string;
later.toUpperCase();
const mood: Mood = { kind: "asleep", since: 3 };
mood.wants;
