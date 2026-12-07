// The site's pages as HTML strings, from the data `fetchData` read. Every value that
// comes from outside (release names, plugin names and descriptions) goes through `h`,
// and the pages carry no script: the Content-Security-Policy allows none.

const REPO = "https://github.com/uqlock/browser";
const DOCS = `${REPO}/blob/main`;

/** `value` as HTML text or attribute content. */
export function h(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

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

/** `2026-12-07T07:59:36Z` as `7 December 2026`. */
export function day(iso) {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

const PAGES = [
  ["index.html", "Home"],
  ["download.html", "Download"],
  ["marketplace.html", "Marketplace"],
  ["developers.html", "Developers"],
];

const ICON = `<svg class="mark" viewBox="0 0 64 64" aria-hidden="true"><rect x="8" y="8" width="48" height="48" rx="10" ry="10" fill="none" stroke="currentColor" stroke-width="4"/></svg>`;

function layout(file, title, body, data) {
  const nav = PAGES.map(
    ([href, label]) => `<a href="${href}"${href === file ? ' aria-current="page"' : ""}>${label}</a>`,
  ).join("");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<title>${h(title)}</title>
<meta name="description" content="Nyzuri Browser: a minimal, Linux-first web browser built on Chromium, with its own interface and none of Chrome's.">
<link rel="icon" href="icon.svg" type="image/svg+xml">
<link rel="icon" href="icon-32.png" sizes="32x32" type="image/png">
<link rel="stylesheet" href="style.css">
</head>
<body>
<header class="top">
<a class="brand" href="index.html">${ICON}<span>Nyzuri Browser</span></a>
<nav>${nav}<a href="${REPO}">Source</a></nav>
</header>
<main>
${body}
</main>
<footer>
<p>Nyzuri Browser is made by uqLock and is free software. Source, issues and releases are on <a href="https://github.com/uqlock">GitHub</a>. Report security issues privately as <a href="${DOCS}/SECURITY.md">SECURITY.md</a> describes.</p>
<p>Release data and download counts as of ${h(day(data.builtAt))}.</p>
</footer>
</body>
</html>
`;
}

const FEATURES = [
  [
    "Low memory with many tabs",
    "Background tabs are frozen after 30 seconds. Over the memory budget their memory is compressed into zram (with zram as swap), and only as a last resort are the least recently used tabs discarded; they reload when you come back.",
    `${DOCS}/README.md#what-works-today`,
  ],
  [
    "Hardened from the start",
    "Chromium's sandbox is always on, remote debugging is off, and switches that open debugging channels, load extensions or weaken isolation are refused on your profile.",
    `${DOCS}/README.md#what-works-today`,
  ],
  [
    "Saved passwords in a vault",
    "Passwords are sealed in a keyring that unlocks with a passphrase, a FIDO2 security key or this computer's TPM with a PIN, and the profile holds none of them in plain form.",
    `${DOCS}/docs/security/claims.md`,
  ],
  [
    "Blocking built in",
    "Ads and trackers are blocked with Brave's adblock engine. EasyList and EasyPrivacy are on by default; lists are downloaded over HTTPS, checked and refreshed daily.",
    `${DOCS}/docs/adr/0011-cosmetic-filtering-and-filter-list-updates.md`,
  ],
  [
    "Private tabs and containers",
    "Private tabs keep cookies, storage and cache in memory, apart from other tabs. Containers are named sessions with cookies and storage of their own.",
    `${DOCS}/docs/adr/0007-session-isolation.md`,
  ],
  [
    "Sync on your own storage",
    "Bookmarks, settings, themes and shortcuts, end-to-end encrypted, through a folder or a WebDAV server you connect. Off by default.",
    `${DOCS}/docs/adr/0057-sync-on-the-users-own-storage.md`,
  ],
  [
    "Themes with rules",
    "Themes change everything the browser draws, never web pages. Values that would make text unreadable are refused rather than applied.",
    `${DOCS}/docs/themes.md`,
  ],
  [
    "Plugins in their own sandbox",
    "Plugins run in host processes of their own, with only the permissions you grant, and are installed from signed packages.",
    `${DOCS}/docs/plugins/overview.md`,
  ],
];

export function home(data) {
  const latest = data.releases[0];
  const cards = FEATURES.map(
    ([title, text, link]) => `<article class="card"><h3>${h(title)}</h3><p>${h(text)}</p><a href="${h(link)}">How it works</a></article>`,
  ).join("\n");
  const body = `<section class="hero">
<h1>A quiet browser that keeps your tabs light and your data yours.</h1>
<p class="lead">Nyzuri Browser is a minimal, Linux-first desktop web browser. It uses Chromium's engine for compatibility and its sandbox for security, and none of Chrome's or Google's interface.</p>
<p class="status"><strong>Early development.</strong> Test builds are published as pre-releases; they can lose data, so keep another browser for anything important.</p>
<p class="actions"><a class="button" href="download.html">${latest ? `Download ${h(latest.tag)}` : "Download"}</a><a class="button quiet" href="${REPO}">Source code</a></p>
</section>
<section>
<h2>What it does today</h2>
<div class="grid">
${cards}
</div>
<p class="more">The full list, with what is still missing, is in the <a href="${DOCS}/README.md">README</a> and the <a href="${DOCS}/docs/known-issues.md">known issues</a>.</p>
</section>`;
  return layout("index.html", "Nyzuri Browser", body, data);
}

function assetRows(release) {
  return release.assets
    .map(
      (asset) =>
        `<tr><td><a href="${h(asset.url)}">${h(asset.name)}</a></td><td class="num">${h(size(asset.size))}</td><td class="num">${h(count(asset.downloads))}</td></tr>`,
    )
    .join("\n");
}

export function download(data) {
  const [latest, ...older] = data.releases;
  const current = latest
    ? `<section>
<h2>${h(latest.name)}</h2>
<p>${latest.prerelease ? "Pre-release" : "Release"} of ${h(day(latest.published))}, for x86_64 Linux. <a href="${h(latest.url)}">Release notes</a></p>
<table>
<thead><tr><th>File</th><th class="num">Size</th><th class="num">Downloads</th></tr></thead>
<tbody>
${assetRows(latest)}
</tbody>
</table>
<p>Check a download against <code>SHA256SUMS</code>: <code>sha256sum --check --ignore-missing SHA256SUMS</code>. The AppImage installs and updates itself; the <code>.deb</code> and <code>.rpm</code> install as system packages. The <a href="${DOCS}/docs/testing-guide.md">testing guide</a> explains each format, how to back up the profile and how to report what you find.</p>
</section>`
    : `<section><h2>No release yet</h2><p>No build has been published. Follow the <a href="${REPO}/releases">releases page</a>.</p></section>`;
  const history = older.length
    ? `<section><h2>Earlier releases</h2><ul class="plain">${older
        .map((r) => `<li><a href="${h(r.url)}">${h(r.name)}</a>, ${h(day(r.published))}</li>`)
        .join("")}</ul></section>`
    : "";
  const body = `<section class="hero small">
<h1>Download</h1>
<p class="lead">Builds for x86_64 Linux. Linux 5.3 or newer with unprivileged user namespaces; memory compression needs cgroup v2 and zram as the only swap. The <a href="${DOCS}/README.md#requirements">requirements</a> list the rest.</p>
</section>
${current}
${history}`;
  return layout("download.html", "Download Nyzuri Browser", body, data);
}

export function marketplace(data) {
  const how = `<section>
<h2>How marketplaces work</h2>
<p>A marketplace is a signed index of plugins. The browser checks the index's signature with a key it pins when you add the marketplace, refuses an index that is older than the last one it accepted or has expired, and installs a package only if it is exactly the listed file (size and SHA-256) from the listed publisher, after every check any package gets. The official marketplace is compiled into the browser with its address and key, so it needs no setup; builds made before it was published list it as not available. See <a href="${DOCS}/docs/plugins/marketplaces.md">marketplaces</a>.</p>
</section>`;
  let list;
  if (data.marketplace === null) {
    list = `<section>
<h2>Not published yet</h2>
<p>The official marketplace has not published its index yet. Until it does, plugins are installed from package files: Settings, Plugins, Install a plugin. The first plugins are on GitHub: <a href="https://github.com/uqlock/plugin-bangs">Bangs</a>, <a href="https://github.com/uqlock/plugin-calculator">Calculator</a> and <a href="https://github.com/uqlock/plugin-themes">Theme Pack</a>.</p>
</section>`;
  } else {
    const rows = data.marketplace.plugins
      .map(
        (p) => `<article class="card plugin"><h3>${h(p.name)} <span class="version">${h(p.version)}</span></h3><p>${h(p.description)}</p><p class="meta">${h(p.publisher)} · ${h(count(p.downloads))} ${p.downloads === 1 ? "download" : "downloads"}</p></article>`,
      )
      .join("\n");
    list = `<section>
<h2>Most downloaded</h2>
<p class="meta">${h(data.marketplace.name)}, index of ${h(day(data.marketplace.generated))}. Install from the browser: Settings, Plugins, Marketplaces, Official.</p>
<div class="grid">
${rows || "<p>The index lists no plugins yet.</p>"}
</div>
</section>`;
  }
  const body = `<section class="hero small">
<h1>Marketplace</h1>
<p class="lead">Plugins and themes from the official marketplace, sorted by downloads.</p>
</section>
${list}
${how}`;
  return layout("marketplace.html", "Marketplace · Nyzuri Browser", body, data);
}

export function developers(data) {
  const body = `<section class="hero small">
<h1>Write a plugin</h1>
<p class="lead">Plugins add widgets, address-bar answers, commands, themes and more. They run in a sandboxed host process with only the permissions their users grant.</p>
</section>
<section>
<h2>Start</h2>
<p>You need Node.js 22.12 or newer, Rust through <a href="https://rustup.rs">rustup</a> to install the CLI, and the browser to try the result.</p>
<pre><code>cargo install --locked --git https://github.com/uqlock/devkit devkit
devkit new hello --id org.example.hello --template js-widget
npm --prefix hello install --save-dev @uqlock/widgets
devkit build hello            # writes hello/dist
devkit check hello/dist
nyzuri-browser --user-data-dir="$(mktemp -d)" --load-plugin="$PWD/hello/dist"   # a throwaway profile</code></pre>
<p>To publish, sign the package with a key of your own:</p>
<pre><code>devkit key new publisher.key  # asks for a passphrase
devkit pack hello/dist
devkit sign --key publisher.key org.example.hello-0.1.0.nlplugin</code></pre>
<p>Keep the key file and its passphrase safe: a lost key cannot be rotated.</p>
</section>
<section>
<h2>Reference</h2>
<ul class="plain links">
<li><a href="https://github.com/uqlock/devkit">devkit</a>: the CLI, its templates and the JavaScript SDK's sources</li>
<li><a href="https://www.npmjs.com/package/@uqlock/widgets">@uqlock/widgets</a>: the JavaScript SDK on npm</li>
<li><a href="${DOCS}/docs/plugins/overview.md">Plugins overview</a> and <a href="${DOCS}/docs/plugins/packages.md">packages</a></li>
<li><a href="${DOCS}/docs/plugins/permissions.md">Permissions</a> and <a href="${DOCS}/docs/plugins/host-api.md">the host API</a></li>
<li><a href="${DOCS}/docs/plugins/widgets.md">Widgets</a> and <a href="${DOCS}/docs/plugins/events-and-contributions.md">events and contributions</a></li>
<li><a href="${DOCS}/docs/themes.md">Themes</a>: the <code>theme.json</code> format and its rules</li>
<li><a href="https://github.com/uqlock/marketmaker">marketmaker</a>: run a marketplace of your own</li>
</ul>
<p>Examples: <a href="https://github.com/uqlock/plugin-bangs">Bangs</a> and <a href="https://github.com/uqlock/plugin-calculator">Calculator</a> (address-bar plugins in TypeScript), <a href="https://github.com/uqlock/plugin-themes">Theme Pack</a> (themes only).</p>
</section>`;
  return layout("developers.html", "Developers · Nyzuri Browser", body, data);
}

/** Every page, as `[file, html]`. */
export function render(data) {
  return [
    ["index.html", home(data)],
    ["download.html", download(data)],
    ["marketplace.html", marketplace(data)],
    ["developers.html", developers(data)],
  ];
}
