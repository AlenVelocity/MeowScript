import type { Metadata, Viewport } from "next";
import { Archivo, Fira_Code } from "next/font/google";
import { Sheet } from "@/sheet/Sheet";
import "./globals.css";

const archivo = Archivo({
  subsets: ["latin"],
  axes: ["wdth"],
  variable: "--font-archivo",
  display: "swap",
});

const fira = Fira_Code({
  subsets: ["latin"],
  variable: "--font-fira",
  display: "swap",
});

const title = "MeowScript";
const description = "A programming language for cats. It runs in your browser. There is one under this page.";

const card = {
  url: "/og.png",
  width: 1200,
  height: 630,
  alt: "The word MeowScript drawn in thin parallel lines, with the shape of a cat pushing them up from underneath.",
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
  themeColor: "#f4f4f0",
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-scroll-behavior="smooth" className={`${archivo.variable} ${fira.variable} antialiased`}>
      <body>
        <Sheet />
        {children}
      </body>
    </html>
  );
}
