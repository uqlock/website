// Builds the Astro site from fixture data (SITE_DATA_FIXTURE, no network) and checks what
// the pages say: text from releases and the index is escaped, and a missing index or
// release is said plainly rather than filled in.

import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, test } from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { fingerprint } from "../src/lib/format.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Inside the project (node_modules is ignored by Git): Astro moves built assets into the
// output folder with rename(), which fails across file systems (/tmp is often another).
await mkdir(path.join(root, "node_modules", ".cache"), { recursive: true });
const scratch = await mkdtemp(path.join(root, "node_modules", ".cache", "site-test-"));
after(() => rm(scratch, { recursive: true, force: true }));

const RELEASE = {
  tag: "v0.1.0-alpha.1",
  name: "Nyzuri Browser 0.1.0-alpha.1",
  url: "https://github.com/uqlock/browser/releases/tag/v0.1.0-alpha.1",
  prerelease: true,
  published: "2026-12-07T07:59:36Z",
  assets: [
    { name: "nyzuri-browser-0.1.0-alpha.1-x86_64.AppImage", url: "https://github.com/uqlock/browser/releases/download/v0.1.0-alpha.1/a.AppImage", size: 218927261, downloads: 3 },
    { name: "SHA256SUMS", url: "https://github.com/uqlock/browser/releases/download/v0.1.0-alpha.1/SHA256SUMS", size: 433, downloads: 1 },
  ],
};

const PLUGIN = {
  id: "com.example.hostile",
  name: "<script>alert(1)</script>",
  description: '"><img src=x onerror=alert(1)> P&Q',
  publisher: "P&Q <b>Ltd</b>",
  version: "1.0.0",
  key: "ab".repeat(32),
  sha256: "cd".repeat(32),
  size: 1234,
  homepage: "https://github.com/example/hostile",
  capabilities: { required: ["omnibox.keyword"], optional: ["net:api.example.org", "made.up"] },
  icon: null,
  package: "https://github.com/uqlock/registry/releases/download/com.example.hostile-1.0.0/com.example.hostile-1.0.0.nlplugin",
  downloads: 2,
  contributes: ["omnibox"],
  usage: { keyword: "hostile", prefix: null, themes: 0 },
  versions: [{ version: "1.0.0", published: "2026-12-07T10:00:00Z", downloads: 2 }],
  cover: null,
  screenshots: [],
};

/** A WebP of `width` by `height`, base64, as the fixture carries image files. */
async function webp(width, height) {
  const bytes = await sharp({ create: { width, height, channels: 3, background: "#3f66ae" } }).webp().toBuffer();
  return bytes.toString("base64");
}

let builds = 0;
/** Builds the site from `data` into a fresh folder and returns a reader of its files. */
async function site(data) {
  const dir = path.join(scratch, `build-${++builds}`);
  const fixture = path.join(scratch, `data-${builds}.json`);
  await writeFile(fixture, JSON.stringify(data));
  // Each build in a process of its own: the data is read once per process.
  const run = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", `import { build } from "astro"; await build({ root: ${JSON.stringify(root)}, outDir: ${JSON.stringify(dir)}, logLevel: "error" });`],
    { cwd: root, env: { ...process.env, SITE_DATA_FIXTURE: fixture, ASTRO_TELEMETRY_DISABLED: "1" }, encoding: "utf8" },
  );
  assert.equal(run.status, 0, `the build failed:\n${run.stderr}`);
  const files = (await readdir(dir, { recursive: true })).map((f) => f.split(path.sep).join("/"));
  return { files, read: (file) => readFile(path.join(dir, file), "utf8") };
}

test("text from releases and the index is escaped in every page", async () => {
  const built = await site({
    builtAt: "2026-12-07T12:00:00Z",
    releases: [{ ...RELEASE, name: "<b>bold</b>" }],
    marketplace: { name: "Official", generated: "2026-12-07T10:00:00Z", packages: "github-releases", plugins: [PLUGIN] },
  });
  for (const file of ["marketplace/index.html", "marketplace/com.example.hostile/index.html", "marketplace/com.example.hostile/versions/index.html", "marketplace/com.example.hostile/permissions/index.html", `marketplace/publishers/${PLUGIN.key}/index.html`, "index.html"]) {
    // Inside a quoted attribute "<" is text; only quotes would end it, and they are escaped.
    const html = (await built.read(file)).replace(/="[^"]*"/g, '=""');
    assert.ok(!html.includes("<script>alert"), `${file} carries the plugin's name as markup`);
    assert.ok(!html.includes("<img src=x"), `${file} carries the description as markup`);
    assert.ok(!html.includes("<b>Ltd</b>"), `${file} carries the publisher as markup`);
  }
  const page = await built.read("marketplace/com.example.hostile/index.html");
  const permissions = await built.read("marketplace/com.example.hostile/permissions/index.html");
  assert.ok(page.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(page.includes("P&amp;Q &lt;b&gt;Ltd&lt;/b&gt;"));
  // the catalog's words for a known capability, the raw name and no words for an unknown one
  assert.ok(permissions.includes("What you type in the address bar after its keyword or prefix, nothing else"));
  assert.ok(permissions.includes("HTTPS to api.example.org only"));
  assert.match(permissions, /Ungraded<\/span><span>made\.up<code class="cap__name">made\.up<\/code><span class="cap__opt">Optional, asked later<\/span><\/span><\/li>/);
  assert.ok(page.includes(PLUGIN.package));
  // the publisher's page: the stated name as text, and the key's fingerprint as the browser shows it
  const publisher = await built.read(`marketplace/publishers/${PLUGIN.key}/index.html`);
  assert.ok(!publisher.replace(/="[^"]*"/g, '=""').includes("<b>Ltd</b>"), "the publisher page carries the publisher as markup");
  assert.ok(publisher.includes("P&amp;Q &lt;b&gt;Ltd&lt;/b&gt;"));
  assert.ok(publisher.includes(fingerprint(PLUGIN.key)));
  assert.ok(page.includes(fingerprint(PLUGIN.key)));
  // no icon in the package: no icon file and no image pointing at one
  assert.ok(!built.files.includes("marketplace/com.example.hostile/icon.png"));
  assert.ok(!page.includes("/marketplace/com.example.hostile/icon.png"));
});

test("without an index the marketplace page says so and lists no plugin", async () => {
  const built = await site({ builtAt: "2026-12-07T12:00:00Z", releases: [RELEASE], marketplace: null });
  const html = await built.read("marketplace/index.html");
  assert.match(html, /No marketplace index is published yet/);
  assert.doesNotMatch(html, /class="pcard"/);
  assert.deepEqual(built.files.filter((f) => /^marketplace\/[^/]+\/index\.html$/.test(f)), []);
});

test("every page renders without releases, and the download page says there is none", async () => {
  const built = await site({ builtAt: "2026-12-07T12:00:00Z", releases: [], marketplace: null });
  for (const file of ["index.html", "download/index.html", "marketplace/index.html", "developers/index.html", "404.html", "robots.txt", "data.json"]) {
    assert.ok(built.files.includes(file), `${file} was not built`);
  }
  const download = await built.read("download/index.html");
  assert.match(download, /No release is published yet/);
  assert.doesNotMatch(download, /class="file"/);
  const home = await built.read("index.html");
  assert.doesNotMatch(home, /softwareVersion/);
});

test("the download page lists each file of the newest release with its size and downloads", async () => {
  const older = { ...RELEASE, tag: "v0.0.9", published: "2026-11-01T00:00:00Z", assets: [] };
  const built = await site({ builtAt: "2026-12-07T12:00:00Z", releases: [older, RELEASE], marketplace: null });
  const html = await built.read("download/index.html");
  assert.match(html, /Version 0\.1\.0-alpha\.1, published 7 December 2026/);
  assert.match(html, /nyzuri-browser-0\.1\.0-alpha\.1-x86_64\.AppImage/);
  assert.match(html, /219 MB · 3 downloads/);
  assert.match(html, /433 B<\/span>/);
});

test("signed covers and screenshots are served from the site, and a plugin without either gets none", async () => {
  const caption = '"><img src=x onerror=alert(2)> & <b>shot</b>';
  const withMedia = {
    ...PLUGIN,
    id: "com.example.shown",
    cover: { generated: false, files: { 800: await webp(800, 450), 1600: await webp(1600, 900) } },
    screenshots: [
      { caption, width: 1440, height: 900, files: { 800: await webp(800, 500), 1440: await webp(1440, 900) } },
      { caption: "A second one", width: 1280, height: 800, files: { 800: await webp(800, 500), 1280: await webp(1280, 800) } },
    ],
  };
  const built = await site({
    builtAt: "2026-12-07T12:00:00Z",
    releases: [RELEASE],
    marketplace: { name: "Official", generated: "2026-12-07T10:00:00Z", packages: "github-releases", plugins: [withMedia, PLUGIN] },
  });
  for (const file of ["cover-800.webp", "cover-1600.webp", "screenshot-1-800.webp", "screenshot-1-1440.webp", "screenshot-2-1280.webp"]) {
    assert.ok(built.files.includes(`marketplace/com.example.shown/${file}`), `${file} was not built`);
  }
  const page = await built.read("marketplace/com.example.shown/index.html");
  assert.ok(!page.replace(/="[^"]*"/g, '=""').includes("<img src=x"), "the caption is carried as markup");
  assert.ok(page.includes("&lt;b&gt;shot&lt;/b&gt;"));
  assert.match(page, /srcset="\/marketplace\/com\.example\.shown\/screenshot-1-800\.webp 800w, \/marketplace\/com\.example\.shown\/screenshot-1-1440\.webp 1440w"/);
  const list = await built.read("marketplace/index.html");
  assert.ok(list.includes('src="/marketplace/com.example.shown/cover-1600.webp"'));
  // Without a cover (no media and no icon) the card draws the initial, and no file is made.
  assert.ok(!built.files.some((f) => f.startsWith("marketplace/com.example.hostile/cover-")));
  assert.ok(!built.files.some((f) => f.startsWith("marketplace/com.example.hostile/screenshot-")));
  assert.match(list, /class="cover cover--letter"/);
  // data.json keeps sizes and captions, never the images' bytes.
  const data = JSON.parse(await built.read("data.json"));
  const shown = data.marketplace.plugins.find((p) => p.id === "com.example.shown");
  assert.deepEqual(shown.cover, { generated: false });
  assert.deepEqual(shown.screenshots[0], { caption, width: 1440, height: 900 });
});

test("the versions tab lists the releases with dates and downloads, and says when there are none", async () => {
  const versions = [
    { version: "1.1.0", published: "2026-12-08T09:00:00Z", downloads: 12 },
    { version: "1.0.0", published: "2026-11-02T09:00:00Z", downloads: 1234 },
  ];
  const built = await site({
    builtAt: "2026-12-08T12:00:00Z",
    releases: [RELEASE],
    marketplace: { name: "Official", generated: "2026-12-08T10:00:00Z", packages: "github-releases", plugins: [
      { ...PLUGIN, version: "1.1.0", versions },
      { ...PLUGIN, id: "com.example.tree", key: "ef".repeat(32), versions: [] },
    ] },
  });
  const page = await built.read("marketplace/com.example.hostile/versions/index.html");
  assert.match(page, /1\.1\.0<span class="badge">Listed<\/span><\/th><td>8 December 2026<\/td><td>12<\/td>/);
  assert.match(page, /1\.0\.0<\/th><td>2 November 2026<\/td><td>1,234<\/td>/);
  const overview = await built.read("marketplace/com.example.hostile/index.html");
  assert.match(overview, /<dt>Updated<\/dt><dd>8 December 2026<\/dd><dt>First released<\/dt><dd>2 November 2026<\/dd>/);
  const tree = await built.read("marketplace/com.example.tree/versions/index.html");
  assert.match(tree, /records no release dates/);
  assert.doesNotMatch(tree, /<table/);
  assert.doesNotMatch(await built.read("marketplace/com.example.tree/index.html"), /<dt>Updated<\/dt>/);
});
