# Nyzuri Browser website

The website of [Nyzuri Browser](https://github.com/uqlock/browser): what it is, downloads,
the official marketplace's plugins by downloads with a page for each, and a start for
plugin authors.

The site is built with [Astro](https://astro.build) into static files (`dist/`). Release
data, download counts and the marketplace's plugins are read once, when the site is
built, from GitHub, so visitors' browsers ask nothing of GitHub or anyone else: no
CDN, analytics, remote fonts or embeds. The counts are as of the last build, and the
footer says when that was.

## Build

Needs Node.js 22.23.4 or newer (Astro 7's minimum).

```sh
npm ci
npm test               # the data checks, the formatting helpers and builds from fixture data
npm run build          # dist/, the site to deploy (reads GitHub)
npm run check          # static checks of dist/: links, ids, no inline code, the policy
npm run dev            # a local server with live reload
npm run preview        # serves dist/ as built
```

`GITHUB_TOKEN`, if set, raises the GitHub API's rate limit (60 requests an hour without
it; a build makes about ten). Locally: `GITHUB_TOKEN=$(gh auth token) npm run build`. A
token with no scopes, or read-only access to public repositories, is enough.

A failure to read or verify the data stops the build: a page is never built on data that
is missing or did not pass its checks. Tests build from fixture data instead
(`SITE_DATA_FIXTURE`, set only by `test/site.test.mjs`).

Astro's telemetry is turned off in every npm script (`ASTRO_TELEMETRY_DISABLED=1`).

## Layout

- `src/pages/`: the home page, `download`, `marketplace` (and one page per plugin under
  `marketplace/<id>/`, with the icon from its package), `developers`, `404`, `robots.txt`
  and `data.json` (the data the build used, without icons).
- `src/content/docs/docs/`: the documentation under `/docs/`, built with
  [Starlight](https://starlight.astro.build) (navigation in `src/docs-sidebar.mjs`, look
  in `src/styles/docs.css`, search by Pagefind, built into `/pagefind/`).
  `src/integrations/docs-policy.mjs` moves the scripts and `style` attributes Starlight
  writes inline into files, so the docs keep the same policy as the rest of the site,
  with one addition: `'wasm-unsafe-eval'`, which Pagefind's WebAssembly needs (the
  `/docs/*` and `/pagefind/*` rules of `public/_headers`).
- `src/layouts/Base.astro`: the head, the navigation and the footer of every page but
  the docs.
- `src/lib/`: the data, read once per build (`site-data.mjs`), and how pages write sizes,
  counts, dates and plugin capabilities (`format.mjs`).
- `scripts/data.mjs`: reads GitHub releases and the official marketplace, and verifies
  them (see below).
- `src/pages/marketplace/publishers/`: one page per publisher key, with the fingerprint
  the browser shows for it.
- `src/scripts/`: the pages' motion (GSAP, from npm, bundled into `/_astro/`):
  `home.ts` for the home page's story, `pages.ts` for the other pages; `fx/` the
  grain-gradient background behind the screenshots (`grounds.ts` gives it the brand's
  blues). `public/js/motion.js` only marks, before the first paint, that the page may
  move; with reduced motion nothing moves and every page is laid out still.
- `src/components/`: the drawn logo (`Logo.astro`, its paths taken from the brand's
  SVGs), screenshots as AVIF and WebP (`Shot.astro`), the interface icons
  (`Icon.astro`), plugin cards and icons.
- `src/data/night.json`: the first bytes of the sealed files of a throwaway profile,
  blurred into a texture on the home page.
- `public/brand/`: the brand's files, copied unedited, and the transparent mark derived
  from them; `public/css/site.css` the one stylesheet; `public/img/` crops of the
  browser's screenshots, made by `scripts/screenshots.sh` (`SHOTS=<folder of PNGs> sh
  scripts/screenshots.sh`); `public/fonts/` the self-hosted fonts with their licences.
- `scripts/check.mjs` checks the built site, the documentation included: every link
  inside the site must name a built file, and a fragment an id on that page.
- `public/_headers`: the Content-Security-Policy and other headers. Every page also
  states the policy in a meta tag (all but `frame-ancestors`, which only a header can
  carry); `npm run check` fails if the two differ, or if a page has an inline script,
  style or event handler.
- `site.config.json`: the site's address (`siteUrl`, used for canonical links, share
  tags and the sitemap), the repositories, the marketplace's key and the plugins the
  marketplace page features.

## The marketplace

The build reads `index.json` and `index.json.sig` from the official marketplace
(`registryBase` in `site.config.json`). While there is no index, the marketplace page
says so. Once there is one, it is shown only if its signature verifies with the key in
`officialKey` (the marketplace's public key, 64 hex digits, the same the browser has
compiled in), the index names that key, and it has not expired; any other index stops
the build. Each listed package is downloaded from where the browser would fetch it and
must match the index's size and SHA-256; its manifest gives the plugin's homepage, the
capabilities it asks for and its icon. Downloads are those of the release assets of
`registryRepo` named `<id>-<version>.nlplugin`, summed over versions; each version's
publication date is its release's.

Those downloads are what the pages show, so the build does not add to them on every
run: it keeps each package and image it downloads in `node_modules/.astro/uqlock-site/`
(or `SITE_CACHE_DIR`), named by its SHA-256, and later builds take a file from there
when its size and digest are the signed ones. The build log says how many files it
downloaded and how many it took from the cache. A build with an empty cache downloads
each listed package (and image) once. CI keeps the folder with `actions/cache`; on
Cloudflare Pages it lasts only with the project's build cache turned on (Settings,
Build, Build cache), which keeps `node_modules/.astro` for Astro and drops it seven
days after its last use.

Covers and screenshots come from `media.json`, which the marketplace signs with the same
key over its own domain (`marketmaker media set`). Without it every plugin gets a cover
made from its icon. With it, entries for another version or package than the listed one
are left out, and anything else that does not verify stops the build. Each image is
downloaded from beside its package, at most its signed size, and must match its signed
size and SHA-256; its first bytes must say the signed type (PNG, JPEG or WebP; never
SVG), and sharp must decode it, with a pixel limit, to the signed dimensions and one
frame. The pages serve WebP files the build encodes from it at the widths they draw
(`/marketplace/<id>/cover-<width>.webp`, `screenshot-<n>-<width>.webp`), never the
downloaded bytes. Which plugins the page features is `featured` in `site.config.json`.

## Deploying on Cloudflare Pages

Create a Pages project connected to this repository (Workers & Pages, Create, Pages,
Connect to Git) with:

| Setting | Value |
| --- | --- |
| Framework preset | Astro (or None) |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Root directory | (empty) |
| Environment variable `NODE_VERSION` | `24` (at least 22.23.4) |
| Environment variable `GITHUB_TOKEN` | optional, a read-only token (encrypted) |

`dist/` holds `_headers` and `_redirects` (the old `.html` addresses), which Pages
applies. Add the custom domain under the project's Custom domains, and set `siteUrl` in
`site.config.json` to it.

Download counts change only when the site is built again, so it is also rebuilt daily:

1. In the Pages project, Settings, Builds, Deploy hooks: add a hook for the `main` branch
   and copy its URL.
2. In this repository on GitHub, Settings, Secrets and variables, Actions: add a
   repository secret `CLOUDFLARE_DEPLOY_HOOK_URL` with that URL.

`.github/workflows/rebuild.yml` then asks Pages for a build every day at 05:17 UTC (and
on demand from the Actions tab). Without the secret the workflow fails and says so.

## License

Licensed under either of [Apache License, Version 2.0](LICENSE-APACHE) or
[MIT license](LICENSE-MIT) at your option. Third-party parts keep their own terms:

- Fonts: Familjen Grotesk and IBM Plex Mono, SIL Open Font License 1.1
  (`public/fonts/OFL-*.txt`). Familjen Grotesk's tight, upright grotesque suits large
  editorial headlines without competing with the drawn wordmark.
- Icons: MingCute, the set the browser's own interface uses, Apache License 2.0
  (`public/licenses/mingcute.txt`); the paths are inlined in `src/components/Icon.astro`.
- Animation: GSAP 3.15.1 (npm `gsap`), bundled into the built pages, under GreenSock's
  Standard "no charge" license (https://gsap.com/standard-license): free on any site,
  not open source, and its notices are kept in the bundle (`astro.config.mjs`).
- The grain-gradient background (`src/scripts/fx/`) comes from the tasteskill 2.5.1
  design kit, which states no licence of its own.
