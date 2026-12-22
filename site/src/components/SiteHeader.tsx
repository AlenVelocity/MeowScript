"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { SoundToggle } from "./SoundToggle";

export function SiteHeader() {
  const path = usePathname();
  const here = (page: string) => (path === page ? "page" : undefined);
  return (
    <header className="site-header">
      <a href="#main" className="skip-link">
        Skip to the content
      </a>
      <Link href="/" className="site-name" data-clear="10">
        MeowScript
      </Link>
      <nav aria-label="Site" data-clear="10">
        <Link href="/docs" aria-current={here("/docs")}>
          Docs
        </Link>
        <Link href="/download" aria-current={here("/download")}>
          Download
        </Link>
        <a href="https://github.com/AlenVelocity/MeowScript" className="site-source">
          GitHub
        </a>
        <SoundToggle />
      </nav>
    </header>
  );
}
