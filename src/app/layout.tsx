import type { Metadata } from "next";
import { Archivo, JetBrains_Mono, Public_Sans } from "next/font/google";
import "./globals.css";
import { TopBar } from "@/components/TopBar";

/*
  Type roles:
    Archivo      — headings and stamps. A grotesque with officialdom in it.
    Public Sans  — body. Literally the typeface of government forms.
    JetBrains Mono — identifiers and the machine-readable zone.
*/
const archivo = Archivo({
  variable: "--font-archivo",
  subsets: ["latin"],
  weight: ["600", "700", "800"],
});

const publicSans = Public_Sans({
  variable: "--font-public-sans",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

const monoData = JetBrains_Mono({
  variable: "--font-mono-data",
  subsets: ["latin"],
  weight: ["400", "500", "700"],
});

export const metadata: Metadata = {
  title: "AI Passport — machine-readable consent for likeness",
  description:
    "A portable consent layer for images of people. The pixels carry a passport locator; the registry holds the rules; a Passport-aware AI checks before it acts.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${archivo.variable} ${publicSans.variable} ${monoData.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col">
        <TopBar />
        <main className="flex-1">{children}</main>
      </body>
    </html>
  );
}
