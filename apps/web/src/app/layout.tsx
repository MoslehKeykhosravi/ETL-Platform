import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'Meridian DataOps — Enterprise ETL & Data Integration Platform',
  description:
    'Enterprise multi-tenant ETL and data integration control plane built with Next.js App Router, PostgreSQL operational persistence, and decoupled Python data plane contracts.',
  openGraph: {
    title: 'Meridian DataOps — Enterprise ETL & Data Integration Platform',
    description:
      'Enterprise multi-tenant ETL and data integration control plane built with Next.js App Router, PostgreSQL operational persistence, and decoupled Python data plane contracts.',
    type: 'website',
  },
};

const THEME_INIT_SCRIPT = `
(function () {
  try {
    var storedTheme = localStorage.getItem('meridian-theme');
    var prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    if (storedTheme === 'dark' || (!storedTheme && prefersDark)) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    var storedLang = localStorage.getItem('meridian-lang');
    if (storedLang === 'fa') {
      document.documentElement.lang = 'fa';
      document.documentElement.dir = 'rtl';
    } else {
      document.documentElement.lang = 'en';
      document.documentElement.dir = 'ltr';
    }
  } catch (e) {}
})();
`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" dir="ltr" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Estedad:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased dark:bg-slate-950 dark:text-slate-100">
        {children}
      </body>
    </html>
  );
}
