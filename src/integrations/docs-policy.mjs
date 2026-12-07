// Keeps the documentation (/docs/) within the site's Content-Security-Policy. Starlight and
// Expressive Code write inline scripts and `style` attributes into their pages, which a
// policy without 'unsafe-inline' refuses. After the build, this moves each inline script
// into a file of its own (loaded from the same place in the page, so it runs at the same
// moment) and each `style` attribute into a class of one generated stylesheet, then states
// the docs' policy (the `/docs/*` rule of public/_headers) in a meta tag of every page.
// Anything it cannot move safely stops the build.

import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Where moved scripts and styles are written, under the built site. */
const OUT_DIR = "docs/_inline";

/**
 * Style declarations other than custom properties that Starlight writes, and what becomes
 * of each. A custom property (`--x: y`) moves to a class unchanged; anything not listed
 * here stops the build, since a class cannot always stand in for an inline style.
 */
const KNOWN_DECLARATIONS = [
  // The search dialog's reset. Inline it beat Starlight's own rules, so the class keeps
  // that with !important; no script changes it later.
  { element: "dialog", declaration: "padding: 0", action: "important" },
  // The search button's Ctrl+K hint, hidden until the script right after it has set the
  // platform's key and cleared the inline style. That script runs before the page is
  // first drawn (it is parser-blocking), so the hint is shown from the start instead.
  { element: "kbd", declaration: "display: none", action: "drop" },
];

/** Reads the policy of one rule (`/*` or `/docs/*`) of a `_headers` file. */
export function policyOf(headers, rule) {
  const blocks = headers.split(/\n(?=\S)/);
  const block = blocks.find((b) => b.split("\n")[0].trim() === rule);
  const policy = block?.match(/^\s+Content-Security-Policy:\s*(.+)$/m)?.[1]?.trim();
  if (!policy) throw new Error(`public/_headers has no Content-Security-Policy for ${rule}`);
  return policy;
}

const sha = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);
const escapeAttr = (text) => text.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

/** One start tag, with quoted attribute values that may hold `>`. */
const TAG = /<[a-zA-Z][\w:-]*(?:\s+[^\s=>"'/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?)*\s*\/?>/g;

/** Splits a style attribute's value into declarations, trimmed, without empty ones. */
function declarations(style) {
  return style
    .split(";")
    .map((d) => d.trim().replace(/\s*:\s*/, ": "))
    .filter(Boolean);
}

/**
 * Rewrites one page: returns its new HTML. `scripts` collects moved scripts by file name,
 * `classes` the generated class rules by class name.
 */
export function rewritePage(html, file, { scripts, classes, policy, stylesheet }) {
  const fail = (what) => {
    throw new Error(`${file}: ${what}`);
  };
  let out = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (whole, attrs, body) => {
    if (/\ssrc=/i.test(attrs) || /type="application\/ld\+json"/i.test(attrs)) return whole;
    if (/type="module"/i.test(attrs)) fail("has an inline module script, which cannot move without changing when it runs");
    const name = `${sha(body)}.js`;
    scripts.set(name, body);
    return `<script${attrs} src="/${OUT_DIR}/${name}"></script>`;
  });
  if (/<style\b/i.test(out)) fail("has a <style> element");
  out = out.replace(TAG, (tag) => {
    const style = tag.match(/\sstyle="([^"]*)"/);
    if (!style) return tag;
    const element = tag.match(/^<([a-zA-Z][\w:-]*)/)[1].toLowerCase();
    const known = (declaration) =>
      KNOWN_DECLARATIONS.find((k) => k.element === element && k.declaration === declaration)?.action;
    const kept = [];
    for (const declaration of declarations(style[1].replaceAll("&quot;", '"').replaceAll("&amp;", "&"))) {
      if (declaration.startsWith("--")) kept.push(declaration);
      else if (known(declaration) === "important") kept.push(`${declaration} !important`);
      else if (known(declaration) !== "drop") fail(`has a style attribute on <${element}> that cannot move to a class: ${declaration}`);
    }
    let rewritten = tag.replace(style[0], "");
    if (kept.length === 0) return rewritten;
    const rule = kept.join(";");
    const name = `s-${sha(rule).slice(0, 10)}`;
    classes.set(name, rule);
    const classAttr = rewritten.match(/\sclass="([^"]*)"/);
    if (classAttr) return rewritten.replace(classAttr[0], ` class="${classAttr[1]} ${name}"`);
    return rewritten.replace(/^(<[a-zA-Z][\w:-]*)/, `$1 class="${name}"`);
  });
  if (/<[^>]+\son[a-z]+=/i.test(out)) fail("has an inline event handler");
  const meta = `<meta http-equiv="Content-Security-Policy" content="${escapeAttr(policy)}">`;
  if (!/<meta charset="utf-8"\s*\/?>/i.test(out)) fail("has no <meta charset> to put the policy after");
  out = out.replace(/(<meta charset="utf-8"\s*\/?>)/i, `$1${meta}`);
  // The generated classes come last, after every stylesheet of the page, as inline styles did.
  if (!out.includes("</head>")) fail("has no </head>");
  return out.replace("</head>", `<link rel="stylesheet" href="/${OUT_DIR}/${stylesheet}"></head>`);
}

/** The Astro integration: runs on the built site, on the pages under docs/ only. */
export default function docsPolicy() {
  return {
    name: "docs-policy",
    hooks: {
      "astro:build:done": async ({ dir, logger }) => {
        const dist = fileURLToPath(dir);
        const headers = await readFile(path.join(dist, "_headers"), "utf8");
        // A meta tag cannot carry frame-ancestors; the header does.
        const policy = policyOf(headers, "/docs/*").replace(/;\s*frame-ancestors 'none'/, "");
        const pages = (await readdir(path.join(dist, "docs"), { recursive: true }))
          .filter((f) => f.endsWith(".html"))
          .map((f) => path.join(dist, "docs", f));
        const scripts = new Map();
        const classes = new Map();
        const htmls = new Map();
        for (const page of pages) htmls.set(page, await readFile(page, "utf8"));
        // The stylesheet's name depends on every page's classes, so collect them first.
        const probe = { scripts: new Map(), classes, policy, stylesheet: "" };
        for (const [page, html] of htmls) rewritePage(html, path.relative(dist, page), probe);
        const css = [...classes].sort().map(([name, rule]) => `.${name}{${rule}}`).join("\n") + "\n";
        const stylesheet = `${sha(css)}.css`;
        const out = path.join(dist, OUT_DIR);
        await mkdir(out, { recursive: true });
        await writeFile(path.join(out, stylesheet), css);
        for (const [page, html] of htmls) {
          await writeFile(page, rewritePage(html, path.relative(dist, page), { scripts, classes, policy, stylesheet }));
        }
        for (const [name, body] of scripts) await writeFile(path.join(out, name), body);
        logger.info(`${pages.length} pages: ${scripts.size} scripts and ${classes.size} style classes moved out of the HTML`);
      },
    },
  };
}
