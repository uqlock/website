// The site is static: every page is built once, with the release and marketplace data
// read at build time (src/lib/site-data.mjs), so visitors' browsers ask nothing of
// GitHub or anyone else. No inline script or style is emitted (the pages' policy
// allows only files of the site itself); scripts/check.mjs checks the built pages.
// The documentation under /docs/ is built by Starlight (src/content/docs/docs/);
// src/integrations/docs-policy.mjs moves what Starlight writes inline into files.

import { readFileSync } from "node:fs";
import sitemap from "@astrojs/sitemap";
import starlight from "@astrojs/starlight";
import docsPolicy from "./src/integrations/docs-policy.mjs";
import { sidebar } from "./src/docs-sidebar.mjs";
import { defineConfig } from "astro/config";

const { siteUrl } = JSON.parse(readFileSync(new URL("./site.config.json", import.meta.url), "utf8"));

export default defineConfig({
  site: siteUrl,
  output: "static",
  trailingSlash: "always",
  build: { format: "directory", inlineStylesheets: "never" },
  // GSAP's licence forbids removing its notices: keep the @license comments in the bundle.
  vite: { build: { assetsInlineLimit: 0, rolldownOptions: { output: { comments: { legal: true } } } } },
  devToolbar: { enabled: false },
  // Starlight turns on Astro's link prefetching, whose script Astro then adds to every page
  // of the site; the pages load fast enough without it.
  prefetch: false,
  integrations: [
    sitemap({ filter: (page) => !/\/404\/?$/.test(page) }),
    starlight({
      title: "Nyzuri Browser docs",
      description: "How to use Nyzuri Browser, and how to build and publish plugins for it.",
      // The site's own 404 page stays the only one.
      disable404Route: true,
      favicon: "/brand/nyzuri-icon-dark.svg",
      // The fonts are preloaded, as on the other pages: found only through fonts.css,
      // they arrived after the first paint and their swap shifted the layout.
      head: [
        {
          tag: "link",
          attrs: {
            rel: "preload",
            href: "/fonts/familjen-grotesk-latin-wght.woff2",
            as: "font",
            type: "font/woff2",
            crossorigin: true,
          },
        },
        {
          tag: "link",
          attrs: {
            rel: "preload",
            href: "/fonts/ibm-plex-mono-latin-400.woff2",
            as: "font",
            type: "font/woff2",
            crossorigin: true,
          },
        },
        { tag: "link", attrs: { rel: "stylesheet", href: "/fonts/fonts.css" } },
      ],
      customCss: ["./src/styles/docs.css"],
      components: { SiteTitle: "./src/components/docs/SiteTitle.astro" },
      social: [{ icon: "github", label: "Source on GitHub", href: "https://github.com/uqlock/browser" }],
      expressiveCode: {
        themes: ["github-dark-default", "github-light-default"],
        styleOverrides: {
          borderRadius: "0.625rem",
          borderColor: "var(--nz-line)",
          codeBackground: "var(--nz-sunk)",
          codeFontFamily: "var(--docs-font-mono)",
          uiFontFamily: "var(--docs-font-text)",
          frames: {
            editorTabBarBackground: "var(--nz-raised)",
            editorActiveTabBackground: "var(--nz-sunk)",
            terminalTitlebarBackground: "var(--nz-raised)",
            terminalBackground: "var(--nz-sunk)",
            frameBoxShadowCssValue: "none",
          },
        },
      },
      sidebar,
    }),
    // After Starlight, so that it sees the pages as Starlight wrote them.
    docsPolicy(),
  ],
});
