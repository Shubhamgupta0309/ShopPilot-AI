import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'StyleKart — Contemporary Apparel | Powered by ShopPilot AI',
  description: 'Modern clothing & essentials storefront backed by ShopPilot AI multi-tenant APIs.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
