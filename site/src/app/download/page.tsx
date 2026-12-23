import type { Metadata } from "next";
import Link from "next/link";
import { Builds, type System } from "@/components/Builds";
import { CommandLine } from "@/components/CommandLine";
import { SiteFooter } from "@/components/SiteFooter";
import { stdlib } from "@/generated/stdlib";
import type { BuildId } from "@/lib/machine";
import "./download.css";

export const metadata: Metadata = {
  title: "Download",
  description: "Prebuilt MeowScript binaries for Windows, macOS, and Linux, and how to build from source.",
};

const RELEASES = "https://github.com/AlenVelocity/MeowScript/releases";
const LATEST = `${RELEASES}/latest/download`;

const build = (id: BuildId, chip: string, file: string) => ({ id, chip, file, href: `${LATEST}/${file}` });

const systems: System[] = [
  { name: "Windows", builds: [build("windows", "x64", "meowscript-x86_64-pc-windows-msvc.zip")] },
  {
    name: "macOS",
    builds: [
      build("mac-arm", "Apple silicon", "meowscript-aarch64-apple-darwin.tar.gz"),
      build("mac-intel", "Intel", "meowscript-x86_64-apple-darwin.tar.gz"),
    ],
  },
  {
    name: "Linux",
    builds: [
      build("linux", "x64", "meowscript-x86_64-unknown-linux-gnu.tar.gz"),
      build("linux-arm", "arm64", "meowscript-aarch64-unknown-linux-gnu.tar.gz"),
    ],
  },
];

export default function DownloadPage() {
  const version = `v${stdlib.version}`;
  return (
    <main id="main" tabIndex={-1} className="download" data-rest="night" data-sign="Download">
      <h1 className="sign">Download</h1>
      <section data-box="builds" aria-label="Builds" data-ledge>
        <div className="label">
          <p>
            Runs <code>.meow</code> files, has a REPL, and can read and write files, which the playground can&apos;t. This is{" "}
            {version}. Every release, with checksums, is on the <a href={RELEASES}>releases page</a>.
          </p>
          <Builds systems={systems} />
        </div>
      </section>
      <section data-box="unpacking" aria-labelledby="unpacking">
        <div className="label">
          <h2 id="unpacking">Unpacking</h2>
          <p>
            The archive holds the <code>meowscript</code> program, the README, and the example programs. Unpack it anywhere and
            either run it from that folder or put it on your PATH.
          </p>
          <CommandLine label="Run a file:" code="meowscript examples/hello.meow" />
          <CommandLine label="Or start the REPL. Type scram to leave:" code="meowscript" />
        </div>
      </section>
      <section data-box="warnings" aria-labelledby="warnings">
        <div className="label">
          <h2 id="warnings">If your computer is suspicious</h2>
          <dl>
            <dt>Windows</dt>
            <dd>
              It may say the publisher is unknown, because the binary is not signed. Choose <em>More info</em>, then{" "}
              <em>Run anyway</em>.
            </dd>
            <dt>macOS</dt>
            <dd>
              It blocks unsigned downloads until you clear the quarantine flag. Run this once, or right-click the file and
              choose Open.
              <CommandLine code="xattr -d com.apple.quarantine ./meowscript" />
            </dd>
            <dt>Linux</dt>
            <dd>Nothing extra. The tarball keeps the executable bit.</dd>
          </dl>
        </div>
      </section>
      <section data-box="from-source" aria-labelledby="from-source">
        <div className="label">
          <h2 id="from-source">Build your own</h2>
          <p>With a Rust toolchain (1.88 or newer), cargo can build and install it:</p>
          <CommandLine code={`cargo install --git https://github.com/AlenVelocity/MeowScript --tag ${version} meowscript-cli`} />
          <p>
            The commands and the REPL are described at the end of the <Link href="/docs#the-command-line">reference</Link>.
          </p>
        </div>
      </section>
      <SiteFooter afloat />
    </main>
  );
}
