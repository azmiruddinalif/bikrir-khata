import type { Metadata, Viewport } from 'next';
import { Anek_Bangla, Inter } from 'next/font/google';
import './globals.css';

// Inter for the interface; Anek Bangla draws any Bangla the user types (product names, addresses).
const inter = Inter({ subsets: ['latin'], display: 'swap', variable: '--font-ui' });
const bangla = Anek_Bangla({ subsets: ['bengali'], display: 'swap', variable: '--font-bangla' });

export const metadata: Metadata = {
  title: 'Bikrir Khata — Daily sales ledger',
  description: 'Every day’s sales, in one place.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#0F6B5C',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${bangla.variable}`}>
      <body>{children}</body>
    </html>
  );
}
