import type { Metadata, Viewport } from 'next';
import { Bitter, Fira_Sans } from 'next/font/google';
import type { ReactNode } from 'react';
import './globals.css';

// next/font self-hosts these at build time, so the running app makes no requests to Google.
const fira = Fira_Sans({ subsets: ['latin'], weight: ['400', '500', '600', '700'], variable: '--font-fira', display: 'swap' });
const bitter = Bitter({ subsets: ['latin'], weight: ['600', '700'], variable: '--font-bitter', display: 'swap' });

export const metadata: Metadata = {
  title: 'Ask an Advisor',
  description: 'Degree-audit-aware advising assistant for Northeastern undergraduates (unofficial student prototype).',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#1a1c20' },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${fira.variable} ${bitter.variable}`}>
      <body>{children}</body>
    </html>
  );
}
