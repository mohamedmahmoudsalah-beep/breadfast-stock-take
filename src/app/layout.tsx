import type { Metadata, Viewport } from 'next';
import './globals.css';
import { AuthProvider } from '@/components/AuthProvider';
import { PrefsProvider } from '@/components/Prefs';
import { SyncProvider } from '@/components/SyncProvider';
import { PersonProvider } from '@/components/PersonProvider';
import { PwaRegister } from '@/components/PwaRegister';

export const metadata: Metadata = {
  title: 'جرد بريد فاست',
  description: 'Breadfast Stock Take',
  manifest: '/manifest.webmanifest',
  icons: { icon: '/icon-192.png', apple: '/icon-192.png' },
  appleWebApp: { capable: true, title: 'جرد بريد فاست', statusBarStyle: 'black-translucent' },
};

export const viewport: Viewport = {
  themeColor: '#AA0082',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap" rel="stylesheet" />
      </head>
      <body>
        <PrefsProvider>
          <AuthProvider>
            <SyncProvider>
              <PersonProvider>{children}</PersonProvider>
            </SyncProvider>
          </AuthProvider>
        </PrefsProvider>
        <PwaRegister />
      </body>
    </html>
  );
}
