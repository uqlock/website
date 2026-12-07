# Nyzuri Browser website

The website of [Nyzuri Browser](https://github.com/uqlock/browser): what it is, downloads,
the official marketplace's plugins by downloads, and a start for plugin authors.

The pages are static HTML and CSS with no script. Release data and download counts are
read once, when the site is built, from the GitHub API, so visitors' browsers ask
nothing of GitHub; the counts are as of the last build, and the footer says when that
was.

## Build

Needs Node.js 22.12 or newer; there are no dependencies.

```sh
npm ci
npm test               # the data checks and the page rendering
npm run build          # dist/, the site to deploy
npm run check          # static checks of dist/: links, no scripts, the policy
```

`GITHUB_TOKEN`, if set, raises the GitHub API's rate limit; without it a few builds an
hour work.

A failure to read the data stops the build: a page is never built on data that is
missing or did not pass its checks.

## The marketplace

The build reads `index.json` and `index.json.sig` from the official marketplace
(`registryBase` in `site.config.json`). While there is no index, the marketplace page
says so. Once there is one, it is shown only if its signature verifies with the key in
`officialKey` (the marketplace's public key, 64 hex digits, the same the browser has
compiled in), the index names that key, and it has not expired; any other index stops
the build. Downloads are those of the release assets of `registryRepo` named
`<id>-<version>.nlplugin`, summed over versions.

## Deploying

`dist/` is the whole site, including `_headers`, which hosts such as Cloudflare Pages
read. Download counts change only when the site is built again, so deploy on a schedule
(daily, for example) as well as on pushes.

## License

Licensed under either of [Apache License, Version 2.0](LICENSE-APACHE) or
[MIT license](LICENSE-MIT) at your option.
