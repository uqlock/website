// How the pages write sizes, counts, dates, plugin capabilities and publisher keys.
// Pure, tested in test/format.test.mjs.

import { createHash } from "node:crypto";

/** A byte count as the download list shows it: `209 MB`. */
export function size(bytes) {
  if (bytes < 1000) return `${bytes} B`;
  const units = ["kB", "MB", "GB"];
  let value = bytes;
  let unit = -1;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

/** A count with thousands separators: `1,234`. */
export function count(n) {
  return n.toLocaleString("en-US");
}

/** `n` and the noun, singular for one: `1 download`, `7 downloads`. */
export function counted(n, noun, plural = `${noun}s`) {
  return `${count(n)} ${n === 1 ? noun : plural}`;
}

/** `2026-12-07T07:59:36Z` as `7 December 2026`. */
export function day(iso) {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

/** `2026-12-07T07:59:36Z` as `7 Dec 2026`, where room is short. */
export function shortDay(iso) {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** The version a release tag names: `v0.1.0-alpha.1` as `0.1.0-alpha.1`. */
export function version(tag) {
  return tag.replace(/^v(?=\d)/, "");
}

/**
 * The kind of file a release asset is, by its name, with what the download page says
 * about it; null for a file the page does not describe (it is still listed).
 */
export function assetKind(name) {
  if (name === "SHA256SUMS") return { label: "Checksums", note: "SHA-256 of every file above" };
  if (name.endsWith(".AppImage")) return { label: "AppImage", note: "Any distribution; the only format that updates itself" };
  if (name.endsWith(".deb")) return { label: "Debian package", note: "Debian 13, Ubuntu 24.04 or later" };
  if (name.endsWith(".rpm")) return { label: "RPM package", note: "Fedora, current release" };
  if (name.endsWith(".tar.zst")) return { label: "Tarball", note: "The install tree, for packagers" };
  return null;
}

/**
 * What the browser's capability catalog (docs/plugins/permissions.md in uqlock/browser)
 * says a capability gives, and its grade. The wording follows the catalog.
 */
const CAPABILITIES = {
  "browser.events": ["Low", "Theme, window focus, settings opened and closed, startup and shutdown"],
  notify: ["Low", "Status-area notices, attributed to the plugin"],
  "clipboard.write": ["Low", "Write text to the clipboard during a click on its own control"],
  "theme.apply": ["Low", "Switch to one of its own themes"],
  "tabs.read": ["Medium", "Tab ids, order and state; no addresses, no titles"],
  "tabs.write": ["Medium", "Open, close, move, pin and mute tabs"],
  "workspaces.read": ["Medium", "Workspace and group names, icons and colours"],
  "workspaces.write": ["Medium", "Create, rename and restyle workspaces and groups"],
  "net:user": ["Medium", "HTTPS to hosts you enter in its settings, each confirmed"],
  "omnibox.keyword": ["Medium", "What you type in the address bar after its keyword or prefix, nothing else"],
  "files.pick": ["Medium", "A file you choose in the system file chooser, once"],
  "shield.lists": ["Medium", "Filter lists from its package, each off until you turn it on"],
  "page.styles": ["Medium", "Styles and element hiding on the sites it lists; reads nothing"],
  "page.rules": ["Medium", "Request rules on the sites it lists; never sees traffic"],
  "tabs.origins": ["High", "The origin of each tab and navigation"],
  "tabs.urls": ["High", "The full address and title of each tab and navigation"],
  "history.read": ["High", "The pages visited in this session"],
  "downloads.read": ["High", "Download names, sizes, states and source origins"],
  "shield.read": ["High", "What blocking did on a page"],
  "net:lan": ["High", "Connections to one host or device on the local network"],
  "page.redirect": ["High", "Redirects from the sites it lists to a fixed address"],
  "ui.html": ["High", "Draw interface pieces it replaces with HTML, in a renderer of its own"],
  "omnibox.suggest": ["Critical", "Everything you type in the address bar, as typed, for live suggestions"],
  "page.read": ["Critical", "A snapshot of the tab you used it on, once per click"],
  "clipboard.read": ["Critical", "Clipboard text, during a click on its own control"],
  "tabs.private": ["Critical", "Private tabs and private groups, as other tabs"],
  "page.scripts": ["Critical", "JavaScript of its own on the pages it lists"],
};

/**
 * A capability as the plugin pages list it: its name, grade and what it gives. `net:`
 * capabilities name their host. A capability the catalog above does not describe keeps
 * its name and no description (the page links the catalog), never an invented one.
 */
export function capability(name) {
  const known = CAPABILITIES[name];
  if (known) return { name, grade: known[0], gives: known[1] };
  if (name.startsWith("net:") && name.length > 4) return { name, grade: "Medium", gives: `HTTPS to ${name.slice(4)} only` };
  return { name, grade: null, gives: null };
}

/** The newest release by publication date, or null when there is none. */
export function latest(releases) {
  return [...releases].sort((a, b) => Date.parse(b.published) - Date.parse(a.published))[0] ?? null;
}

/** Plugins with the most downloads first, then by name. */
export function byDownloads(plugins) {
  return [...plugins].sort((a, b) => b.downloads - a.downloads || a.name.localeCompare(b.name));
}

/** The URL path of a plugin's page: its id, which the index restricts to lowercase letters, digits, dots, hyphens and underscores. */
export function pluginPath(id) {
  return `/marketplace/${id}/`;
}

/** RFC 4648 base32 of `bytes`, without padding. */
function base32(bytes) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = ((buffer << 8) | byte) & 0xfff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += alphabet[(buffer >> bits) & 31];
    }
  }
  if (bits > 0) out += alphabet[(buffer << (5 - bits)) & 31];
  return out;
}

const grouped = (text) => text.match(/.{1,4}/g).join("-");

/**
 * A publisher key's fingerprint as the browser shows it (`package::key::Fingerprint` in
 * uqlock/commons): base32 of the SHA-256 of the key's 32 bytes, in groups of four. The
 * short form, the first 20 characters, is what the install card shows; the full one has
 * all 52. `keyHex` is the 64 hex digits the index carries.
 */
export function fingerprint(keyHex, { full = false } = {}) {
  if (!/^[0-9a-f]{64}$/.test(keyHex)) throw new Error(`not a publisher key: ${keyHex}`);
  const text = base32(createHash("sha256").update(Buffer.from(keyHex, "hex")).digest());
  return grouped(full ? text : text.slice(0, 20));
}

/** The URL path of a publisher's page: its key, since the name is only what the package states. */
export function publisherPath(keyHex) {
  return `/marketplace/publishers/${keyHex}/`;
}

/**
 * The marketplace's publishers, one per key (a name is only what a package states, so
 * two keys under one name are two publishers): the names their packages state, their
 * plugins by downloads, and their total downloads. Most downloaded first, then by name.
 */
export function publishers(plugins) {
  const byKey = new Map();
  for (const plugin of plugins) {
    const entry = byKey.get(plugin.key) ?? { key: plugin.key, names: [], plugins: [], downloads: 0 };
    if (!entry.names.includes(plugin.publisher)) entry.names.push(plugin.publisher);
    entry.plugins.push(plugin);
    entry.downloads += plugin.downloads;
    byKey.set(plugin.key, entry);
  }
  return [...byKey.values()]
    .map((p) => ({ ...p, plugins: byDownloads(p.plugins) }))
    .sort((a, b) => b.downloads - a.downloads || a.names[0].localeCompare(b.names[0]));
}

/**
 * Categories by what a manifest contributes (`contributes` in the plugin manifest): the
 * marketplace has no categories of its own, so a plugin is filed by what it adds to the
 * browser. Contributions every kind of plugin may have (settings, commands, menus,
 * hotkeys, data sources) file it nowhere.
 */
const CATEGORY_OF = {
  omnibox: "Address bar",
  themes: "Themes",
  widgets: "Widgets",
  filter_lists: "Blocking",
  rule_resources: "Blocking",
  content_scripts: "Pages",
};

/** A plugin's categories, in the order above; `Other` when its contributions file it nowhere. */
export function categories(plugin) {
  const found = Object.entries(CATEGORY_OF)
    .filter(([kind]) => (plugin.contributes ?? []).includes(kind))
    .map(([, name]) => name);
  const unique = [...new Set(found)];
  return unique.length ? unique : ["Other"];
}

/** Permission levels from the least to the most a plugin may see, as the filters list them. */
export const LEVELS = ["None", "Low", "Medium", "High", "Critical", "Ungraded"];

/**
 * The highest grade among everything a plugin may ask for, required or optional: `None`
 * when it asks for nothing, `Ungraded` when a capability is not in the catalog above.
 */
export function level(plugin) {
  const all = [...plugin.capabilities.required, ...plugin.capabilities.optional].map((c) => capability(c).grade);
  if (all.length === 0) return "None";
  if (all.includes(null)) return "Ungraded";
  return LEVELS[Math.max(...all.map((g) => LEVELS.indexOf(g)))];
}

/** When the listed version was published, or null when the marketplace does not say (packages in its tree). */
export function updated(plugin) {
  return plugin.versions.find((v) => v.version === plugin.version)?.published ?? null;
}

/** When the first version was published, or null when the marketplace does not say. */
export function released(plugin) {
  return plugin.versions.at(-1)?.published ?? null;
}

