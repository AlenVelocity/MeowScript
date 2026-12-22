import type { Metadata } from "next";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { CodeBlock } from "@/components/CodeBlock";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { StdlibReference } from "@/components/StdlibReference";
import { stdlib } from "@/generated/stdlib";
import { outline, slug } from "@/lib/docs-outline";
import { Patient } from "@/xray/Patient";
import { Spine } from "@/xray/Spine";
import { Swallowed } from "@/xray/Swallowed";
import "@/xray/xray.css";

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

export default function DocsPage() {
  const source = readFileSync(join(process.cwd(), "content", "docs.md"), "utf8");

  return (
    <div className="xray">
      <SiteHeader />
      <Patient />
      <div className="film">
        <p className="film-label">
          Patient: MeowScript {stdlib.version}
          <br />
          Complaint: swallowed a language
        </p>
        <div className="film-columns">
          <Spine sections={outline(source)} />
          <main id="main" className="docs">
            <Markdown
              remarkPlugins={[remarkGfm]}
              components={{
                h2: ({ children }) => {
                  const id = slug(textOf(children));
                  return (
                    <h2 id={id}>
                      <Swallowed section={id} />
                      {children}
                    </h2>
                  );
                },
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
              }}
            >
              {source}
            </Markdown>
            <StdlibReference />
          </main>
        </div>
        <SiteFooter />
      </div>
    </div>
  );
}
