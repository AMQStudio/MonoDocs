import Link from "next/link";

export default async function HomePage({
  params,
}: {
  params: Promise<{ lang: string }>;
}) {
  const { lang } = await params;
  const isId = lang === "id";
  const prefix = isId ? "/id" : "";

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-6 py-16">
      <div className="mb-8 flex items-center gap-4">
        <img
          src="/brand/harness-lockup-gradient-on-light.svg"
          alt="MonoHarness"
          className="h-10 w-auto dark:hidden"
        />
        <img
          src="/brand/harness-lockup-gradient-on-dark.svg"
          alt="MonoHarness"
          className="hidden h-10 w-auto dark:block"
        />
      </div>

      <h1 className="mb-4 text-4xl font-bold tracking-tight sm:text-5xl">
        {isId
          ? "Dokumentasi Resmi MonoHarness"
          : "MonoHarness Official Documentation"}
      </h1>

      <p className="mb-10 max-w-2xl text-lg text-fd-muted-foreground">
        {isId
          ? "Panduan pengguna, arsitektur Hourglass Stack, referensi crate Rust, spesifikasi OpenSpec, dan antarmuka AI-native untuk MonoHarness v0.1.0."
          : "Bilingual user guides, Hourglass Stack architecture, Rust crate internals, OpenSpec registry, and AI-native documentation endpoints for MonoHarness v0.1.0."}
      </p>

      <div className="grid gap-4 sm:grid-cols-3">
        <Link
          href={`${prefix}/docs/user/01-getting-started`}
          className="rounded-xl border border-fd-border bg-fd-card p-6 transition hover:border-fd-primary"
        >
          <h2 className="mb-2 text-lg font-semibold">
            {isId ? "Panduan Pengguna" : "User Guide"}
          </h2>
          <p className="text-sm text-fd-muted-foreground">
            {isId
              ? "Instalasi, TUI, kanal pesan, penyedia model, Valve & RBAC, serta referensi CLI."
              : "Installation, TUI, messaging channels, model providers, Valve & RBAC, and full CLI reference."}
          </p>
        </Link>

        <Link
          href={`${prefix}/docs/dev/01-architecture`}
          className="rounded-xl border border-fd-border bg-fd-card p-6 transition hover:border-fd-primary"
        >
          <h2 className="mb-2 text-lg font-semibold">
            {isId ? "Developer & Arsitektur" : "Developer & Architecture"}
          </h2>
          <p className="text-sm text-fd-muted-foreground">
            {isId
              ? "15 Invarian, Waist-1/Waist-2, arsitektur memori, Multi-Soul, 10 crate, dan Lab."
              : "15 Invariants, Waist-1/Waist-2, memory architecture, Multi-Soul, 10 crates, and Lab."}
          </p>
        </Link>

        <Link
          href={`${prefix}/docs/dev/file-atlas`}
          className="rounded-xl border border-fd-border bg-fd-card p-6 transition hover:border-fd-primary"
        >
          <h2 className="mb-2 text-lg font-semibold">File Atlas</h2>
          <p className="text-sm text-fd-muted-foreground">
            {isId
              ? "Indeks terverifikasi 100% file terlacak, simbol Rust, dan pemetaan domain."
              : "Auto-synced 100% index of eligible tracked files, Rust pub symbols, and domain mapping."}
          </p>
        </Link>
      </div>

      <div className="mt-10 rounded-xl border border-fd-border bg-fd-secondary/40 p-5 text-sm">
        <p className="mb-2 font-medium">
          {isId ? "Endpoint AI-Native & Mesin" : "AI-Native & Machine Endpoints"}
        </p>
        <div className="flex flex-wrap gap-3 font-mono text-xs text-fd-muted-foreground">
          <Link href="/llms.txt" className="underline hover:text-fd-foreground">
            /llms.txt
          </Link>
          <Link
            href="/llms-full.txt"
            className="underline hover:text-fd-foreground"
          >
            /llms-full.txt
          </Link>
          <span>/mcp</span>
          <Link
            href="/manifest.json"
            className="underline hover:text-fd-foreground"
          >
            /manifest.json
          </Link>
          <Link
            href="/architecture.json"
            className="underline hover:text-fd-foreground"
          >
            /architecture.json
          </Link>
          <Link
            href="/file-map.json"
            className="underline hover:text-fd-foreground"
          >
            /file-map.json
          </Link>
        </div>
      </div>
    </main>
  );
}
