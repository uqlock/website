// The data the site is built with: the browser's releases and the official marketplace's
// index, both read when the site is built (never by visitors' browsers), so the pages
// are static and the GitHub API is asked a handful of times per build.
//
// The pure functions (`checkIndex`, `countDownloads`, `releaseSummary`) are tested in
// test/data.test.mjs; `fetchData` does the network I/O around them.

import { createPublicKey, verify } from "node:crypto";

/** What the marketplace's signature covers before the index's bytes (ADR 0039). */
const INDEX_DOMAIN = Buffer.from("plugin marketplace index v1\0", "latin1");
/** The DER prefix of an Ed25519 public key in SubjectPublicKeyInfo form (RFC 8410). */
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
/** Limits of the index format, as `package::index` checks them. */
const MAX_INDEX = 4 * 1024 * 1024;
const MAX_PLUGINS = 2000;
const MAX_LIFETIME_S = 180 * 86_400;
const MAX_SERIAL = 2 ** 53 - 1;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const HEX_KEY = /^[0-9a-f]{64}$/;
const INDEX_FIELDS = ["format", "name", "key", "serial", "generated", "expires", "plugins"];
/** Format 2 adds where the packages are (ADR 0076); format 1 keeps them in the tree. */
const INDEX_FIELDS_2 = [...INDEX_FIELDS, "packages"];
const PACKAGE_LOCATIONS = ["tree", "github-releases"];
const ENTRY_FIELDS = ["id", "name", "description", "publisher", "key", "version", "sha256", "size"];

/** Fails with `message`: the build stops rather than show a page built on bad data. */
function refuse(message) {
  throw new Error(`official marketplace index: ${message}`);
}

function exactFields(object, fields, where) {
  if (object === null || typeof object !== "object" || Array.isArray(object)) {
    refuse(`${where} is not an object`);
  }
  for (const field of Object.keys(object)) {
    if (!fields.includes(field)) refuse(`${where} has an unknown field ${JSON.stringify(field)}`);
  }
  for (const field of fields) {
    if (!(field in object)) refuse(`${where} lacks ${field}`);
  }
}

function text(value, where) {
  if (typeof value !== "string" || value.length === 0) refuse(`${where} is not text`);
  return value;
}

function seconds(value, where) {
  if (typeof value !== "string" || !TIME.test(value)) refuse(`${where} is not YYYY-MM-DDTHH:MM:SSZ`);
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) refuse(`${where} is not a date`);
  return ms / 1000;
}

/**
 * The official marketplace's index from its bytes and signature, checked as the
 * browser checks it before showing anything: the signature with the pinned key, the
 * index's key equal to the pinned key, every field, and not expired at `now` (ms).
 * Throws with the reason otherwise.
 */
export function checkIndex(indexBytes, signature, pinnedKeyHex, now) {
  if (typeof pinnedKeyHex !== "string" || !HEX_KEY.test(pinnedKeyHex)) {
    refuse("no pinned key: set officialKey in site.config.json to the marketplace's public key (64 hex digits)");
  }
  if (indexBytes.length > MAX_INDEX) refuse(`larger than ${MAX_INDEX} bytes`);
  if (signature.length !== 64) refuse(`the signature is ${signature.length} bytes, not 64`);
  const key = createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(pinnedKeyHex, "hex")]),
    format: "der",
    type: "spki",
  });
  if (!verify(null, Buffer.concat([INDEX_DOMAIN, indexBytes]), key, signature)) {
    refuse("the signature does not verify with the pinned key");
  }
  let index;
  try {
    index = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(indexBytes));
  } catch (e) {
    refuse(`not UTF-8 JSON: ${e.message}`);
  }
  if (index === null || typeof index !== "object" || ![1, 2].includes(index.format)) {
    refuse(`format ${JSON.stringify(index?.format)} is not 1 or 2`);
  }
  exactFields(index, index.format === 2 ? INDEX_FIELDS_2 : INDEX_FIELDS, "the index");
  if (index.format === 2 && !PACKAGE_LOCATIONS.includes(index.packages)) {
    refuse(`packages is ${JSON.stringify(index.packages)}, not one of ${PACKAGE_LOCATIONS.join(", ")}`);
  }
  if (index.key !== pinnedKeyHex) refuse("its key is not the pinned key");
  if (!Number.isInteger(index.serial) || index.serial < 1 || index.serial > MAX_SERIAL) {
    refuse("serial is not a positive integer");
  }
  const generated = seconds(index.generated, "generated");
  const expires = seconds(index.expires, "expires");
  if (expires <= generated || expires - generated > MAX_LIFETIME_S) {
    refuse("expires is not after generated, or more than 180 days after it");
  }
  if (expires * 1000 <= now) refuse(`expired at ${index.expires}`);
  if (!Array.isArray(index.plugins) || index.plugins.length > MAX_PLUGINS) {
    refuse(`plugins is not a list of at most ${MAX_PLUGINS}`);
  }
  const ids = new Set();
  const plugins = index.plugins.map((entry, i) => {
    exactFields(entry, ENTRY_FIELDS, `plugin ${i}`);
    const id = text(entry.id, `plugin ${i}'s id`);
    if (ids.has(id)) refuse(`plugin ${id} is listed twice`);
    ids.add(id);
    return {
      id,
      name: text(entry.name, `${id}'s name`),
      description: text(entry.description, `${id}'s description`),
      publisher: text(entry.publisher, `${id}'s publisher`),
      version: text(entry.version, `${id}'s version`),
    };
  });
  return { name: text(index.name, "name"), generated: index.generated, plugins };
}

/**
 * Downloads of each listed plugin: the download counts of every release asset named
 * `<id>-<version>.nlplugin`, summed over its versions. Assets of plugins the index does
 * not list are ignored; a listed plugin without assets has 0.
 */
export function countDownloads(releases, ids) {
  const counts = new Map(ids.map((id) => [id, 0]));
  for (const release of releases) {
    for (const asset of release.assets ?? []) {
      if (!asset.name.endsWith(".nlplugin")) continue;
      for (const id of ids) {
        const rest = asset.name.slice(id.length + 1, -".nlplugin".length);
        if (asset.name.startsWith(`${id}-`) && /^\d/.test(rest)) {
          counts.set(id, counts.get(id) + asset.download_count);
        }
      }
    }
  }
  return counts;
}

/** The releases as the download page lists them, newest first, drafts left out. */
export function releaseSummary(releases) {
  return releases
    .filter((release) => !release.draft)
    .map((release) => ({
      tag: release.tag_name,
      name: release.name || release.tag_name,
      url: release.html_url,
      prerelease: release.prerelease,
      published: release.published_at,
      assets: (release.assets ?? []).map((asset) => ({
        name: asset.name,
        url: asset.browser_download_url,
        size: asset.size,
        downloads: asset.download_count,
      })),
    }))
    .sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
}

/** GET `url`: the response, or null for 404; throws on any other failure. */
async function get(url, headers = {}) {
  const response = await fetch(url, { headers, redirect: "follow" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GET ${url}: HTTP ${response.status}`);
  return response;
}

async function releasesOf(repo, token) {
  const headers = {
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": "uqlock-website-build",
  };
  if (token) headers.authorization = `Bearer ${token}`;
  const all = [];
  for (let page = 1; ; page++) {
    const response = await get(`https://api.github.com/repos/${repo}/releases?per_page=100&page=${page}`, headers);
    if (response === null) return null;
    const batch = await response.json();
    all.push(...batch);
    if (batch.length < 100) return all;
  }
}

/**
 * Everything the pages show, read now: the browser's releases (required), and the
 * official marketplace's plugins with their download counts, or `marketplace: null`
 * while the registry publishes no index.
 */
export async function fetchData(config, { token, now = Date.now() } = {}) {
  const browserReleases = await releasesOf(config.browserRepo, token);
  if (browserReleases === null) throw new Error(`${config.browserRepo} has no releases page (404)`);
  const builtAt = new Date(now).toISOString().replace(/\.\d{3}Z$/, "Z");
  const data = { builtAt, releases: releaseSummary(browserReleases), marketplace: null };

  const index = await get(`${config.registryBase}index.json`);
  if (index === null) return data;
  const signature = await get(`${config.registryBase}index.json.sig`);
  if (signature === null) throw new Error("the official marketplace has index.json but no index.json.sig");
  const checked = checkIndex(
    Buffer.from(await index.arrayBuffer()),
    Buffer.from(await signature.arrayBuffer()),
    config.officialKey,
    now,
  );
  const registryReleases = (await releasesOf(config.registryRepo, token)) ?? [];
  const counts = countDownloads(registryReleases, checked.plugins.map((p) => p.id));
  data.marketplace = {
    name: checked.name,
    generated: checked.generated,
    plugins: checked.plugins
      .map((p) => ({ ...p, downloads: counts.get(p.id) }))
      .sort((a, b) => b.downloads - a.downloads || a.name.localeCompare(b.name)),
  };
  return data;
}
