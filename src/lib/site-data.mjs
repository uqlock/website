// The data every page is built from, read once per build and shared by all pages
// (GitHub allows 60 unauthenticated API requests an hour; GITHUB_TOKEN raises that).
// A failure to read or verify the data fails the build: no page is built on data that
// is missing or did not pass its checks.
//
// SITE_DATA_FIXTURE names a JSON file to build from instead; only the tests set it
// (test/site.test.mjs), and the build says so on stderr.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fetchData } from "../../scripts/data.mjs";
import config from "../../site.config.json";

let loading;

// Packages and images by SHA-256, kept between builds so that each is downloaded from
// the marketplace's releases once, not on every build (scripts/data.mjs, cachedFile).
// node_modules/.astro is the folder Cloudflare Pages' build cache keeps for Astro;
// SITE_CACHE_DIR names another.
// Astro builds from the project's folder (npm run build), and bundles this module
// elsewhere, so the folder is found from the working directory.
const CACHE_DIR = process.env.SITE_CACHE_DIR || path.join(process.cwd(), "node_modules", ".astro", "uqlock-site");

function fixture(path) {
  console.warn(`warning: building from the fixture ${path}, not from GitHub`);
  const data = JSON.parse(readFileSync(path, "utf8"));
  // Images are base64 in the fixture: the icon, and each cover and screenshot file by width.
  const files = (byWidth) => Object.fromEntries(Object.entries(byWidth).map(([w, b64]) => [w, Buffer.from(b64, "base64")]));
  for (const plugin of data.marketplace?.plugins ?? []) {
    plugin.icon = plugin.icon ? Buffer.from(plugin.icon, "base64") : null;
    plugin.versions ??= [];
    plugin.cover = plugin.cover ? { ...plugin.cover, files: files(plugin.cover.files) } : null;
    plugin.screenshots = (plugin.screenshots ?? []).map((shot) => ({ ...shot, files: files(shot.files) }));
  }
  return data;
}

/** The site's data: `{ builtAt, releases, marketplace }` as `fetchData` returns it. */
export function siteData() {
  loading ??= process.env.SITE_DATA_FIXTURE
    ? Promise.resolve(fixture(process.env.SITE_DATA_FIXTURE))
    : fetchData(config, { token: process.env.GITHUB_TOKEN, cacheDir: CACHE_DIR }).then((data) => {
        const plugins = data.marketplace ? `${data.marketplace.plugins.length} plugins` : "no marketplace index yet";
        const files = data.marketplace ? `; packages and images: ${data.marketplace.downloaded} downloaded, ${data.marketplace.cached} from the cache in ${CACHE_DIR}` : "";
        console.log(`site data: ${data.releases.length} releases, ${plugins}${files}`);
        return data;
      });
  return loading;
}

/** The site's settings from site.config.json. */
export const site = config;

/** The browser's repository on GitHub, and a file in it on its default branch. */
export const REPO = `https://github.com/${config.browserRepo}`;
export const doc = (path) => `${REPO}/blob/main/${path}`;
