import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import { Inked } from "@/sheet/Inked";
import "./lost.css";

export const metadata: Metadata = {
  title: "Not found",
};

export default function NotFound() {
  return (
    <div className="lost">
      <SiteHeader />
      <main id="main" tabIndex={-1}>
        <Inked fit className="lost-number">404</Inked>
        <div className="lost-text" data-clear="16">
          <h1>The cat is lying on this page</h1>
          <p>Nobody has seen what is under it. It may be nothing.</p>
          <Link href="/" className="button">
            Back to the start
          </Link>
        </div>
        <i className="spot lost-spot" data-spot="loaf" />
      </main>
    </div>
  );
}
