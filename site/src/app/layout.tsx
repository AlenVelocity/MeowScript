import type { Metadata, Viewport } from "next";
import { Anton, Figtree, Fira_Code } from "next/font/google";
import { Dock } from "@/components/Dock";
import { SiteHeader } from "@/components/SiteHeader";
import { Sky } from "@/components/Sky";
import "./globals.css";

const anton = Anton({ subsets: ["latin"], weight: "400", variable: "--font-anton", display: "swap" });
const figtree = Figtree({ subsets: ["latin"], variable: "--font-figtree", display: "swap" });
const fira = Fira_Code({ subsets: ["latin"], variable: "--font-fira", display: "swap" });

const title = "MeowScript";
const description = "A programming language for cats. It always lands on its feet. Runs in your browser.";

const card = {
  url: "/og.jpg",
  width: 1200,
  height: 630,
  alt: "A grey and white cat falling, legs out, past the word MeowScript standing in the clouds at sunrise.",
};

export const metadata: Metadata = {
  metadataBase: new URL("https://meowscript.vercel.app"),
  title: { default: title, template: `%s · ${title}` },
  description,
  openGraph: { title, description, siteName: title, type: "website", images: [card] },
  twitter: { card: "summary_large_image", title, description, creator: "@alenvelocity", images: [card] },
};

export const viewport: Viewport = {
  themeColor: "#164f9c",
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-scroll-behavior="smooth" className={`${anton.variable} ${figtree.variable} ${fira.variable} antialiased`}>
      <body>
        <SiteHeader />
        <Sky />
        <Dock />
        {children}
      </body>
    </html>
  );
}
