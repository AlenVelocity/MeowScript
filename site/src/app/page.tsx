import Link from "next/link";
import { LetGo } from "@/components/LetGo";
import { SiteFooter } from "@/components/SiteFooter";
import { Television } from "@/components/Television";
import "./home.css";

/** Words a person would use, and what a cat makes of them. The program on the television has all of them in it. */
const words = [
  { was: "if", is: "purrhaps" },
  { was: "while", is: "furrever" },
  { was: "true", is: "purrfect" },
  { was: "break", is: "hiss" },
];

/** A few of the packages. The docs have the rest. */
const packages = [
  { name: "jsonya", what: "JSON" },
  { name: "prowl", what: "HTTP" },
  { name: "furrball", what: "arrays" },
  { name: "meowment", what: "dates" },
  { name: "hunt", what: "patterns" },
];

export default function Home() {
  return (
    <main id="main" tabIndex={-1} className="fall" data-act="trip">
      <section className="dawn" data-scene="dawn">
        <h1 className="sign">
          <span>Meow</span>
          <span>Script</span>
        </h1>
        <LetGo />
      </section>
      <section className="words" data-scene="sky" aria-label="The words">
        <dl>
          {words.map(({ was, is }) => (
            <div key={is} data-word={is} data-was={was}>
              <dt>{was}</dt>
              <dd>{is}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="packages" data-scene="dusk" aria-label="Pawckages">
        <ul>
          {packages.map(({ name, what }) => (
            <li key={name}>
              <Link href={`/docs#nya-${name}`} className="crate" data-crate data-long={name.length > 6 || undefined}>
                <small>pawckage</small>
                <b>nya:{name}</b>
                <span>{what}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <section className="night" data-scene="night" aria-labelledby="install">
        <span id="playground" />
        <div className="roof" data-roof>
          <h2 id="install" className="sign">
            Take it home
          </h2>
          <Television />
          <div className="lands" data-lands>
            <div className="free" data-home>
              <p>
                Free to a<br />
                good home
              </p>
              <Link href="/download" className="stamp" data-block>
                Download
              </Link>
            </div>
          </div>
          <SiteFooter />
        </div>
      </section>
    </main>
  );
}
