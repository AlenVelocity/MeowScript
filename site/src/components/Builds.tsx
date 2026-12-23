"use client";

import { useEffect, useState } from "react";
import { guessBuild, type BuildId } from "@/lib/machine";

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

/** Every build, with the one for this computer on top. */
export function Builds({ systems }: { systems: System[] }) {
  const [mine, setMine] = useState<BuildId | null | undefined>();
  useEffect(() => {
    let live = true;
    void guessBuild().then((id) => live && setMine(id));
    return () => {
      live = false;
    };
  }, []);

  const all = systems.flatMap((system) => system.builds.map((build) => ({ ...build, system: system.name })));
  const best = all.find((build) => build.id === mine);

  return (
    <div className="builds">
      <div className={mine === undefined ? "builds-mine builds-wait" : "builds-mine"}>
        {best ? (
          <>
            <a href={best.href} className="key key-big">
              Download for {best.system}
            </a>
            <p>
              {best.chip}, which looks like what you are using. <span className="build-file">{best.file}</span>
            </p>
          </>
        ) : (
          <p>{mine === "phone" ? "There is no build for phones. These are for when you are back at a computer." : "Pick the one for your computer."}</p>
        )}
      </div>
      <ul>
        {all.map((build) => (
          <li key={build.id}>
            <a href={build.href} aria-label={`${build.system}, ${build.chip}`}>
              <b>{build.system}</b> <span>{build.chip}</span>
              <span className="build-kind">{build.file.endsWith(".zip") ? ".zip" : ".tar.gz"}</span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
