import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { SatOn } from "@/lost/SatOn";
import "@/cat/body.css";
import "@/lost/lost.css";

export const metadata: Metadata = {
  title: "Not found",
};

export default function NotFound() {
  return (
    <div className="lost">
      <SiteHeader />
      <main id="main">
        <div className="lost-text">
          <h1>The cat is on this page</h1>
          <p>Nobody has seen what is at this address, because of the cat. It may be nothing.</p>
          <Link href="/" className="chunky">
            Back to the playground
          </Link>
        </div>
        <SatOn />
      </main>
      <SiteFooter />
    </div>
  );
}
