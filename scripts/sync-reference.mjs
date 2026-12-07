// Writes the documentation's reference tables (src/data/reference/*.json) from the
// browser's and the shared crates' sources, so the tables say what the code says. The JSON
// is committed, so the site's build needs no other repository; run this again after a
// browser release or a commons tag, and review the diff.
//
//   node scripts/sync-reference.mjs --browser <uqlock/browser checkout> --commons <uqlock/commons checkout>
//       [--release <tag>] [--next <ref>]
//
// --release is the browser's latest release (default: its newest tag); --next is what the
// next release will be built from (default: origin/main). Everything is read with
// `git show <ref>:<path>`, never from the working trees. The plugin manifest's parser was
// in the browser's repository at the release and is in uqlock/commons since; the next
// one is the commons tag that --next's Cargo.toml names.

import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "data", "reference");

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith("--") || argv[i + 1] === undefined) throw new Error(`usage: see the head of ${path.basename(fileURLToPath(import.meta.url))}`);
    out[argv[i].slice(2)] = argv[i + 1];
  }
  for (const required of ["browser", "commons"]) if (!out[required]) throw new Error(`--${required} is required`);
  return out;
}

const git = (repo, ...rest) => execFileSync("git", ["-C", repo, ...rest], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const show = (repo, ref, file) => git(repo, "show", `${ref}:${file}`);
const commit = (repo, ref) => git(repo, "rev-parse", `${ref}^{commit}`).trim();

/** The body of the first `{ ... }` block that starts at or after `start`, braces balanced. */
function block(text, start) {
  const open = text.indexOf("{", start);
  if (open < 0) throw new Error(`no block after offset ${start}`);
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return text.slice(open + 1, i);
  }
  throw new Error("unbalanced braces");
}

function mustFind(text, needle, what) {
  const at = text.indexOf(needle);
  if (at < 0) throw new Error(`cannot find ${what} (${needle})`);
  return at;
}

/** A Rust string literal's text: escapes and `\`-newline continuations resolved. */
function rustString(literal) {
  return literal
    .replace(/\\\n\s*/g, "")
    .replace(/\\"/g, '"')
    .replace(/\\n/g, "\n")
    .replace(/\\\\/g, "\\");
}

/** The capability catalog of crates/plugins/src/capabilities.rs. */
function parseCapabilities(source) {
  const body = block(source, mustFind(source, "pub enum Capability", "the Capability enum"));
  const variants = [];
  let docs = [];
  let name = null;
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("///")) docs.push(line.slice(3).trim());
    else if (line.startsWith("#[serde(rename")) name = line.match(/rename = "([^"]+)"/)[1];
    else if (/^[A-Z]\w*,$/.test(line)) {
      if (!name) throw new Error(`capability ${line} has no serde name`);
      variants.push({ variant: line.slice(0, -1), name, doc: docs.join(" ") });
      docs = [];
      name = null;
    }
  }
  const grades = new Map();
  const gradeBody = block(source, mustFind(source, "pub fn grade(self) -> Grade", "fn grade"));
  for (const [, arm, grade] of gradeBody.matchAll(/((?:\|?\s*Capability::\w+\s*)+)=>\s*Grade::(\w+)/g)) {
    for (const [, variant] of arm.matchAll(/Capability::(\w+)/g)) grades.set(variant, grade);
  }
  const alone = block(source, mustFind(source, "pub fn runs_alone(self)", "fn runs_alone"));
  const aloneGrade = alone.match(/self\.grade\(\) == Grade::(\w+)/)?.[1];
  const aloneExtra = new Set([...(alone.match(/matches!\([\s\S]*?\)/)?.[0] ?? "").matchAll(/Capability::(\w+)/g)].map((m) => m[1]));
  const order = ["Low", "Medium", "High", "Critical", "Sensitive"];
  const reveals = block(source, mustFind(source, "pub fn reveals_browsing_data(self)", "fn reveals_browsing_data"));
  const revealsFrom = reveals.match(/self\.grade\(\) >= Grade::(\w+)/)?.[1];
  const revealsExtra = new Set([...reveals.matchAll(/self == Capability::(\w+)/g)].map((m) => m[1]));
  if (!aloneGrade || !revealsFrom) throw new Error("runs_alone or reveals_browsing_data changed shape; update this script");
  return variants.map((v) => {
    const grade = grades.get(v.variant);
    if (!grade) throw new Error(`capability ${v.name} has no grade`);
    return {
      ...v,
      grade,
      runsAlone: grade === aloneGrade || aloneExtra.has(v.variant),
      revealsBrowsingData: order.indexOf(grade) >= order.indexOf(revealsFrom) || revealsExtra.has(v.variant),
    };
  });
}

/** The install card's plain words per capability (`text` in crates/plugins/src/consent/card.rs). */
function parseCardWords(source) {
  const body = block(source, mustFind(source, "pub fn text(capability: Capability)", "the card's text function"));
  const words = new Map();
  for (const [, variant, literal] of body.matchAll(/Capability::(\w+)\s*=>\s*\{?\s*"((?:[^"\\]|\\[\s\S])*)"/g)) {
    words.set(variant, rustString(literal));
  }
  return words;
}

/** The struct fields of the manifest's `raw` module: the JSON shape, before any rule. */
function parseManifestShape(source) {
  const raw = block(source, mustFind(source, "mod raw {", "the manifest's raw module"));
  const structs = {};
  const enums = {};
  for (const [, kind, name] of raw.matchAll(/pub (struct|enum) (\w+)\s*\{/g)) {
    const body = block(raw, raw.indexOf(`pub ${kind} ${name}`));
    if (kind === "enum") {
      const rename = raw.slice(Math.max(0, raw.indexOf(`pub enum ${name}`) - 200), raw.indexOf(`pub enum ${name}`)).match(/rename_all = "(\w+)"/)?.[1];
      enums[name] = [...body.matchAll(/^\s*(\w+),/gm)].map((m) => (rename === "lowercase" ? m[1].toLowerCase() : m[1]));
      continue;
    }
    if (name === "Probe") continue;
    const fields = [];
    let attrs = [];
    for (const rawLine of body.split("\n")) {
      const line = rawLine.trim();
      if (line.startsWith("#[")) attrs.push(line);
      else if (line.startsWith("pub ")) {
        const [, field, type] = line.match(/^pub (\w+): (.+),$/);
        const rename = attrs.join(" ").match(/rename = "([^"]+)"/)?.[1];
        const hasDefault = attrs.some((a) => /serde\([^)]*default/.test(a));
        fields.push({ name: rename ?? field, type, required: !hasDefault && !type.startsWith("Option<") });
        attrs = [];
      }
    }
    structs[name] = fields;
  }
  return { structs, enums };
}

/** The manifest's `pub const` limits, with their doc comments. */
function parseLimits(source) {
  const limits = [];
  const lines = source.split("\n");
  let docs = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.startsWith("///")) docs.push(line.slice(3).trim());
    else if (line.startsWith("pub const ")) {
      let decl = line;
      while (!decl.endsWith(";")) decl += " " + lines[++i].trim();
      const m = decl.match(/^pub const (\w+): ([^=]+)= ([\s\S]+);$/);
      if (m) limits.push({ name: m[1], type: m[2].trim(), value: m[3].replace(/\s*\/\/[^\n]*/g, "").replace(/\s+/g, " ").trim(), doc: docs.join(" ") });
      docs = [];
    } else if (line !== "" && !line.startsWith("//") && !line.startsWith("#[")) docs = [];
  }
  return limits;
}

const opts = args(process.argv.slice(2));
const browser = path.resolve(opts.browser);
const commons = path.resolve(opts.commons);
const release = opts.release ?? git(browser, "tag", "--sort=-creatordate").split("\n")[0].trim();
const next = opts.next ?? "origin/main";
if (!release) throw new Error("the browser repository has no tag; pass --release");
const commonsTag = show(browser, next, "Cargo.toml").match(/^package = \{ git = "https:\/\/github\.com\/uqlock\/commons", tag = "([^"]+)" \}/m)?.[1];
if (!commonsTag) throw new Error(`${next}:Cargo.toml names no uqlock/commons tag for the package crate`);

const source = {
  browser: { repository: "uqlock/browser", release: { ref: release, commit: commit(browser, release) }, next: { ref: next, commit: commit(browser, next) } },
  commons: { repository: "uqlock/commons", ref: commonsTag, commit: commit(commons, commonsTag) },
  note: "Generated by scripts/sync-reference.mjs; do not edit by hand.",
};

// Capabilities: the next release's catalog, each marked with whether the release has it.
const capsFile = "crates/plugins/src/capabilities.rs";
const nextCaps = parseCapabilities(show(browser, next, capsFile));
const releaseCaps = new Map(parseCapabilities(show(browser, release, capsFile)).map((c) => [c.name, c]));
const words = parseCardWords(show(browser, next, "crates/plugins/src/consent/card.rs"));
const capabilities = nextCaps.map((c) => {
  const text = words.get(c.variant);
  if (!text) throw new Error(`the install card has no words for ${c.name}`);
  const before = releaseCaps.get(c.name);
  return {
    name: c.name,
    grade: c.grade,
    text,
    runsAlone: c.runsAlone,
    revealsBrowsingData: c.revealsBrowsingData,
    inRelease: Boolean(before),
    ...(before && before.grade !== c.grade ? { releaseGrade: before.grade } : {}),
    ...(before && before.runsAlone !== c.runsAlone ? { releaseRunsAlone: before.runsAlone } : {}),
  };
});
for (const name of releaseCaps.keys()) if (!capabilities.some((c) => c.name === name)) throw new Error(`${name} is in the release but not in ${next}; the table cannot say so yet`);

// The manifest: its JSON shape and limits in the next release, and what the release lacked.
const manifestFile = "crates/package/src/manifest.rs";
const nextManifest = show(commons, commonsTag, manifestFile);
const releaseManifest = show(browser, release, manifestFile);
const nextShape = parseManifestShape(nextManifest);
const releaseShape = parseManifestShape(releaseManifest);
for (const [struct, fields] of Object.entries(nextShape.structs)) {
  for (const field of fields) {
    const before = releaseShape.structs[struct]?.find((f) => f.name === field.name);
    field.inRelease = Boolean(before);
    if (before && before.required !== field.required) field.releaseRequired = before.required;
  }
}
const releaseLimits = new Map(parseLimits(releaseManifest).map((l) => [l.name, l]));
const limits = parseLimits(nextManifest).map((l) => {
  const before = releaseLimits.get(l.name);
  return { ...l, inRelease: Boolean(before), ...(before && before.value !== l.value ? { releaseValue: before.value } : {}) };
});

await mkdir(OUT, { recursive: true });
const write = (name, data) => writeFile(path.join(OUT, name), JSON.stringify({ source, ...data }, null, 2) + "\n");
await write("capabilities.json", { capabilities });
await write("manifest.json", { structs: nextShape.structs, enums: nextShape.enums, limits });
console.log(`wrote ${capabilities.length} capabilities and ${Object.keys(nextShape.structs).length} manifest objects (${release} ${source.browser.release.commit.slice(0, 8)}, ${next} ${source.browser.next.commit.slice(0, 8)}, commons ${commonsTag})`);
