import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";
import { i18n } from "@/lib/i18n";

export function baseOptions(locale: string): BaseLayoutProps {
  const isId = locale === "id";
  const prefix = isId ? "/id" : "";
  return {
    i18n,
    nav: {
      title: (
        <span className="inline-flex items-center gap-2 font-semibold tracking-tight">
          <img
            src="/brand/harness-lockup-flat-on-light.svg"
            alt="MonoHarness"
            className="h-5 w-auto dark:hidden"
          />
          <img
            src="/brand/harness-lockup-flat-on-dark.svg"
            alt="MonoHarness"
            className="hidden h-5 w-auto dark:block"
          />
          <span className="text-xs font-medium text-fd-muted-foreground">
            Docs
          </span>
        </span>
      ),
      url: prefix || "/",
    },
    links: [
      {
        text: isId ? "Panduan Pengguna" : "User Guide",
        url: `${prefix}/docs/user/01-getting-started`,
      },
      {
        text: isId ? "Developer & Arsitektur" : "Developer",
        url: `${prefix}/docs/dev/01-architecture`,
      },
      {
        text: "File Atlas",
        url: `${prefix}/docs/dev/file-atlas`,
      },
    ],
  };
}
