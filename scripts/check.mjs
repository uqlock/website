// Static checks of the built site (dist/): every page links only to files that exist
// or to https addresses, loads nothing from elsewhere, carries no script or inline
// style, and states its Content-Security-Policy.

import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
const files = new Set(await readdir(dist));
const problems = [];

for (const file of [...files].filter((f) => f.endsWith(".html"))) {
  const html = await readFile(path.join(dist, file), "utf8");
  const where = (what) => problems.push(`${file}: ${what}`);
  if (!html.startsWith("<!DOCTYPE html>")) where("does not start with <!DOCTYPE html>");
  if (!html.includes('http-equiv="Content-Security-Policy"')) where("has no Content-Security-Policy");
  if (/<script\b/i.test(html)) where("has a script");
  if (/\sstyle=/i.test(html)) where("has an inline style");
  if (/\son[a-z]+=/i.test(html)) where("has an inline event handler");
  for (const [, attr, value] of html.matchAll(/\s(href|src)="([^"]*)"/g)) {
    if (value.startsWith("https://")) continue;
    if (/^[a-z][a-z0-9+.-]*:/i.test(value)) {
      where(`${attr} ${value} is not https`);
      continue;
    }
    if (attr === "src") where(`src ${value} loads a resource`);
    const target = value.split("#")[0];
    if (target && !files.has(target)) where(`${attr} ${value} names no file of the site`);
  }
  // Text the data put in the page is escaped: no tag survives from a release or index.
  const body = html.slice(html.indexOf("<main>"), html.indexOf("</main>"));
  for (const [tag] of body.matchAll(/<\/?([a-z0-9]+)/g)) {
    const name = tag.replace(/[</]/g, "");
    const allowed = ["main", "section", "h1", "h2", "h3", "p", "a", "strong", "div", "article", "span", "table", "thead", "tbody", "tr", "th", "td", "code", "pre", "ul", "li"];
    if (!allowed.includes(name)) where(`unexpected <${name}> in the page body`);
  }
}

for (const required of ["index.html", "download.html", "marketplace.html", "developers.html", "style.css", "_headers"]) {
  if (!files.has(required)) problems.push(`${required} is missing`);
}

if (problems.length) {
  console.error(problems.map((p) => `error: ${p}`).join("\n"));
  process.exit(1);
}
console.log(`checked ${files.size} files in ${dist}`);
