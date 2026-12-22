import type { Metadata } from "next";
import Link from "next/link";
import { Boxes, type Build } from "@/boxes/Boxes";
import { CommandLine } from "@/components/CommandLine";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { stdlib } from "@/generated/stdlib";
import "@/cat/body.css";
import "@/boxes/boxes.css";

export const metadata: Metadata = {
  title: "Download",
  description: "Prebuilt MeowScript binaries for Windows, macOS, and Linux, and how to build from source.",
};

const RELEASES = "https://github.com/AlenVelocity/MeowScript/releases";
const LATEST = `${RELEASES}/latest/download`;

const builds: Build[] = [
  { id: "windows" as const, os: "Windows", chip: "x64", file: "meowscript-x86_64-pc-windows-msvc.zip" },
  { id: "mac-arm" as const, os: "macOS", chip: "Apple silicon", file: "meowscript-aarch64-apple-darwin.tar.gz" },
  { id: "mac-intel" as const, os: "macOS", chip: "Intel", file: "meowscript-x86_64-apple-darwin.tar.gz" },
  { id: "linux" as const, os: "Linux", chip: "x64", file: "meowscript-x86_64-unknown-linux-gnu.tar.gz" },
  { id: "linux-arm" as const, os: "Linux", chip: "arm64", file: "meowscript-aarch64-unknown-linux-gnu.tar.gz" },
].map((build) => ({ ...build, href: `${LATEST}/${build.file}` }));

export default function DownloadPage() {
  const version = `v${stdlib.version}`;
  return (
    <div className="stockroom">
      <SiteHeader />
      <main id="main">
        <div className="stock-intro">
          <h1>Pick a box</h1>
          <p>
            The cat in the box runs <code>.meow</code> files, has a REPL, and can read and write files, which the playground
            can&apos;t. This is {version}. Every release, with checksums, is on the <a href={RELEASES}>releases page</a>.
          </p>
        </div>

        <Boxes builds={builds} />

        <div className="slips">
          <section className="slip" aria-labelledby="unpacking">
            <h2 id="unpacking">Unpacking</h2>
            <p>
              The archive holds the <code>meowscript</code> program, the README, and the example programs. Unpack it anywhere and
              either run it from that folder or put it on your PATH.
            </p>
            <CommandLine label="Run a file:" code="meowscript examples/hello.meow" />
            <CommandLine label="Or start the REPL. Type scram to leave:" code="meowscript" />
            <h3>If your computer is suspicious</h3>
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
          </section>
          <section className="slip" aria-labelledby="from-source">
            <h2 id="from-source">Build your own</h2>
            <p>With a Rust toolchain (1.88 or newer), cargo can build and install it:</p>
            <CommandLine
              code={`cargo install --git https://github.com/AlenVelocity/MeowScript --tag ${version} meowscript-cli`}
            />
            <p>
              The commands and the REPL are described at the end of the <Link href="/docs#the-command-line">reference</Link>.
            </p>
          </section>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
