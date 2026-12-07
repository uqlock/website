// Static checks of the built site (dist/): every page states the Content-Security-Policy
// that public/_headers sends, runs no inline script and carries no inline style or event
// handler, loads every resource from the site itself, and links only to https addresses
// or to files and ids that exist.

import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hasAttribute, policyOf, startTags } from "../src/integrations/docs-policy.mjs";

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
// Folders whose names start with a dot (a checker's scratch files) are not part of the site.
const files = new Set(
  (await readdir(dist, { recursive: true }))
    .map((f) => f.split(path.sep).join("/"))
    .filter((f) => !f.split("/").some((part) => part.startsWith("."))),
);
const problems = [];
/** Links into the docs, which the docs branch writes: the start page and the publishing guide. */
const DOCS_LINKS = new Set(["/docs/", "/docs/plugins/publish/"]);

// The policy the headers send; a meta tag cannot carry frame-ancestors, so pages state the rest.
// The documentation (/docs/*) and its search index (/pagefind/*) have a policy of their own,
// which also allows Pagefind's WebAssembly (compiled in a worker, which takes the policy of
// its own script's response); each rule detaches the site-wide header first.
const headers = await readFile(path.join(dist, "_headers"), "utf8");
const metaPolicy = (rule) => {
  try {
    return policyOf(headers, rule).replace(/;\s*frame-ancestors 'none'/, "");
  } catch (error) {
    problems.push(error.message);
  }
};
const sitePolicy = metaPolicy("/*");
const docsPolicy = metaPolicy("/docs/*");
for (const rule of ["/docs/*", "/pagefind/*"]) {
  if (!headers.includes(`\n${rule}\n  ! Content-Security-Policy\n`)) problems.push(`_headers: the ${rule} rule does not detach the site-wide Content-Security-Policy first`);
  else if (metaPolicy(rule) !== docsPolicy) problems.push(`_headers: the ${rule} policy differs from the /docs/* one`);
}

/** The file a site path names: `/a/` is `a/index.html`. */
function fileOf(urlPath) {
  const clean = decodeURIComponent(urlPath.replace(/^\//, ""));
  return clean === "" || clean.endsWith("/") ? `${clean}index.html` : clean;
}

const pages = new Map();
for (const file of [...files].filter((f) => f.endsWith(".html"))) {
  pages.set(file, await readFile(path.join(dist, file), "utf8"));
}
const ids = (html) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));

for (const [file, html] of pages) {
  const where = (what) => problems.push(`${file}: ${what}`);
  if (!/^<!DOCTYPE html>/i.test(html)) where("does not start with <!DOCTYPE html>");
  const meta = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/)?.[1]?.replaceAll("&#39;", "'");
  if (!meta) where("has no Content-Security-Policy meta tag");
  else if (meta !== (file.startsWith("docs/") ? docsPolicy : sitePolicy)) where(`its Content-Security-Policy differs from _headers: ${meta}`);
  // Tag by tag, so that markup held as text in an attribute (a code block's source) is not read as tags.
  const tags = startTags(html);
  for (const tag of tags.filter((t) => /^<script\b/i.test(t))) {
    if (/type="application\/ld\+json"/.test(tag)) continue;
    if (!/\ssrc="\/[^/]/.test(tag)) where(`runs an inline or remote script: ${tag}`);
  }
  if (tags.some((t) => /^<style\b/i.test(t))) where("has a <style> element");
  if (tags.some((t) => hasAttribute(t, /style/))) where("has an inline style attribute");
  if (tags.some((t) => hasAttribute(t, /on[a-z]+/))) where("has an inline event handler");
  for (const [, srcset] of html.matchAll(/\ssrcset="([^"]*)"/gi)) {
    for (const candidate of srcset.split(",")) {
      const url = candidate.trim().split(/\s+/)[0];
      if (!url.startsWith("/") || url.startsWith("//")) where(`srcset ${url} is not a file of the site`);
      else if (!files.has(fileOf(url))) where(`srcset ${url} names no file of the site`);
    }
  }
  for (const [, tag, attr, value] of html.matchAll(/<([a-z]+)\b[^>]*?\s(href|src|content)="([^"]*)"/gi)) {
    if (attr === "content") continue;
    if (/^[a-z][a-z0-9+.-]*:/i.test(value)) {
      if (!value.startsWith("https://")) where(`${attr} ${value} is not https`);
      // Only links leave the site; a canonical link names the page's own address.
      else if (tag !== "a" && !html.includes(`<link rel="canonical" href="${value}"`)) where(`<${tag}> loads ${value} from elsewhere`);
      continue;
    }
    // The docs (/docs/) are built from another branch into the same site; until they
    // are merged, links into them cannot be checked here. Only these are allowed.
    if (tag === "a" && DOCS_LINKS.has(value)) continue;
    const [target, fragment] = value.split("#");
    const resolved = target === "" ? file : target.startsWith("/") ? fileOf(target) : path.posix.join(path.posix.dirname(file), fileOf(target));
    if (!files.has(resolved)) { where(`${attr} ${value} names no file of the site`); continue; }
    if (fragment && pages.has(resolved) && !ids(pages.get(resolved)).has(fragment)) where(`${attr} ${value}: no id ${fragment} there`);
  }
}

for (const file of [...files].filter((f) => f.endsWith(".css"))) {
  const css = await readFile(path.join(dist, file), "utf8");
  for (const [, url] of css.matchAll(/url\(\s*["']?([^"')]+)/g)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(url) && !url.startsWith("data:")) problems.push(`${file}: loads ${url} from elsewhere`);
  }
  if (/@import\s+(url\()?["']?https?:/i.test(css)) problems.push(`${file}: imports a remote stylesheet`);
}

for (const required of ["index.html", "download/index.html", "marketplace/index.html", "developers/index.html", "404.html", "docs/index.html", "docs/plugins/publish/index.html", "pagefind/pagefind.js", "_headers", "robots.txt", "sitemap-index.xml", "data.json", "share.jpg"]) {
  if (!files.has(required)) problems.push(`${required} is missing`);
}

if (problems.length) {
  console.error(problems.map((p) => `error: ${p}`).join("\n"));
  process.exit(1);
}
console.log(`checked ${pages.size} pages and ${files.size} files in ${dist}`);
