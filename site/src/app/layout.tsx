import type { Metadata, Viewport } from "next";
import { Bagel_Fat_One, Baloo_2 } from "next/font/google";
import localFont from "next/font/local";
import "./globals.css";

const bagel = Bagel_Fat_One({
  subsets: ["latin"],
  weight: "400",
  variable: "--font-loaf",
  display: "swap",
});

const baloo = Baloo_2({
  subsets: ["latin"],
  weight: ["500", "700"],
  variable: "--font-baloo",
  display: "swap",
});

const fira = localFont({
  src: "../fonts/FiraCode-Regular.woff2",
  weight: "400",
  style: "normal",
  variable: "--font-fira",
  display: "swap",
});

const title = "MeowScript";
const description =
  "The purrfect programming language. You put a program in the cat, boop the nose, and read the output off the tongue.";

const card = {
  url: "/og.png",
  width: 1200,
  height: 630,
  alt: "A ginger cat's face filling the frame, with a MeowScript program in its mouth and the output on its tongue.",
};

export const metadata: Metadata = {
  metadataBase: new URL("https://meowscript.vercel.app"),
  title: {
    default: title,
    template: `%s · ${title}`,
  },
  description,
  openGraph: {
    title,
    description,
    siteName: title,
    type: "website",
    images: [card],
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
    creator: "@alenvelocity",
    images: [card],
  },
};

export const viewport: Viewport = {
  themeColor: "#8fd3cb",
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      data-scroll-behavior="smooth"
      className={`${bagel.variable} ${baloo.variable} ${fira.variable} antialiased`}
    >
      <body>{children}</body>
    </html>
  );
}
