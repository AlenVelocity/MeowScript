import type { Metadata } from "next";
import Link from "next/link";
import "./lost.css";

export const metadata: Metadata = { title: "Not found" };

export default function NotFound() {
  return (
    <main id="main" tabIndex={-1} className="lost" data-act="lost">
      {/* The cat is the zero. */}
      <i data-zero />
      <h1>There is nothing up here</h1>
      <p>You have gone past the page, and the sky, and the cat is not coming down on its own.</p>
      <Link href="/" className="key key-big">
        Back down to MeowScript
      </Link>
    </main>
  );
}
