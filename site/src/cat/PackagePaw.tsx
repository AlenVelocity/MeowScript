"use client";

import Link from "next/link";
import { useState } from "react";
import type { PackageDoc } from "@/generated/stdlib";
import { pawCoat } from "./coats";
import { Fur } from "./Fur";
import { FurText } from "./FurText";
import { voice } from "./voice";

const short = (name: string) => name.replace(/^nya:/, "");

/** One toe per built-in pawckage, however many there are. The big pad lists what is inside. */
export function PackagePaw({ packages }: { packages: PackageDoc[] }) {
  const [open, setOpen] = useState(packages[0].name);
  const pkg = packages.find((p) => p.name === open) ?? packages[0];
  const names = [...pkg.functions.map((f) => f.name), ...pkg.constants.map((c) => c.name)];
  const middle = (packages.length - 1) / 2;

  return (
    <section id="packages" aria-labelledby="packages-title" className="paw-section">
      <Fur coat={pawCoat} pettable />
      <div className="paw-intro">
        <h2 id="packages-title" className="fur-heading">
          <FurText>Pawckages</FurText>
        </h2>
        <p>
          The cat grows a toe for every built-in library. Press one to see what it does, then write{" "}
          <code>pawckage &quot;{pkg.name}&quot;;</code> to use it.
        </p>
      </div>
      <div className="paw">
        <div role="group" aria-label="Pawckages" className="toes">
          {packages.map((p, i) => {
            const off = middle === 0 ? 0 : (i - middle) / middle;
            return (
              <button
                key={p.name}
                type="button"
                aria-pressed={p.name === open}
                aria-controls="paw-pad"
                className="toe"
                data-coat="toe"
                data-no-pet
                style={{ "--drop": Math.abs(off) ** 1.7, "--turn": `${off * 15}deg` } as React.CSSProperties}
                onClick={() => {
                  setOpen(p.name);
                  voice.slap();
                }}
              >
                <svg className="claw" viewBox="0 0 40 60" aria-hidden="true">
                  <path d="M6 60C4 34 12 14 26 2 30 22 34 42 32 60Z" fill="#fffaf0" stroke="#2b130c" strokeWidth="5" strokeLinejoin="round" />
                </svg>
                <span className="bean">
                  <span>{short(p.name)}</span>
                </span>
              </button>
            );
          })}
        </div>
        <div id="paw-pad" className="pad" data-coat="pad" data-no-pet aria-live="polite">
          <h3>{pkg.name}</h3>
          <p>{pkg.doc}</p>
          <p className="pad-names">
            {names.map((name, i) => (
              <span key={name}>
                <code>{name}</code>
                {i < names.length - 1 && " "}
              </span>
            ))}
          </p>
          <Link href={`/docs#${pkg.name.replace(":", "-")}`}>What each one does</Link>
        </div>
      </div>
    </section>
  );
}
