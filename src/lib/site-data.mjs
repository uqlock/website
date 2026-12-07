// The data every page is built from, read once per build and shared by all pages
// (GitHub allows 60 unauthenticated API requests an hour; GITHUB_TOKEN raises that).
// A failure to read or verify the data fails the build: no page is built on data that
// is missing or did not pass its checks.
//
// SITE_DATA_FIXTURE names a JSON file to build from instead; only the tests set it
// (test/site.test.mjs), and the build says so on stderr.

import { readFileSync } from "node:fs";
import { fetchData } from "../../scripts/data.mjs";
import config from "../../site.config.json";

let loading;

function fixture(path) {
  console.warn(`warning: building from the fixture ${path}, not from GitHub`);
  const data = JSON.parse(readFileSync(path, "utf8"));
  for (const plugin of data.marketplace?.plugins ?? []) {
    plugin.icon = plugin.icon ? Buffer.from(plugin.icon, "base64") : null;
  }
  return data;
}

/** The site's data: `{ builtAt, releases, marketplace }` as `fetchData` returns it. */
export function siteData() {
  loading ??= process.env.SITE_DATA_FIXTURE
    ? Promise.resolve(fixture(process.env.SITE_DATA_FIXTURE))
    : fetchData(config, { token: process.env.GITHUB_TOKEN }).then((data) => {
        const plugins = data.marketplace ? `${data.marketplace.plugins.length} plugins` : "no marketplace index yet";
        console.log(`site data: ${data.releases.length} releases, ${plugins}`);
        return data;
      });
  return loading;
}

/** The site's settings from site.config.json. */
export const site = config;

/** The browser's repository on GitHub, and a file in it on its default branch. */
export const REPO = `https://github.com/${config.browserRepo}`;
export const doc = (path) => `${REPO}/blob/main/${path}`;
