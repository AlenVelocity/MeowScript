import Link from "next/link";

/** `afloat` is for when it is in the sky, where it has to have a cloud of its own to be written on. */
export function SiteFooter({ afloat = false, credits = true }: { afloat?: boolean; credits?: boolean }) {
  return (
    <footer className="site-footer" data-written={afloat || undefined}>
      <div>
        <p>
          Made by <a href="https://twitter.com/Alenvelocity">Alen</a>, with help from a cat. The interpreter is written in Rust
          and runs in your browser as WebAssembly. <a href="https://github.com/AlenVelocity/MeowScript">The source is on GitHub.</a>
        </p>
        {credits && (
          <p>
            Other people made the cat, the clouds, the boxes and the city. <Link href="/credits">Here is who.</Link>
          </p>
        )}
      </div>
    </footer>
  );
}
