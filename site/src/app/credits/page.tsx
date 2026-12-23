import type { Metadata } from "next";
import { CloudEdge } from "@/components/CloudEdge";
import { SiteFooter } from "@/components/SiteFooter";
import { credits, licences } from "@/lib/credits";
import "@/app/docs/docs.css";

export const metadata: Metadata = {
  title: "Credits",
  description: "Who made the cat, the clouds, the boxes and the city on the MeowScript site.",
};

export default function CreditsPage() {
  return (
    <main id="main" tabIndex={-1} className="docs credits" data-descent>
      <CloudEdge />
      <h1>Credits</h1>
      <div className="docs-body">
        <div className="docs-text">
          <p>
            Everything in the sky here was modelled by other people, who then put it online for anyone to use. This is who
            they are, and what has been done to their work since.
          </p>
        </div>
        {credits.map(({ title, changed, works }) => (
          <section key={title} className="docs-text">
            <h2>{title}</h2>
            <p>{changed}</p>
            <ul className="works">
              {works.map(({ name, href, by, who, licence }) => (
                <li key={href}>
                  <a href={href}>{name}</a>
                  <span>{who ? <a href={who}>{by}</a> : by}</span>
                  <a href={licences[licence]}>{licence}</a>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <SiteFooter credits={false} />
      </div>
      <i data-perch="title" className="docs-perch" />
    </main>
  );
}
