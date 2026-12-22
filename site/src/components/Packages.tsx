import Link from "next/link";
import type { PackageDoc } from "@/generated/stdlib";
import { Inked } from "@/sheet/Inked";

export function Packages({ packages }: { packages: PackageDoc[] }) {
  return (
    <section id="packages" aria-labelledby="packages-title" className="packages">
      <Inked as="h2" id="packages-title" className="title">
        Pawckages
      </Inked>
      <i className="spot packages-spot" data-spot="curl" />
      <div className="packages-list" data-clear="20">
        <p>Everything here is built in. Name one at the top of your program and its pawctions are yours.</p>
        <dl>
          {packages.map((pkg) => (
            <div key={pkg.name}>
              <dt>
                <Link href={`/docs#${pkg.name.replace(":", "-")}`}>{pkg.name}</Link>
              </dt>
              <dd>{pkg.doc}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
