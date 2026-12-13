import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'ShopPilot AI — Platform Super-Admin Console',
  description: 'SaaS governance, tenant management, system health, AI execution monitoring, and audit logs.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
