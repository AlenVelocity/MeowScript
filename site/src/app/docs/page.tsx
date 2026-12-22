import type { Metadata } from "next";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { CodeBlock } from "@/components/CodeBlock";
import { Contents } from "@/components/Contents";
import { DocsHeading } from "@/components/DocsHeading";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { StdlibReference } from "@/components/StdlibReference";
import { stdlib } from "@/generated/stdlib";
import { outline, slug } from "@/lib/docs-outline";
import "./docs.css";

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
    if (!isBlock) return <code>{children}</code>;
    const lang = (className ?? "").replace("language-", "");
    return <CodeBlock code={text} plain={lang !== "meow" && lang !== ""} tryIt={lang === "meow"} />;
  },
};

export default function DocsPage() {
  const source = readFileSync(join(process.cwd(), "content", "docs.md"), "utf8");
  // Each section is laid out on its own, so that its heading can sit on open sheet.
  const [opening, ...sections] = source.split(/^(?=## )/m);
  const render = (markdown: string) => (
    <Markdown remarkPlugins={[remarkGfm]} components={components}>
      {markdown}
    </Markdown>
  );

  return (
    <>
      <SiteHeader />
      <div className="docs">
        <Contents sections={outline(source)} />
        <main id="main" tabIndex={-1}>
          <h1 className="sr-only">MeowScript {stdlib.version} reference</h1>
          <div className="docs-text docs-opening" data-clear="20">
            {render(opening)}
          </div>
          {sections.map((markdown) => {
            const title = /^## (.+)/.exec(markdown)?.[1].replace(/[`*]/g, "").trim() ?? "";
            return (
              <section key={title}>
                <DocsHeading id={slug(title)}>{title}</DocsHeading>
                <div className="docs-text" data-clear="20">
                  {render(markdown)}
                </div>
              </section>
            );
          })}
          <section>
            <DocsHeading id="standard-library">Standard library</DocsHeading>
            <div className="docs-text" data-clear="20">
              <StdlibReference />
            </div>
          </section>
        </main>
        <i className="spot docs-roam" data-roam />
      </div>
      <div className="end" data-hem>
        <SiteFooter />
      </div>
    </>
  );
}
