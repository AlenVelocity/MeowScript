import { Belly } from "@/cat/Belly";
import "@/cat/body.css";
import { Face } from "@/cat/Face";
import { PackagePaw } from "@/cat/PackagePaw";
import { TailEnd } from "@/cat/TailEnd";
import { CheatSheet } from "@/components/CheatSheet";
import { SiteHeader } from "@/components/SiteHeader";
import { examples } from "@/generated/examples";
import { stdlib } from "@/generated/stdlib";

// The page is one cat, from its ears to its tail.
export default function Home() {
  return (
    <>
      <SiteHeader home />
      <main id="main" className="cat">
        <Face examples={examples} />
        <CheatSheet />
        <Belly />
        <PackagePaw packages={stdlib.packages} />
        <TailEnd version={stdlib.version} />
      </main>
    </>
  );
}
