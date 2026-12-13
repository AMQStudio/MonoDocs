import { defineI18nUI } from "fumadocs-ui/i18n";
import { i18n } from "@/lib/i18n";

export const i18nUI = defineI18nUI(i18n, {
  en: {
    displayName: "English",
    search: "Search",
    searchNoResult: "No results found",
    toc: "On this page",
    tocNoHeadings: "No headings",
    lastUpdate: "Last updated on",
    chooseLanguage: "Language",
    nextPage: "Next",
    previousPage: "Previous",
    chooseTheme: "Theme",
    editOnGithub: "Edit on GitHub",
  },
  id: {
    displayName: "Bahasa Indonesia",
    search: "Cari",
    searchNoResult: "Tidak ada hasil ditemukan",
    toc: "Di halaman ini",
    tocNoHeadings: "Tidak ada tajuk",
    lastUpdate: "Terakhir diperbarui pada",
    chooseLanguage: "Bahasa",
    nextPage: "Berikutnya",
    previousPage: "Sebelumnya",
    chooseTheme: "Tema",
    editOnGithub: "Edit di GitHub",
  },
});
