import { words } from "@/lib/words";
import { FeedButton } from "./FeedButton";
import { HighlightedCode } from "./HighlightedCode";

/** How many words go past before the cat changes sides, and what it is up to meanwhile. */
const groups = [
  { size: 3, pose: "loll", roll: 2.7, heading: -0.5, tilt: 0.1 },
  { size: 3, pose: "reach", roll: 0.1, heading: 0.9, tilt: 0.35 },
  { size: 4, pose: "spread", roll: -0.4, heading: -0.2, tilt: -0.5 },
  { size: 4, pose: "tuck", roll: 1.2, heading: 0.6, tilt: 0.2 },
  { size: 4, pose: "loll", roll: 3.3, heading: 0.4, tilt: -0.2 },
  { size: 4, pose: "spread", roll: 0.5, heading: -0.6, tilt: 0.3 },
] as const;

const sides = groups.map((group, g) => {
  const from = groups.slice(0, g).reduce((sum, { size }) => sum + size, 0);
  return { ...group, words: words.slice(from, g === groups.length - 1 ? undefined : from + group.size) };
});

/** The vocabulary, falling past one word at a time. Each word is also what its program prints. */
export function Words() {
  return (
    <section className="words" data-scene="sky" aria-labelledby="words">
      <div className="intro">
        <h2 id="words" className="intro-title" data-letters="Cat to human" data-stop>
          Cat to human
        </h2>
        <div className="intro-says" data-written>
          <p>Most of it is JavaScript, except the parts a cat would say differently. Every word here runs.</p>
        </div>
      </div>
      {sides.map((group, g) => (
        <div key={g} className="words-group" data-side={g % 2 ? "right" : "left"}>
          <i data-perch="beside" data-pose={group.pose} data-roll={group.roll} data-heading={group.heading} data-tilt={group.tilt} />
          {group.words.map((word) => (
            <article key={word.cat} className="word" data-asks>
              <h3>
                <span className="word-cat" data-letters={word.cat}>
                  {word.cat}
                </span>
              </h3>
              <div className="word-says" data-written>
                <div className="word-slip">
                  <p>
                    <b>{word.human}</b> {word.does}
                  </p>
                  <pre>
                    <HighlightedCode code={word.example} />
                  </pre>
                  <FeedButton code={word.program} className="key word-run">
                    Run<span className="sr-only"> an example of {word.cat}</span>
                  </FeedButton>
                </div>
              </div>
            </article>
          ))}
        </div>
      ))}
    </section>
  );
}
