import type { Metadata } from "next";
import type { ReactNode } from "react";
import { RootProvider } from "fumadocs-ui/provider/next";
import { i18nUI } from "@/lib/i18n-ui";

export const metadata: Metadata = {
  title: {
    template: "%s | MonoDocs",
    default: "MonoDocs — MonoHarness Documentation",
  },
  description:
    "Official bilingual user, developer, architecture, and AI-native documentation for MonoHarness.",
};

export default async function LangLayout({
  params,
  children,
}: {
  params: Promise<{ lang: string }>;
  children: ReactNode;
}) {
  const { lang } = await params;

  return (
    <html lang={lang} suppressHydrationWarning>
      <body className="flex min-h-screen flex-col">
        <RootProvider i18n={i18nUI.provider(lang)}>{children}</RootProvider>
      </body>
    </html>
  );
}
