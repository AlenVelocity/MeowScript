import Link from "next/link";
import { SoundToggle } from "./SoundToggle";

const links = [
  { href: "/docs", label: "Docs" },
  { href: "/download", label: "Download" },
];

/** On the home page the name is on the cat's forehead, so the links sit between its ears instead. */
export function SiteHeader({ home = false }: { home?: boolean }) {
  return (
    <header className={home ? "site-header site-header-home" : "site-header"}>
      <a href="#main" className="skip-link">
        Skip to the content
      </a>
      {!home && (
        <Link href="/" className="site-name">
          MeowScript
        </Link>
      )}
      <nav aria-label="Site">
        {links.map((link) => (
          <Link key={link.href} href={link.href}>
            {link.label}
          </Link>
        ))}
        <a href="https://github.com/AlenVelocity/MeowScript">GitHub</a>
        <SoundToggle />
      </nav>
    </header>
  );
}
