// The data the site is built with: the browser's releases and the official marketplace's
// index, both read when the site is built (never by visitors' browsers), so the pages
// are static and the GitHub API is asked a handful of times per build.
//
// Packages and images are release assets whose download counts the pages show, so a
// build downloads each file once and keeps it in a cache by its SHA-256 (`cachedFile`):
// later builds read the signed size and digest from the index and media.json and take
// the bytes from the cache, which GitHub never sees.
//
// The pure functions (`checkIndex`, `packageUrl`, `readPackage`, `countDownloads`,
// `releaseSummary`, `pluginVersions`, `checkMedia`, `mediaUrl`) and the image work
// (`checkImage`, `generatedCover`) are tested in test/data.test.mjs; `fetchData` does the
// network I/O around them.

import { createHash, createPublicKey, verify } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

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
/** What the marketplace's signature covers before media.json's bytes (`package::media`). */
const MEDIA_DOMAIN = Buffer.from("plugin marketplace media v1\0", "latin1");
/** Limits of the media file and its images, as `package::media` checks them. */
const MAX_MEDIA = 8 * 1024 * 1024;
const MAX_SCREENSHOTS = 6;
const MAX_CAPTION = 140;
const MEDIA_FIELDS = ["format", "key", "serial", "plugins"];
const MEDIA_ENTRY_FIELDS = ["id", "version", "package_sha256", "cover", "screenshots"];
const IMAGE_FIELDS = ["type", "width", "height", "size", "sha256"];
const IMAGE_TYPES = { png: "png", jpeg: "jpg", webp: "webp" };
/** Each role's byte limit and dimension rule. */
const ROLES = {
  cover: {
    maxBytes: 1024 * 1024,
    fits: (w, h) => w >= 960 && w <= 3840 && w * 9 === h * 16,
    rule: "a cover is exactly 16:9, 960 to 3840 pixels wide",
  },
  screenshot: {
    maxBytes: 2 * 1024 * 1024,
    fits: (w, h) => w >= 640 && w <= 3840 && h >= 360 && h <= 2400 && w >= h && w * 9 <= h * 21,
    rule: "a screenshot is 640 to 3840 wide, 360 to 2400 high, from square to 21:9",
  },
};
/** The most pixels an image may have (the largest screenshot); sharp refuses larger ones before decoding. */
const MAX_PIXELS = 3840 * 2400;
/** Widths the pages draw each image at (cards and thumbnails, then the banner and the gallery). */
export const IMAGE_WIDTHS = [800, 1600];

/** Fails with `message`: the build stops rather than show a page built on bad data. */
function refuse(message) {
  throw new Error(`official marketplace index: ${message}`);
}

function exactFields(object, fields, where, fail = refuse) {
  if (object === null || typeof object !== "object" || Array.isArray(object)) {
    fail(`${where} is not an object`);
  }
  for (const field of Object.keys(object)) {
    if (!fields.includes(field)) fail(`${where} has an unknown field ${JSON.stringify(field)}`);
  }
  for (const field of fields) {
    if (!(field in object)) fail(`${where} lacks ${field}`);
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
  return fileUrl(registryBase, packages, id, version, `${id}-${version}.nlplugin`);
}

/**
 * Where a file kept beside the package of `id` at `version` is: in `packages/<id>/` of the
 * tree, or attached to the same release. `file` is a name `packageUrl` or `mediaUrl` made.
 */
function fileUrl(registryBase, packages, id, version, file) {
  if (!PLUGIN_ID.test(id) || !VERSION.test(version)) refuse(`${id} ${version} cannot name a package`);
  const name = `${id}-${version}`;
  if (packages === "tree") return new URL(`packages/${id}/${file}`, registryBase).href;
  if (packages !== "github-releases") refuse(`packages ${JSON.stringify(packages)} is not known`);
  const base = new URL(registryBase);
  const parts = base.pathname.split("/");
  if (base.protocol !== "https:" || base.host !== "raw.githubusercontent.com" || parts.length !== 5 || parts[4] !== "") {
    refuse(`packages in GitHub releases need a base at https://raw.githubusercontent.com/<owner>/<repo>/<ref>/, not ${registryBase}`);
  }
  return `https://github.com/${parts[1]}/${parts[2]}/releases/download/${name}/${file}`;
}

/**
 * Where an image of `id` at `version` is, beside its package (`package::media::media_url`):
 * `<id>-<version>-cover.<ext>`, or `<id>-<version>-screenshot-<number>.<ext>` counting
 * from 1. `type` is the signed type: png, jpeg or webp.
 */
export function mediaUrl(registryBase, packages, id, version, type, number = null) {
  const ext = IMAGE_TYPES[type];
  if (!ext) refuse(`${JSON.stringify(type)} is not an image type`);
  const name = number === null ? `${id}-${version}-cover.${ext}` : `${id}-${version}-screenshot-${number}.${ext}`;
  return fileUrl(registryBase, packages, id, version, name);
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
  const contributes = manifest.contributes !== null && typeof manifest.contributes === "object" && !Array.isArray(manifest.contributes)
    ? manifest.contributes
    : {};
  const omnibox = contributes.omnibox;
  const usage = {
    keyword: typeof omnibox?.keyword === "string" && /^[a-z0-9-]{1,32}$/.test(omnibox.keyword) ? omnibox.keyword : null,
    prefix: typeof omnibox?.prefix === "string" && /^[!-~]{1,4}$/.test(omnibox.prefix) ? omnibox.prefix : null,
    themes: Array.isArray(contributes.themes) ? contributes.themes.length : 0,
  };
  return { homepage, capabilities, icon, contributes: Object.keys(contributes).sort(), usage };
}

/** Fails with `message` about the marketplace's media: the build stops. */
function refuseMedia(message) {
  throw new Error(`official marketplace media: ${message}`);
}

/** Characters a caption may not hold, as `package::text` refuses them in plain text. */
function isRefusedChar(c) {
  const n = c.codePointAt(0);
  return (
    n < 0x20 || (n >= 0x7f && n <= 0x9f) ||
    [0x00ad, 0x034f, 0x061c, 0x115f, 0x1160, 0x3164, 0xffa0, 0x180e, 0xfeff].includes(n) ||
    (n >= 0x200b && n <= 0x200f) || (n >= 0x2028 && n <= 0x202e) || (n >= 0x2060 && n <= 0x2069) ||
    (n >= 0xfff9 && n <= 0xfffb) || (n >= 0xe0000 && n <= 0xe007f) ||
    (n >= 0xe000 && n <= 0xf8ff) || n >= 0xf0000 || (n >= 0xfdd0 && n <= 0xfdef) || (n & 0xfffe) === 0xfffe
  );
}

function checkCaption(caption, where) {
  if (typeof caption !== "string") refuseMedia(`${where}'s caption is not text`);
  const chars = [...caption];
  if (chars.length < 1 || chars.length > MAX_CAPTION) refuseMedia(`${where}'s caption is not 1 to ${MAX_CAPTION} characters`);
  const bad = chars.find(isRefusedChar);
  if (bad) refuseMedia(`${where}'s caption holds U+${bad.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`);
  if (/^\s|\s$/u.test(caption)) refuseMedia(`${where}'s caption starts or ends with white space`);
  if (caption.normalize("NFC") !== caption) refuseMedia(`${where}'s caption is not in Unicode Normalization Form C`);
  return caption;
}

function pinnedImage(raw, role, where) {
  const fields = role === "screenshot" ? [...IMAGE_FIELDS, "caption"] : IMAGE_FIELDS;
  exactFields(raw, fields, where, refuseMedia);
  if (!(raw.type in IMAGE_TYPES)) refuseMedia(`${where}'s type ${JSON.stringify(raw.type)} is not png, jpeg or webp`);
  const { maxBytes, fits, rule } = ROLES[role];
  if (!Number.isInteger(raw.size) || raw.size < 1 || raw.size > maxBytes) refuseMedia(`${where}'s size is not 1 to ${maxBytes} bytes`);
  if (!Number.isInteger(raw.width) || !Number.isInteger(raw.height) || !fits(raw.width, raw.height)) {
    refuseMedia(`${where} is ${raw.width} by ${raw.height} pixels; ${rule}`);
  }
  if (typeof raw.sha256 !== "string" || !HEX_DIGEST.test(raw.sha256)) refuseMedia(`${where}'s sha256 is not 64 hex digits`);
  const image = { type: raw.type, width: raw.width, height: raw.height, size: raw.size, sha256: raw.sha256 };
  if (role === "screenshot") image.caption = checkCaption(raw.caption, where);
  return image;
}

/**
 * The covers and screenshots `media.json` signs for the plugins the checked index lists,
 * by id, checked as `package::media::open` does: the signature with the pinned key (over
 * its own domain), the file's key equal to it, and every field. An entry for another
 * version or package of a plugin than the index lists is stale and left out, as browsers
 * and marketmaker leave it out; anything malformed or wrongly signed fails the build.
 */
export function checkMedia(mediaBytes, signature, pinnedKeyHex, plugins) {
  if (mediaBytes.length > MAX_MEDIA) refuseMedia(`larger than ${MAX_MEDIA} bytes`);
  if (signature.length !== 64) refuseMedia(`the signature is ${signature.length} bytes, not 64`);
  const key = createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(pinnedKeyHex, "hex")]),
    format: "der",
    type: "spki",
  });
  if (!verify(null, Buffer.concat([MEDIA_DOMAIN, mediaBytes]), key, signature)) {
    refuseMedia("the signature does not verify with the pinned key");
  }
  let media;
  try {
    media = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(mediaBytes));
  } catch (e) {
    refuseMedia(`not UTF-8 JSON: ${e.message}`);
  }
  if (media === null || typeof media !== "object" || media.format !== 1) refuseMedia(`format ${JSON.stringify(media?.format)} is not 1`);
  const optional = (object, fields, where) => {
    // cover and screenshots may be left out; nothing may be null
    if (object === null || typeof object !== "object" || Array.isArray(object)) refuseMedia(`${where} is not an object`);
    exactFields({ cover: undefined, screenshots: undefined, ...object }, fields, where, refuseMedia);
    for (const [field, value] of Object.entries(object)) if (value === null) refuseMedia(`${where}'s ${field} is null`);
  };
  exactFields(media, MEDIA_FIELDS, "the media file", refuseMedia);
  if (media.key !== pinnedKeyHex) refuseMedia("its key is not the pinned key");
  if (!Number.isInteger(media.serial) || media.serial < 1 || media.serial > MAX_SERIAL) refuseMedia("serial is not a positive integer");
  if (!Array.isArray(media.plugins) || media.plugins.length > MAX_PLUGINS) refuseMedia(`plugins is not a list of at most ${MAX_PLUGINS}`);
  const listed = new Map(plugins.map((p) => [p.id, p]));
  const ids = new Set();
  const out = new Map();
  media.plugins.forEach((entry, i) => {
    const where = `plugins[${i}]`;
    optional(entry, MEDIA_ENTRY_FIELDS, where);
    if (typeof entry.id !== "string" || !PLUGIN_ID.test(entry.id)) refuseMedia(`${where}'s id is not a plugin id`);
    if (ids.has(entry.id)) refuseMedia(`${entry.id} is listed twice`);
    ids.add(entry.id);
    if (typeof entry.version !== "string" || !VERSION.test(entry.version)) refuseMedia(`${entry.id}'s version is not a version`);
    if (typeof entry.package_sha256 !== "string" || !HEX_DIGEST.test(entry.package_sha256)) refuseMedia(`${entry.id}'s package_sha256 is not 64 hex digits`);
    const cover = entry.cover === undefined ? null : pinnedImage(entry.cover, "cover", `${entry.id}'s cover`);
    const shots = entry.screenshots ?? [];
    if (!Array.isArray(shots) || shots.length > MAX_SCREENSHOTS) refuseMedia(`${entry.id}'s screenshots are not a list of at most ${MAX_SCREENSHOTS}`);
    const screenshots = shots.map((shot, n) => pinnedImage(shot, "screenshot", `${entry.id}'s screenshot ${n + 1}`));
    if (!cover && screenshots.length === 0) refuseMedia(`${entry.id} has neither a cover nor a screenshot`);
    const plugin = listed.get(entry.id);
    if (plugin && plugin.version === entry.version && plugin.sha256 === entry.package_sha256) {
      out.set(entry.id, { cover, screenshots });
    }
  });
  return out;
}

/** The type an image's first bytes say it is, or null. */
function sniff(bytes) {
  if (bytes.subarray(0, 8).equals(PNG_MAGIC)) return "png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes.length >= 12 && bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return "webp";
  return null;
}

/** Whether a PNG has an animation control chunk (APNG), which sharp would read as one frame. */
function isAnimatedPng(bytes) {
  for (let at = 8; at + 8 <= bytes.length; ) {
    const length = bytes.readUInt32BE(at);
    const kind = bytes.toString("latin1", at + 4, at + 8);
    if (kind === "acTL") return true;
    if (kind === "IDAT" || kind === "IEND") return false;
    at += 12 + length;
  }
  return false;
}

/**
 * An image downloaded for `pinned` (what media.json signs), checked as hostile input and
 * re-encoded: the exact size and SHA-256, the type its bytes say equal to the signed one,
 * then decoded by sharp with a pixel limit, its decoded dimensions equal to the signed
 * ones, one frame only. Returns WebP files at `IMAGE_WIDTHS` (never wider than the image),
 * by width, so the pages serve files the site made rather than the downloaded bytes.
 * Throws with the reason otherwise.
 */
export async function checkImage(bytes, pinned, where) {
  if (bytes.length !== pinned.size) refuseMedia(`${where} is ${bytes.length} bytes, media.json signs ${pinned.size}`);
  if (createHash("sha256").update(bytes).digest("hex") !== pinned.sha256) refuseMedia(`${where}'s SHA-256 is not the signed one`);
  const type = sniff(bytes);
  if (type !== pinned.type) refuseMedia(`${where} is ${type ? `a ${type}` : "not a PNG, JPEG or WebP"}, media.json signs a ${pinned.type}`);
  if (type === "png" && isAnimatedPng(bytes)) refuseMedia(`${where} is animated`);
  let meta;
  try {
    meta = await sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: "error", pages: -1 }).metadata();
  } catch (e) {
    refuseMedia(`${where} does not decode: ${e.message}`);
  }
  if (meta.format !== type) refuseMedia(`${where} decodes as ${meta.format}, not ${type}`);
  if ((meta.pages ?? 1) > 1) refuseMedia(`${where} is animated`);
  const height = meta.pageHeight ?? meta.height;
  if (meta.width !== pinned.width || height !== pinned.height) {
    refuseMedia(`${where} is ${meta.width} by ${height} pixels, media.json signs ${pinned.width} by ${pinned.height}`);
  }
  // The header decodes without the pixels; a broken body shows only now.
  try {
    return await encode(bytes, pinned.width);
  } catch (e) {
    refuseMedia(`${where} does not decode: ${e.message}`);
  }
}

/** WebP files of an image at each of `IMAGE_WIDTHS` up to its own width, by width. */
async function encode(bytes, width) {
  const files = {};
  for (const w of IMAGE_WIDTHS) {
    const target = Math.min(w, width);
    if (Object.keys(files).some((k) => Number(k) === target)) continue;
    files[target] = await sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: "error" })
      .resize({ width: target })
      .webp({ quality: 86, effort: 5 })
      .toBuffer();
  }
  return files;
}

/**
 * The colour an icon is mostly painted in: the mean of its opaque, saturated pixels (so
 * neither transparent corners nor white or grey details pull it towards grey), or its
 * opaque pixels' mean when none is saturated, or the brand's blue for an icon with no opaque pixel.
 */
async function iconColour(icon) {
  const { data } = await sharp(icon, { limitInputPixels: 4096 * 4096 }).resize(64, 64, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const sums = { vivid: [0, 0, 0, 0], opaque: [0, 0, 0, 0] };
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 200) continue;
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    const max = Math.max(r, g, b);
    const kinds = max > 0 && (max - Math.min(r, g, b)) / max > 0.35 ? ["vivid", "opaque"] : ["opaque"];
    for (const kind of kinds) {
      sums[kind][0] += r;
      sums[kind][1] += g;
      sums[kind][2] += b;
      sums[kind][3]++;
    }
  }
  const [r, g, b, n] = sums.vivid[3] > 0 ? sums.vivid : sums.opaque;
  return n > 0 ? { r: r / n, g: g / n, b: b / n } : { r: 0x4f, g: 0x7f, b: 0xd9 };
}

/**
 * A cover for a plugin that has none, made from its icon (already checked by
 * `readPackage`): the icon on a light field tinted with its own colour, 16:9, as WebP
 * files by width. Nothing in it is drawn but the icon.
 */
export async function generatedCover(icon) {
  const dominant = await iconColour(icon);
  const mix = (c, ground, t) => Math.round(c * t + ground * (1 - t));
  const tint = [mix(dominant.r, 0xf6, 0.16), mix(dominant.g, 0xf5, 0.16), mix(dominant.b, 0xf2, 0.16)];
  const ring = [mix(dominant.r, 0xf6, 0.26), mix(dominant.g, 0xf5, 0.26), mix(dominant.b, 0xf2, 0.26)];
  const [w, h, size] = [1600, 900, 300];
  const field = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">` +
      `<rect width="${w}" height="${h}" fill="rgb(${tint})"/>` +
      `<circle cx="${w / 2}" cy="${h / 2}" r="330" fill="rgb(${ring})"/>` +
      `<circle cx="${w / 2}" cy="${h / 2}" r="520" fill="none" stroke="rgb(${ring})" stroke-width="2"/>` +
      `</svg>`,
  );
  const mark = await sharp(icon, { limitInputPixels: 4096 * 4096 }).resize(size, size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  const png = await sharp(field)
    .composite([{ input: mark, left: (w - size) / 2, top: (h - size) / 2 }])
    .png()
    .toBuffer();
  return encode(png, w);
}

/**
 * The versions of `id` released in a GitHub-releases marketplace, newest first: the
 * releases tagged `<id>-<version>` (drafts left out), each with its publication time and
 * its package's downloads.
 */
export function pluginVersions(releases, id) {
  const versions = [];
  for (const release of releases) {
    if (release.draft || !release.tag_name.startsWith(`${id}-`)) continue;
    const version = release.tag_name.slice(id.length + 1);
    if (!VERSION.test(version)) continue;
    const asset = (release.assets ?? []).find((a) => a.name === `${id}-${version}.nlplugin`);
    versions.push({ version, published: release.published_at, downloads: asset?.download_count ?? 0 });
  }
  return versions.sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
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

/**
 * GET `url` and read at most `max` bytes of it: the bytes, or null for 404; throws on
 * any other failure, and as soon as more than `max` bytes arrive.
 */
async function getBytes(url, max) {
  const response = await get(url);
  if (response === null) return null;
  const declared = Number(response.headers.get("content-length"));
  if (declared > max) throw new Error(`GET ${url}: ${declared} bytes, more than ${max}`);
  const parts = [];
  let total = 0;
  for await (const part of response.body) {
    total += part.length;
    if (total > max) {
      await response.body.cancel?.().catch(() => {});
      throw new Error(`GET ${url}: more than ${max} bytes`);
    }
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/**
 * The file of `size` bytes with SHA-256 `sha256`, from `dir` (the build cache) when it
 * holds it, otherwise from `download()` (bytes, or null for none), kept in `dir` for the
 * next build. The cache is checked like a download: a file there whose size or digest
 * is not the signed one is downloaded again, and a download that is not the signed file
 * is never kept, so the cache can only save downloads, never change what a page shows.
 * Returns null when there is no file to download; `where` names it in errors.
 */
export async function cachedFile(dir, sha256, size, download, where) {
  if (!HEX_DIGEST.test(sha256)) throw new Error(`${where}: ${sha256} is not a SHA-256`);
  const file = path.join(dir, sha256);
  const matches = (bytes) => bytes.length === size && createHash("sha256").update(bytes).digest("hex") === sha256;
  try {
    const kept = await readFile(file);
    if (matches(kept)) return kept;
  } catch (e) {
    if (e.code !== "ENOENT") throw new Error(`${where}: cannot read the cached ${file}: ${e.message}`);
  }
  const bytes = await download();
  if (bytes === null || !matches(bytes)) return bytes;
  await mkdir(dir, { recursive: true });
  const partial = `${file}.${process.pid}.part`;
  await writeFile(partial, bytes);
  await rename(partial, file);
  return bytes;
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
 * publishes no index. Packages and images come from `cacheDir` when it holds them
 * (`cachedFile`); the index, media.json and the release lists are read every time.
 */
export async function fetchData(config, { token, now = Date.now(), cacheDir } = {}) {
  if (!cacheDir) throw new Error("fetchData needs a cacheDir for packages and images");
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
  // media.json is optional: without it every plugin gets a cover made from its icon.
  const mediaBytes = await getBytes(`${config.registryBase}media.json`, MAX_MEDIA);
  let media = new Map();
  if (mediaBytes !== null) {
    const mediaSignature = await getBytes(`${config.registryBase}media.json.sig`, 64);
    if (mediaSignature === null) throw new Error("the official marketplace has media.json but no media.json.sig");
    media = checkMedia(mediaBytes, mediaSignature, config.officialKey, checked.plugins);
  }
  // How many packages and images this build took from GitHub, and from the cache.
  const fetched = { downloaded: 0, cached: 0 };
  const cached = async (sha256, size, url, where) => {
    let downloaded = false;
    const bytes = await cachedFile(cacheDir, sha256, size, () => ((downloaded = true), getBytes(url, size)), where);
    fetched[downloaded ? "downloaded" : "cached"]++;
    return bytes;
  };
  const plugins = [];
  for (const p of checked.plugins) {
    const url = packageUrl(config.registryBase, checked.packages, p.id, p.version);
    const bytes = await cached(p.sha256, p.size, url, `plugin package ${p.id}`);
    if (bytes === null) throw new Error(`plugin package ${p.id}: ${url} is not there (404)`);
    const pkg = readPackage(bytes, p);
    const signed = media.get(p.id) ?? { cover: null, screenshots: [] };
    const download = async (image, number) => {
      const where = number === null ? `${p.id}'s cover` : `${p.id}'s screenshot ${number}`;
      const imageUrl = mediaUrl(config.registryBase, checked.packages, p.id, p.version, image.type, number);
      const bytes = await cached(image.sha256, image.size, imageUrl, where);
      if (bytes === null) refuseMedia(`${where}: ${imageUrl} is not there (404)`);
      return checkImage(bytes, image, where);
    };
    const cover = signed.cover
      ? { generated: false, files: await download(signed.cover, null) }
      : pkg.icon ? { generated: true, files: await generatedCover(pkg.icon) } : null;
    const screenshots = [];
    for (const [n, shot] of signed.screenshots.entries()) {
      screenshots.push({ caption: shot.caption, width: shot.width, height: shot.height, files: await download(shot, n + 1) });
    }
    const versions = checked.packages === "github-releases" ? pluginVersions(registryReleases, p.id) : [];
    plugins.push({ ...p, ...pkg, package: url, downloads: counts.get(p.id), versions, cover, screenshots });
  }
  data.marketplace = {
    name: checked.name,
    generated: checked.generated,
    plugins: plugins.sort((a, b) => b.downloads - a.downloads || a.name.localeCompare(b.name)),
    ...fetched,
  };
  return data;
}
