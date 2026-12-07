// Builds the site into dist/: reads the release and marketplace data now (GITHUB_TOKEN
// raises the API's rate limit; CI passes it), renders the pages and copies the static
// files. Any failure to read the data stops the build: a page is never built on
// missing or unchecked data.

import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchData } from "./data.mjs";
import { render } from "./pages.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "dist");

const config = JSON.parse(await readFile(path.join(root, "site.config.json"), "utf8"));
const data = await fetchData(config, { token: process.env.GITHUB_TOKEN });

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(path.join(root, "site"), out, { recursive: true });
for (const [file, html] of render(data)) {
  await writeFile(path.join(out, file), html);
}
// The data the pages were built from, for anyone who wants it as JSON.
await writeFile(path.join(out, "data.json"), `${JSON.stringify(data, null, 2)}\n`);
// Cloudflare Pages reads _headers: the same policy as the pages' meta element, sent
// as headers too, and no framing.
await writeFile(
  path.join(out, "_headers"),
  `/*
  Content-Security-Policy: default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
`,
);

const plugins = data.marketplace ? `${data.marketplace.plugins.length} plugins` : "no marketplace index yet";
console.log(`built ${out}: ${data.releases.length} releases, ${plugins}`);
