import Link from "next/link";
import type { PackageDoc } from "@/generated/stdlib";
import { packagePrograms } from "@/lib/package-programs";
import { FeedButton } from "./FeedButton";

/** The packages, coming down by parachute. What each one is for is on the label, and so is what its program prints. */
export function Packages({ packages }: { packages: PackageDoc[] }) {
  return (
    <section className="packages" data-scene="dusk" aria-labelledby="packages">
      <div className="intro">
        <h2 id="packages" className="intro-title" data-letters="Pawckages" data-stop>
          Pawckages
        </h2>
        <div className="intro-says" data-written>
          <p>All of these are built in. Name one at the top of your program and its pawctions are yours.</p>
        </div>
      </div>
      <div className="packages-ride">
        <i data-perch="ride" data-pose="sit" data-heading="-0.35" data-tilt="0" data-roll="0" data-follow="1" />
      </div>
      <ul>
        {packages.map((pkg, i) => (
          <li key={pkg.name} className="package" data-side={i % 2 ? "right" : "left"}>
            <div className="package-box" data-box={pkg.name} data-asks>
              <div className="label">
                <h3>
                  <Link href={`/docs#${pkg.name.replace(":", "-")}`}>{pkg.name}</Link>
                </h3>
                <div className="label-says">
                  <p>{pkg.doc.split("`").map((part, j) => (j % 2 ? <code key={j}>{part}</code> : part))}</p>
                  <p className="label-names">
                    {pkg.functions.slice(0, 6).map((f) => (
                      <code key={f.name}>{f.name}</code>
                    ))}
                    {pkg.functions.length > 6 && <span>and {pkg.functions.length - 6} more</span>}
                  </p>
                  <p className="label-print" data-print aria-hidden />
                </div>
                {packagePrograms[pkg.name] && (
                  <FeedButton code={packagePrograms[pkg.name]} className="key label-run">
                    Run<span className="sr-only"> an example of {pkg.name}</span>
                  </FeedButton>
                )}
              </div>
            </div>
            {i % 2 === 1 && i < packages.length - 1 && (
              <i data-perch="ride" data-pose="sit" data-heading={i % 4 === 1 ? 0.4 : -0.35} data-tilt="0" data-roll="0" data-follow="1" />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
