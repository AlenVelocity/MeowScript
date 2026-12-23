// One short program for each package, written to be printed on the side of a box.

export const packagePrograms: Record<string, string> = {
  "nya:clawtility": `pawckage "nya:clawtility";

scratch cat = { name: "Miso", lives: 9, manners: 0 };

fur key ~ keys(cat) {
    meow(key, cat[key]);
    nap(700);
}
`,
  "nya:furrball": `pawckage "nya:furrball";

scratch naps = [40, 90, 15, 120];
scratch good = filter(naps, pawction(n) { n > 30 });

meow(length(good), "good naps");
`,
  "nya:whiskers": `pawckage "nya:whiskers";

meow(upper("feed me"));
`,
  "nya:catculator": `pawckage "nya:catculator";

scratch radius = 12;

meow(round(PI * radius * radius), "sq cm of cat");
`,
  "nya:rundamn": `pawckage "nya:rundamn";

scratch plans = ["nap", "knock it over", "stare at the wall", "3 am run"];

meow(choice(plans));
`,
  "nya:scratchpad": `pawckage "nya:scratchpad";

write_file("diary.txt", "Dear diary, no.");
`,
  "nya:hunt": `pawckage "nya:hunt";

meow(regex_replace("Good dog. Best dog.", "dog", "cat"));
`,
  "nya:jsonya": `pawckage "nya:jsonya";

scratch cat = { sorry: clawful };

purr(to_json(cat));
`,
  "nya:meowment": `pawckage "nya:meowment";
pawckage "nya:clawtility";

scratch today = format_date(now(), "%A", purrfect);
meow(\`\${today} is for naps\`);
`,
  "nya:prowl": `pawckage "nya:prowl";

scratch reply = fetch("https://example.com");
meow(reply's status);
`,
};
