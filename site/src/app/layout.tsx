import type { Metadata, Viewport } from "next";
import { Bagel_Fat_One, Fira_Code, Onest } from "next/font/google";
import { SiteHeader } from "@/components/SiteHeader";
import { Sky } from "@/components/Sky";
import { dress } from "@/lib/season";
import "./globals.css";

const bagel = Bagel_Fat_One({ subsets: ["latin"], weight: "400", variable: "--font-bagel", display: "swap" });
const onest = Onest({ subsets: ["latin"], variable: "--font-onest", display: "swap" });
// Nothing at the top of a page is in this one.
const fira = Fira_Code({ subsets: ["latin"], variable: "--font-fira", display: "swap", preload: false });

const title = "MeowScript";
const description = "A programming language for cats. Runs in your browser.";

const card = {
  url: "/og.jpg",
  width: 1200,
  height: 630,
  alt: "A grey and white cat falling, legs out, over the word MeowScript standing in the clouds at sunrise.",
};

export const metadata: Metadata = {
  metadataBase: new URL("https://meowscript.vercel.app"),
  title: { default: title, template: `%s · ${title}` },
  description,
  openGraph: { title, description, siteName: title, type: "website", images: [card] },
  twitter: { card: "summary_large_image", title, description, creator: "@alenvelocity", images: [card] },
};

export const viewport: Viewport = {
  themeColor: "#345ca2",
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning data-scroll-behavior="smooth" className={`${bagel.variable} ${onest.variable} ${fira.variable} antialiased`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: dress }} />
      </head>
      <body>
        <SiteHeader />
        <Sky />
        {children}
      </body>
    </html>
  );
}
