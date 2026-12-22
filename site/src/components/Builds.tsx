"use client";

import { useEffect, useState } from "react";
import { guessBuild, type BuildId } from "@/lib/machine";
import { theSheet } from "@/sheet/engine";
import { Inked } from "@/sheet/Inked";

export interface Build {
  id: BuildId;
  chip: string;
  file: string;
  href: string;
}

export interface System {
  name: string;
  builds: Build[];
}

/** One row per system. The cat lies under the one this computer runs. */
export function Builds({ systems }: { systems: System[] }) {
  const [mine, setMine] = useState<BuildId | null>(null);
  useEffect(() => {
    let live = true;
    void guessBuild().then((id) => live && setMine(id));
    return () => {
      live = false;
    };
  }, []);
  // There is now somewhere for the cat to lie.
  useEffect(() => theSheet()?.relayout(), [mine]);

  return (
    <>
      {mine === "phone" && (
        <div className="builds-phone">
          <i className="spot" data-spot="loaf" />
          <p data-clear="14">There is no build for phones. These are for when you are back at a computer.</p>
        </div>
      )}
      <ul className="systems">
        {systems.map(({ name, builds }) => (
          <li key={name} data-mine={builds.some((build) => build.id === mine)}>
            <div className="system-name">
              <Inked as="h2" stretch="semi-condensed">
                {name}
              </Inked>
              {builds.some((build) => build.id === mine) && <i className="spot" data-spot="loaf" data-right />}
            </div>
            <ul className="builds" data-clear="14">
              {builds.map((build) => (
                <li key={build.id}>
                  <a href={build.href} data-mine={build.id === mine}>
                    <b>{build.chip}</b>
                    {build.id === mine && <span className="build-mine">fits this computer</span>}
                    <span className="build-file">{build.file}</span>
                  </a>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </>
  );
}
