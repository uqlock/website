// The data the site is built with: the browser's releases and the official marketplace's
// index, both read when the site is built (never by visitors' browsers), so the pages
// are static and the GitHub API is asked a handful of times per build.
//
// The pure functions (`checkIndex`, `packageUrl`, `readPackage`, `countDownloads`,
// `releaseSummary`) are tested in test/data.test.mjs; `fetchData` does the network I/O
// around them.

import { createHash, createPublicKey, verify } from "node:crypto";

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
const HEX_DIGEST = /^[0-9a-f]{64}$/;
/** A plugin id and version as they may appear in a package's address (`package::names`). */
const PLUGIN_ID = /^[a-z0-9]+(?:[-_][a-z0-9]+)*(?:\.[a-z0-9]+(?:[-_][a-z0-9]+)*)+$/;
const VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;
/** Limits of the package container, as `package::container` checks them. */
const PACKAGE_MAGIC = Buffer.from("PLUGPKG\0", "latin1");
const MAX_PACKAGE = 16 * 1024 * 1024;
const MAX_ENTRIES = 256;
const MAX_FILE = 8 * 1024 * 1024;
const MAX_ICON = 256 * 1024;
const MANIFEST_PATH = "plugin.json";
/** The publisher's key and signature after the entries; the index pins the bytes instead. */
const KEY_AND_SIGNATURE = 32 + 64;
const PNG_MAGIC = Buffer.from("89504e470d0a1a0a", "hex");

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
    if (!PLUGIN_ID.test(id)) refuse(`${JSON.stringify(id)} is not a plugin id`);
    const version = text(entry.version, `${id}'s version`);
    if (!VERSION.test(version)) refuse(`${id}'s version ${JSON.stringify(version)} is not a version`);
    if (typeof entry.key !== "string" || !HEX_KEY.test(entry.key)) refuse(`${id}'s key is not 64 hex digits`);
    if (typeof entry.sha256 !== "string" || !HEX_DIGEST.test(entry.sha256)) refuse(`${id}'s sha256 is not 64 hex digits`);
    if (!Number.isInteger(entry.size) || entry.size < 1 || entry.size > MAX_PACKAGE) {
      refuse(`${id}'s size is not a package size`);
    }
    return {
      id,
      name: text(entry.name, `${id}'s name`),
      description: text(entry.description, `${id}'s description`),
      publisher: text(entry.publisher, `${id}'s publisher`),
      version,
      key: entry.key,
      sha256: entry.sha256,
      size: entry.size,
    };
  });
  return {
    name: text(index.name, "name"),
    generated: index.generated,
    packages: index.format === 2 ? index.packages : "tree",
    plugins,
  };
}

/**
 * Where the package of `id` at `version` is, derived from the marketplace's base URL as
 * the browser derives it (never read from the index): `packages/<id>/<id>-<version>.nlplugin`
 * under the base for `tree`, or the asset of the release tagged `<id>-<version>` of the
 * base's GitHub repository for `github-releases`. Throws for any other base or location.
 */
export function packageUrl(registryBase, packages, id, version) {
  if (!PLUGIN_ID.test(id) || !VERSION.test(version)) refuse(`${id} ${version} cannot name a package`);
  const name = `${id}-${version}`;
  if (packages === "tree") return new URL(`packages/${id}/${name}.nlplugin`, registryBase).href;
  if (packages !== "github-releases") refuse(`packages ${JSON.stringify(packages)} is not known`);
  const base = new URL(registryBase);
  const parts = base.pathname.split("/");
  if (base.protocol !== "https:" || base.host !== "raw.githubusercontent.com" || parts.length !== 5 || parts[4] !== "") {
    refuse(`packages in GitHub releases need a base at https://raw.githubusercontent.com/<owner>/<repo>/<ref>/, not ${registryBase}`);
  }
  return `https://github.com/${parts[1]}/${parts[2]}/releases/download/${name}/${name}.nlplugin`;
}

/** Fails with `message` about plugin `id`'s package: the build stops. */
function refusePackage(id, message) {
  throw new Error(`plugin package ${id}: ${message}`);
}

/**
 * What the site shows from a plugin's package: its manifest's homepage, the capabilities
 * it requires and may ask for, and its PNG icon. The package must be exactly the file the
 * checked index lists (`entry.size` bytes with `entry.sha256`), so nothing unlisted is
 * read; its layout and the digests of the files read are checked as `package::container`
 * does, and the manifest must name the listed id and version. Throws with the reason
 * otherwise.
 */
export function readPackage(bytes, entry) {
  const { id } = entry;
  if (bytes.length !== entry.size) refusePackage(id, `${bytes.length} bytes, the index lists ${entry.size}`);
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== entry.sha256) refusePackage(id, "its SHA-256 is not the one the index lists");
  if (!bytes.subarray(0, 8).equals(PACKAGE_MAGIC)) refusePackage(id, "not a plugin package");
  if (bytes.length < 12 || bytes.readUInt16LE(8) !== 1) refusePackage(id, "not container format 1");
  const count = bytes.readUInt16LE(10);
  if (count < 1 || count > MAX_ENTRIES) refusePackage(id, `${count} entries`);
  let at = 12;
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (at + 1 > bytes.length) refusePackage(id, "truncated header");
    const length = bytes[at];
    if (length < 1 || length > 128 || at + 1 + length + 36 > bytes.length) refusePackage(id, "bad entry");
    let path;
    try {
      path = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(at + 1, at + 1 + length));
    } catch {
      refusePackage(id, "an entry's path is not UTF-8");
    }
    at += 1 + length;
    const size = bytes.readUInt32LE(at);
    if (size > MAX_FILE) refusePackage(id, `${path} is larger than ${MAX_FILE} bytes`);
    entries.push({ path, size, sha256: bytes.subarray(at + 4, at + 36) });
    at += 36;
  }
  if (entries[0].path !== MANIFEST_PATH) refusePackage(id, `the first entry is not ${MANIFEST_PATH}`);
  if (new Set(entries.map((e) => e.path)).size !== entries.length) refusePackage(id, "an entry is listed twice");
  at += KEY_AND_SIGNATURE;
  const files = new Map();
  for (const e of entries) {
    if (at + e.size > bytes.length) refusePackage(id, "truncated contents");
    files.set(e.path, { bytes: bytes.subarray(at, at + e.size), sha256: e.sha256 });
    at += e.size;
  }
  if (at !== bytes.length) refusePackage(id, `${bytes.length - at} bytes after the contents`);
  const file = (path) => {
    const f = files.get(path);
    if (!f) refusePackage(id, `the manifest names ${JSON.stringify(path)}, which is not in the package`);
    if (!createHash("sha256").update(f.bytes).digest().equals(f.sha256)) refusePackage(id, `${path} does not match its digest`);
    return f.bytes;
  };

  let manifest;
  try {
    manifest = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(file(MANIFEST_PATH)));
  } catch (e) {
    refusePackage(id, `${MANIFEST_PATH} is not UTF-8 JSON: ${e.message}`);
  }
  if (manifest === null || typeof manifest !== "object" || Array.isArray(manifest)) refusePackage(id, "the manifest is not an object");
  if (manifest.id !== id) refusePackage(id, `the manifest names id ${JSON.stringify(manifest.id)}`);
  if (manifest.version !== entry.version) refusePackage(id, `the manifest names version ${JSON.stringify(manifest.version)}`);

  let homepage = null;
  if (manifest.homepage !== undefined) {
    let url;
    try {
      url = new URL(manifest.homepage);
    } catch {
      refusePackage(id, "its homepage is not an address");
    }
    if (url.protocol !== "https:" || url.username || url.password) refusePackage(id, "its homepage is not a plain https address");
    homepage = url.href;
  }

  const capabilities = { required: [], optional: [] };
  if (manifest.capabilities !== undefined) {
    const caps = manifest.capabilities;
    if (caps === null || typeof caps !== "object" || Array.isArray(caps)) refusePackage(id, "capabilities is not an object");
    for (const kind of Object.keys(caps)) {
      if (!(kind in capabilities)) refusePackage(id, `capabilities has an unknown field ${JSON.stringify(kind)}`);
      if (!Array.isArray(caps[kind]) || !caps[kind].every((c) => typeof c === "string" && /^[a-z0-9.:_*-]{1,128}$/.test(c))) {
        refusePackage(id, `capabilities.${kind} is not a list of capability names`);
      }
      capabilities[kind] = [...caps[kind]];
    }
  }

  let icon = null;
  if (manifest.icon !== undefined) {
    if (typeof manifest.icon !== "string" || !manifest.icon.endsWith(".png")) refusePackage(id, "its icon is not a PNG file");
    icon = Buffer.from(file(manifest.icon));
    if (icon.length > MAX_ICON || !icon.subarray(0, 8).equals(PNG_MAGIC)) refusePackage(id, "its icon is not a PNG of at most 256 KiB");
  }
  return { homepage, capabilities, icon };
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
 * official marketplace's plugins with their download counts and what their packages
 * say (homepage, capabilities, icon), or `marketplace: null` while the registry
 * publishes no index.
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
  const plugins = [];
  for (const p of checked.plugins) {
    const url = packageUrl(config.registryBase, checked.packages, p.id, p.version);
    const response = await get(url);
    if (response === null) throw new Error(`plugin package ${p.id}: ${url} is not there (404)`);
    const pkg = readPackage(Buffer.from(await response.arrayBuffer()), p);
    plugins.push({ ...p, ...pkg, package: url, downloads: counts.get(p.id) });
  }
  data.marketplace = {
    name: checked.name,
    generated: checked.generated,
    plugins: plugins.sort((a, b) => b.downloads - a.downloads || a.name.localeCompare(b.name)),
  };
  return data;
}
