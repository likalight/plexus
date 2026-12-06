import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Plexus",
  description: "A shared workspace where the whole product team ships changes with cloud agents. School project.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Apply the saved theme before first paint (per device; ignored if storage is unavailable). */}
        <script dangerouslySetInnerHTML={{ __html: `try{var t=localStorage.getItem("plexus-theme");if(t==="light"||(t==="system"&&matchMedia("(prefers-color-scheme: light)").matches))document.documentElement.dataset.theme="light"}catch(e){}` }} />
      </head>
      <body className="antialiased">{children}</body>
    </html>
  );
}
