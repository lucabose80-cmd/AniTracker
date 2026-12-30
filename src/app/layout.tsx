import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { AppChrome } from "@/components/layout/AppChrome";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "AniPulse",
  description: "Dein Tracker für Anime, Manga und Manhwa mit tiefgehenden Bewertungen.",
  manifest: "/manifest.json",
  icons: {
    icon: "/anipulse-192x192.png",
    apple: "/apple-touch-icon.png",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "AniPulse",
  },
};

export const viewport: Viewport = {
  themeColor: "#0f1115",
  viewportFit: "cover",
};

// Also marks the floating review window before first paint, because it must be see-through.
const accentInitScript = `(function(){if(location.pathname.indexOf('/review-overlay')===0){document.documentElement.dataset.reviewOverlay='';}try{var t=localStorage.getItem('anipulse_accent_theme');if(t==='blue'){document.documentElement.dataset.accent='blue';}}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="de"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased dark`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: accentInitScript }} />
      </head>
      <body className="min-h-full flex flex-col bg-app text-white overflow-x-hidden">
        <AppChrome>{children}</AppChrome>
      </body>
    </html>
  );
}
