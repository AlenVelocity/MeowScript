import Link from "next/link";
import { CommandLine } from "./CommandLine";
import { SiteFooter } from "./SiteFooter";

/** The ground, more or less. The sign across the street has the heading on it. */
export function TakeHome({ version }: { version: string }) {
  return (
    <section className="night" data-scene="night" aria-labelledby="install">
      <div className="night-end" data-ground data-stop="end">
        <h2 id="install" className="sign">
          Take it home
        </h2>
        <div className="home-box" data-box="home" data-ledge>
          <div className="label">
            <p>
              The one on this page can&apos;t reach your files. The one you can download runs <code>.meow</code> files, has a REPL,
              and can read and write whatever you let it near.
            </p>
            <Link href="/download" className="key key-big">
              Download
            </Link>
            <CommandLine
              code={`cargo install --git https://github.com/AlenVelocity/MeowScript --tag v${version} meowscript-cli`}
              label="Or build it with cargo:"
            />
          </div>
        </div>
        <SiteFooter afloat />
      </div>
    </section>
  );
}
