import type { Metadata } from "next";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { CloudEdge } from "@/components/CloudEdge";
import { CodeBlock } from "@/components/CodeBlock";
import { Contents } from "@/components/Contents";
import { Dock } from "@/components/Dock";
import { SiteFooter } from "@/components/SiteFooter";
import { StdlibReference } from "@/components/StdlibReference";
import { stdlib } from "@/generated/stdlib";
import { outline, slug } from "@/lib/docs-outline";
import "@/app/docs/docs.css";

export const metadata: Metadata = {
  title: "Docs",
  description: "The MeowScript language reference: every keyword, operator, and nya: pawckage.",
};

function textOf(node: React.ReactNode): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node && typeof node === "object" && "props" in node) {
    return textOf((node as { props: { children?: React.ReactNode } }).props.children);
  }
  return "";
}

const components: Components = {
  h1: () => null,
  h2: () => null,
  h3: ({ children }) => <h3 id={slug(textOf(children))}>{children}</h3>,
  table: ({ children }) => (
    <div className="table-scroll">
      <table>{children}</table>
    </div>
  ),
  pre: ({ children }) => <>{children}</>,
  code: ({ className, children }) => {
    const text = textOf(children);
    const isBlock = text.includes("\n") || (className ?? "").startsWith("language-");
    if (!isBlock) return <code data-long={text.length > 28 || undefined}>{children}</code>;
    const lang = (className ?? "").replace("language-", "");
    return <CodeBlock code={text} plain={lang !== "meow"} tryIt={lang === "meow"} />;
  },
};

export default function DocsPage() {
  const source = readFileSync(join(process.cwd(), "content", "docs.md"), "utf8");
  const [opening, ...sections] = source.split(/^(?=## )/m);
  const render = (markdown: string) => (
    <Markdown remarkPlugins={[remarkGfm]} components={components}>
      {markdown}
    </Markdown>
  );

  return (
    <main id="main" tabIndex={-1} className="docs" data-act="beside" data-sheet>
      <CloudEdge />
      <h1>
        MeowScript <span>{stdlib.version}</span>
      </h1>
      <Contents sections={outline(source)} />
      <div className="docs-body">
        <div className="docs-text">{render(opening)}</div>
        {sections.map((markdown) => {
          const title = /^## (.+)/.exec(markdown)?.[1].replace(/[`*]/g, "").trim() ?? "";
          return (
            <section key={title} className="docs-text">
              <h2 id={slug(title)}>{title}</h2>
              {render(markdown)}
            </section>
          );
        })}
        <section className="docs-text">
          <h2 id="standard-library">Standard library</h2>
          <StdlibReference />
        </section>
        <SiteFooter />
      </div>
      <Dock />
    </main>
  );
}
