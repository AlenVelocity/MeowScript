"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSound } from "@/lib/voice";
import { Icon } from "./Icon";

export function SiteHeader() {
  const path = usePathname();
  const [sound, setSound] = useSound();
  const here = (page: string) => (path === page ? "page" : undefined);
  return (
    <header className="site-header">
      <a href="#main" className="skip-link">
        Skip to the content
      </a>
      <Link href="/" className="site-name">
        MeowScript
      </Link>
      <nav aria-label="Site">
        <Link href="/#playground" className="site-try">
          <span>Try&nbsp;</span>code
        </Link>
        <Link href="/docs" aria-current={here("/docs")}>
          Docs
        </Link>
        <Link href="/download" aria-current={here("/download")}>
          Download
        </Link>
        <a href="https://github.com/AlenVelocity/MeowScript" className="site-source">
          GitHub
        </a>
        <button type="button" aria-pressed={sound} aria-label="Sound" onClick={() => setSound(!sound)}>
          <Icon name={sound ? "sound" : "mute"} />
        </button>
      </nav>
    </header>
  );
}
