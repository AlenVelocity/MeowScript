import { Packages } from "@/components/Packages";
import { Playground } from "@/components/Playground";
import { SiteHeader } from "@/components/SiteHeader";
import { TakeHome } from "@/components/TakeHome";
import { Words } from "@/components/Words";
import { examples } from "@/generated/examples";
import { stdlib } from "@/generated/stdlib";
import "./home.css";

export default function Home() {
  return (
    <>
      <SiteHeader />
      <main id="main" tabIndex={-1}>
        <Playground examples={examples} />
        <Words />
        <Packages packages={stdlib.packages} />
        <TakeHome version={stdlib.version} />
      </main>
    </>
  );
}
