"use client";

import Link from "next/link";
import { CommandLine } from "@/components/CommandLine";
import { SiteFooter } from "@/components/SiteFooter";
import { rumpCoat, tailCoat } from "./coats";
import { Fur } from "./Fur";
import { FurText } from "./FurText";

/** The end of the cat. `tail` means return, so that is what the tail does. */
export function TailEnd({ version }: { version: string }) {
  return (
    <section id="install" aria-labelledby="install-title" className="rump">
      <div className="rump-body">
        <Fur coat={rumpCoat} pettable />
        <div className="rump-text">
          <h2 id="install-title" className="fur-heading">
            <FurText>Take it home</FurText>
          </h2>
          <p>
            The cat on this page can&apos;t reach your files. The one you can download runs <code>.meow</code> files, has a REPL,
            and can read and write whatever you let it near.
          </p>
          <div className="rump-actions" data-no-pet>
            <Link href="/download" className="chunky">
              Download a cat
            </Link>
            <CommandLine
              code={`cargo install --git https://github.com/AlenVelocity/MeowScript --tag v${version} meowscript-cli`}
              label="Or build one with cargo:"
            />
          </div>
        </div>
      </div>
      <button type="button" className="tail" onClick={() => window.scrollTo({ top: 0 })} aria-label="tail: return to the top">
        <span className="tail-fur">
          <Fur coat={tailCoat} />
          <span className="tail-word" aria-hidden="true">
            <FurText color="#ffeccf">tail;</FurText>
          </span>
        </span>
        <span className="tail-hint" aria-hidden="true">
          returns to the top
        </span>
      </button>
      <SiteFooter />
    </section>
  );
}
