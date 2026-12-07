// The site is static: every page is built once, with the release and marketplace data
// read at build time (src/lib/site-data.mjs), so visitors' browsers ask nothing of
// GitHub or anyone else. No inline script or style is emitted (the pages' policy
// allows only files of the site itself); scripts/check.mjs checks the built pages.

import { readFileSync } from "node:fs";
import sitemap from "@astrojs/sitemap";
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
  integrations: [sitemap({ filter: (page) => !/\/404\/?$/.test(page) })],
});
