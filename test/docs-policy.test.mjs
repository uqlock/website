// The docs' post-build step: what Starlight writes inline leaves the HTML, and what cannot
// leave it safely stops the build.

import assert from "node:assert/strict";
import { test } from "node:test";
import { hasAttribute, policyOf, rewritePage, startTags } from "../src/integrations/docs-policy.mjs";

const POLICY = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'";
const page = (body) => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>`;
const rewrite = (html) => {
  const state = { scripts: new Map(), classes: new Map(), policy: POLICY, stylesheet: "x.css" };
  return { html: rewritePage(html, "docs/index.html", state), ...state };
};

test("an inline script moves to a file and keeps its attributes and place", () => {
  const { html, scripts } = rewrite(page('<p>a</p><script aria-hidden="true">run();</script><p>b</p>'));
  assert.equal(scripts.size, 1);
  const [[name, body]] = scripts;
  assert.equal(body, "run();");
  assert.match(html, new RegExp(`<p>a</p><script aria-hidden="true" src="/docs/_inline/${name}"></script><p>b</p>`));
});

test("scripts that already load a file, and JSON-LD, stay as they are", () => {
  const input = page('<script type="module" src="/_astro/a.js"></script><script type="application/ld+json">{}</script>');
  const { html, scripts } = rewrite(input);
  assert.equal(scripts.size, 0);
  assert.ok(html.includes('<script type="module" src="/_astro/a.js"></script>'));
  assert.ok(html.includes('<script type="application/ld+json">{}</script>'));
});

test("an inline module script stops the build", () => {
  assert.throws(() => rewrite(page('<script type="module">import "x";</script>')), /inline module script/);
});

test("custom properties in a style attribute become one shared class", () => {
  const { html, classes } = rewrite(page('<span class="a" style="--0:#82AAFF;--1:#3B61B0">x</span><i style="--0:#82AAFF;--1:#3B61B0">y</i>'));
  assert.equal(classes.size, 1);
  const [[name, rule]] = classes;
  assert.equal(rule, "--0: #82AAFF;--1: #3B61B0");
  assert.ok(html.includes(`<span class="a ${name}">x</span>`));
  assert.ok(html.includes(`<i class="${name}">y</i>`));
  assert.ok(!/\sstyle=/.test(html));
});

test("a style attribute with a quoted '>' in another attribute is still found", () => {
  const { html } = rewrite(page('<div data-x="a>b" style="--depth: 1;">x</div>'));
  assert.ok(!/\sstyle=/.test(html));
  assert.ok(html.includes('data-x="a>b"'));
});

test("the known Starlight declarations are kept or dropped as listed", () => {
  const { html, classes } = rewrite(page('<dialog style="padding: 0"></dialog><kbd class="k" style="display: none">K</kbd>'));
  assert.deepEqual([...classes.values()], ["padding: 0 !important"]);
  assert.ok(html.includes('<kbd class="k">K</kbd>'));
});

test("any other declaration stops the build, even a known one on another element", () => {
  assert.throws(() => rewrite(page('<div style="color: red">x</div>')), /cannot move to a class: color: red/);
  assert.throws(() => rewrite(page('<div style="display: none">x</div>')), /<div>.*display: none/);
});

test("style elements and inline event handlers stop the build", () => {
  assert.throws(() => rewrite(page("<style>p{}</style>")), /<style> element/);
  assert.throws(() => rewrite(page('<a href="/" onclick="x()">a</a>')), /event handler/);
});

test("the policy follows the charset and the generated stylesheet comes last in the head", () => {
  const { html } = rewrite(page(""));
  assert.ok(html.includes(`<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}">`));
  assert.ok(html.includes('<link rel="stylesheet" href="/docs/_inline/x.css"></head>'));
});

test("a rule's policy is read from _headers, and a missing one is an error", () => {
  const headers = "/*\n  Content-Security-Policy: a\n  X-Other: b\n\n/docs/*\n  ! Content-Security-Policy\n  Content-Security-Policy: c\n";
  assert.equal(policyOf(headers, "/*"), "a");
  assert.equal(policyOf(headers, "/docs/*"), "c");
  assert.throws(() => policyOf(headers, "/pagefind/*"), /no Content-Security-Policy for \/pagefind\/\*/);
});

test("markup held as text in an attribute is neither a script, a style nor a handler", () => {
  const code = '<div data-code="<script>x()</script> <b style=\'color:red\' onclick=\'y()\'> <Button onPress={f}>"><p>z</p></div>';
  const { html, scripts, classes } = rewrite(page(code));
  assert.equal(scripts.size, 0);
  assert.equal(classes.size, 0);
  assert.ok(html.includes(code));
});

test("tags are read one by one, skipping attribute values", () => {
  const tags = startTags('<a href="/" data-x="<b onclick=y>">t</a><i onclick="z()">');
  assert.deepEqual(tags, ['<a href="/" data-x="<b onclick=y>">', '<i onclick="z()">']);
  assert.equal(hasAttribute(tags[0], /on[a-z]+/), false);
  assert.equal(hasAttribute(tags[1], /on[a-z]+/), true);
  assert.equal(hasAttribute('<p data-style="x">', /style/), false);
});
