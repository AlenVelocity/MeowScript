import { stdlib } from "@/generated/stdlib";

export interface Part {
  id: string;
  title: string;
}

export interface Section extends Part {
  parts: Part[];
}

export function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

/** The headings of docs.md, followed by the ones StdlibReference adds. */
export function outline(markdown: string): Section[] {
  const sections: Section[] = [];
  let fenced = false;
  for (const line of markdown.split("\n")) {
    if (line.startsWith("```")) fenced = !fenced;
    const heading = fenced ? null : /^(##|###) (.+)$/.exec(line);
    if (!heading) continue;
    const title = heading[2].replace(/[`*]/g, "").trim();
    const entry = { id: slug(title), title };
    if (heading[1] === "##") sections.push({ ...entry, parts: [] });
    else sections.at(-1)?.parts.push(entry);
  }
  sections.push({
    id: "standard-library",
    title: "Standard library",
    parts: [
      { id: "always-available", title: "Always available" },
      ...stdlib.packages.map((pkg) => ({ id: pkg.name.replace(":", "-"), title: pkg.name })),
    ],
  });
  return sections;
}
