import type { Metadata, Viewport } from "next";
import { Geist_Mono, Instrument_Sans, Newsreader } from "next/font/google";
import Script from "next/script";
import ClientLayout from "./ClientLayout";
import "./globals.css";
import QueryProvider from "./context/QueryProvider";

const newsreader = Newsreader({
  variable: "--font-newsreader",
  subsets: ["latin"],
  weight: ["400", "500"],
  display: "swap",
});
const instrumentSans = Instrument_Sans({
  variable: "--font-instrument",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
});
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"], display: "swap" });

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f7f8" },
    { media: "(prefers-color-scheme: dark)", color: "#0c0c0e" },
  ],
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};


export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_URL || "https://revize-in.vercel.app"),
  title: {
    template: "%s | Revize",
    default: "Revize",
  },
  description: "Course notes, previous-year papers, syllabi, and tutorial sheets for engineering students.",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Revize",
  },
  formatDetection: {
    telephone: false,
  },
  openGraph: {
    type: "website",
    siteName: "Revize",
    locale: "en_IN",
    images: [
      {
        url: "/mascot/revize-icon-512.svg",
        width: 512,
        height: 512,
        alt: "Revize",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Revize",
    description: "Course notes, previous-year papers, syllabi, and tutorial sheets for engineering students.",
    images: ["/mascot/revize-icon-512.svg"],
  },
  icons: {
    icon: "/mascot/revize-logo.svg",
    apple: "/mascot/revize-icon-192.svg",
  },
};


export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning className={`${newsreader.variable} ${instrumentSans.variable} ${geistMono.variable} bg-background`}>
      <head>
        <Script id="theme-init" strategy="beforeInteractive">
          {`
            try {
              if (localStorage.getItem('theme') === 'dark' || (!localStorage.getItem('theme') && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
                document.documentElement.classList.add('dark');
              } else {
                document.documentElement.classList.remove('dark');
              }
            } catch (_) {}
          `}
        </Script>
      </head>
      <body suppressHydrationWarning className="flex min-h-screen flex-col font-sans antialiased">

        <QueryProvider>
          <ClientLayout>
            {children}
          </ClientLayout>
        </QueryProvider>
      </body>
    </html>
  );
}