import Link from "next/link";
import { CommandLine } from "@/components/CommandLine";
import { SiteFooter } from "@/components/SiteFooter";
import { Inked } from "@/sheet/Inked";
import { Tail } from "@/sheet/Tail";

/** The last of the sheet, and what is sticking out from under it. */
export function TakeHome({ version }: { version: string }) {
  return (
    <>
      <section id="install" aria-labelledby="install-title" className="take-home">
        <Inked as="h2" id="install-title" className="title title-tall" most={2}>
          Take it home
        </Inked>
        <div className="take-home-text" data-clear="20">
          <p>
            The one on this page can&apos;t reach your files. The one you can download runs <code>.meow</code> files, has a REPL,
            and can read and write whatever you let it near.
          </p>
          <Link href="/download" className="button">
            Download
          </Link>
          <CommandLine
            code={`cargo install --git https://github.com/AlenVelocity/MeowScript --tag v${version} meowscript-cli`}
            label="Or build it with cargo:"
          />
        </div>
        <i className="spot hem-spot" data-spot="loaf" data-hang data-right />
      </section>
      <div className="under" data-hem>
        <Tail />
        <SiteFooter />
      </div>
    </>
  );
}
