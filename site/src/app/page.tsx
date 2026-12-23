import { Packages } from "@/components/Packages";
import { TakeHome } from "@/components/TakeHome";
import { Words } from "@/components/Words";
import { stdlib } from "@/generated/stdlib";
import "./home.css";

export default function Home() {
  return (
    <main id="main" tabIndex={-1} className="fall">
      <section className="dawn" data-scene="dawn">
        <h1 className="sr-only">MeowScript</h1>
        <i data-perch="title" data-heading="-0.6" data-tilt="0.6" data-roll="0.2" />
        <p className="dawn-says">
          <span data-written="shy">
            <span>A programming language for cats.</span>
          </span>{" "}
          <span data-written="shy">
            <span>It always lands on its feet.</span>
          </span>
        </p>
      </section>
      <Words />
      <Packages packages={stdlib.packages} />
      <TakeHome version={stdlib.version} />
    </main>
  );
}
