import Link from "next/link";

export function SiteFooter({ credits = true }: { credits?: boolean }) {
  return (
    <footer className="site-footer">
      <p>
        Made by <a href="https://twitter.com/Alenvelocity">Alen</a>, with help from a cat. The interpreter is written in Rust and
        runs in your browser as WebAssembly. <a href="https://github.com/AlenVelocity/MeowScript">The source is on GitHub.</a>
      </p>
      {credits && (
        <p>
          Other people made the cat, the sounds, the clouds, the boxes, the television and the city. <Link href="/credits">Here is who.</Link>
        </p>
      )}
    </footer>
  );
}
