import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import { checkIndex, countDownloads, releaseSummary } from "../scripts/data.mjs";
import { marketplace, render } from "../scripts/pages.mjs";

const NOW = Date.parse("2026-12-07T12:00:00Z");

function keyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(12);
  return { hex: raw.toString("hex"), privateKey };
}

function signed(index, privateKey) {
  const bytes = Buffer.from(JSON.stringify(index));
  const domain = Buffer.from("plugin marketplace index v1\0", "latin1");
  return { bytes, signature: sign(null, Buffer.concat([domain, bytes]), privateKey) };
}

function index(key, overrides = {}) {
  return {
    format: 1,
    name: "Official",
    key,
    serial: 3,
    generated: "2026-12-01T00:00:00Z",
    expires: "2027-03-01T00:00:00Z",
    plugins: [
      {
        id: "com.uqlock.bangs",
        name: "Bangs",
        description: "Search a site from the address bar.",
        publisher: "uqLock",
        key: "ab".repeat(32),
        version: "0.1.0",
        sha256: "cd".repeat(32),
        size: 1234,
      },
    ],
    ...overrides,
  };
}

test("an index signed by the pinned key is read", () => {
  const { hex, privateKey } = keyPair();
  const { bytes, signature } = signed(index(hex), privateKey);
  const checked = checkIndex(bytes, signature, hex, NOW);
  assert.equal(checked.name, "Official");
  assert.deepEqual(checked.plugins.map((p) => p.id), ["com.uqlock.bangs"]);
});

test("any changed byte of the index or the signature is refused", () => {
  const { hex, privateKey } = keyPair();
  const { bytes, signature } = signed(index(hex), privateKey);
  for (const i of [0, 10, bytes.length - 1]) {
    const changed = Buffer.from(bytes);
    changed[i] ^= 1;
    assert.throws(() => checkIndex(changed, signature, hex, NOW), /does not verify/);
  }
  for (const i of [0, 63]) {
    const changed = Buffer.from(signature);
    changed[i] ^= 1;
    assert.throws(() => checkIndex(bytes, changed, hex, NOW), /does not verify/);
  }
  assert.throws(() => checkIndex(bytes, signature.subarray(0, 63), hex, NOW), /63 bytes/);
});

test("an index signed by another key, or naming another key, is refused", () => {
  const pinned = keyPair();
  const other = keyPair();
  const byOther = signed(index(other.hex), other.privateKey);
  assert.throws(() => checkIndex(byOther.bytes, byOther.signature, pinned.hex, NOW), /does not verify/);
  const naming = signed(index(other.hex), pinned.privateKey);
  assert.throws(() => checkIndex(naming.bytes, naming.signature, pinned.hex, NOW), /not the pinned key/);
});

test("without a pinned key nothing is read", () => {
  const { hex, privateKey } = keyPair();
  const { bytes, signature } = signed(index(hex), privateKey);
  for (const key of [null, "", "AB".repeat(32), "ab".repeat(31)]) {
    assert.throws(() => checkIndex(bytes, signature, key, NOW), /no pinned key/);
  }
});

test("an expired index is refused", () => {
  const { hex, privateKey } = keyPair();
  const { bytes, signature } = signed(index(hex), privateKey);
  assert.throws(() => checkIndex(bytes, signature, hex, Date.parse("2027-03-01T00:00:00Z")), /expired/);
});

test("a format 2 index names where its packages are, tree or GitHub releases", () => {
  const { hex, privateKey } = keyPair();
  for (const packages of ["tree", "github-releases"]) {
    const { bytes, signature } = signed(index(hex, { format: 2, packages }), privateKey);
    assert.equal(checkIndex(bytes, signature, hex, NOW).plugins.length, 1, packages);
  }
});

test("unknown, missing and malformed fields are refused", () => {
  const { hex, privateKey } = keyPair();
  const base = index(hex);
  const cases = [
    [{ extra: 1 }, /unknown field/],
    [{ format: 3 }, /format/],
    [{ format: "2" }, /format/],
    [{ format: 2 }, /lacks packages/],
    [{ format: 2, packages: "ftp" }, /packages is "ftp"/],
    [{ packages: "tree" }, /unknown field "packages"/],
    [{ serial: 0 }, /serial/],
    [{ serial: 1.5 }, /serial/],
    [{ generated: "2026-12-01" }, /generated/],
    [{ expires: "2027-12-01T00:00:00Z" }, /180 days/],
    [{ plugins: [base.plugins[0], base.plugins[0]] }, /listed twice/],
    [{ plugins: [{ ...base.plugins[0], name: "" }] }, /name is not text/],
    [{ plugins: [{ ...base.plugins[0], homepage: "x" }] }, /unknown field/],
  ];
  for (const [overrides, reason] of cases) {
    const { bytes, signature } = signed({ ...base, ...overrides }, privateKey);
    assert.throws(() => checkIndex(bytes, signature, hex, NOW), reason, JSON.stringify(overrides));
  }
  const { plugins, ...withoutPlugins } = base;
  const missing = signed(withoutPlugins, privateKey);
  assert.throws(() => checkIndex(missing.bytes, missing.signature, hex, NOW), /lacks plugins/);
});

test("downloads are summed over a plugin's versions and releases, and only for listed ids", () => {
  const releases = [
    { assets: [{ name: "com.uqlock.bangs-0.1.0.nlplugin", download_count: 5 }, { name: "README.md", download_count: 99 }] },
    {
      assets: [
        { name: "com.uqlock.bangs-0.2.0-beta.1.nlplugin", download_count: 7 },
        { name: "com.uqlock.bangs-extra-1.0.0.nlplugin", download_count: 100 },
        { name: "com.uqlock.calculator-0.1.0.nlplugin", download_count: 3 },
        { name: "com.uqlock.other-0.1.0.nlplugin", download_count: 50 },
      ],
    },
  ];
  const counts = countDownloads(releases, ["com.uqlock.bangs", "com.uqlock.calculator", "com.uqlock.themes"]);
  assert.deepEqual(Object.fromEntries(counts), {
    "com.uqlock.bangs": 12,
    "com.uqlock.calculator": 3,
    "com.uqlock.themes": 0,
  });
});

test("releases are listed newest first, without drafts", () => {
  const summary = releaseSummary([
    { tag_name: "v1", name: "", html_url: "u1", prerelease: true, draft: false, published_at: "2026-12-01T00:00:00Z", assets: [] },
    { tag_name: "v2", name: "Two", html_url: "u2", prerelease: false, draft: false, published_at: "2026-12-05T00:00:00Z", assets: [] },
    { tag_name: "v3", name: "Draft", html_url: "u3", prerelease: false, draft: true, published_at: null, assets: [] },
  ]);
  assert.deepEqual(summary.map((r) => [r.tag, r.name]), [["v2", "Two"], ["v1", "v1"]]);
});

test("text from the index is escaped in the page", () => {
  const data = {
    builtAt: "2026-12-07T12:00:00Z",
    releases: [],
    marketplace: {
      name: "Official",
      generated: "2026-12-01T00:00:00Z",
      plugins: [
        { id: "a.b", name: "<script>x</script>", description: '"><img src=x onerror=y>', publisher: "P&Q", version: "1.0.0", downloads: 2 },
      ],
    },
  };
  const html = marketplace(data);
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes("<img"));
  assert.ok(html.includes("&lt;script&gt;x&lt;/script&gt;"));
  assert.ok(html.includes("P&amp;Q"));
});

test("without an index the marketplace page says so and lists no plugin", () => {
  const html = marketplace({ builtAt: "2026-12-07T12:00:00Z", releases: [], marketplace: null });
  assert.match(html, /Not published yet/);
  assert.doesNotMatch(html, /Most downloaded/);
});

test("every page renders without releases", () => {
  const pages = render({ builtAt: "2026-12-07T12:00:00Z", releases: [], marketplace: null });
  assert.equal(pages.length, 4);
  assert.match(pages.find(([f]) => f === "download.html")[1], /No release yet/);
});
