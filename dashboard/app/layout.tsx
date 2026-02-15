import type { Metadata } from "next";
import { Inter, Space_Mono, Archivo_Black } from "next/font/google";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const spaceMono = Space_Mono({
  subsets: ["latin"],
  weight: ["400", "700"],
  variable: "--font-space-mono"
});
const archivoBlack = Archivo_Black({
  subsets: ["latin"],
  weight: "400",
  variable: "--font-archivo"
});

export const metadata: Metadata = {
  title: "POLYMARKET // Y O L O",
  description: "Brutalist Trading Terminal for Alpha Seekers",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`${inter.variable} ${spaceMono.variable} ${archivoBlack.variable}`}>{children}</body>
    </html>
  );
}
