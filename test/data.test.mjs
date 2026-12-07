import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import { checkIndex, countDownloads, packageUrl, readPackage, releaseSummary } from "../scripts/data.mjs";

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

test("the checked index keeps each package's key, digest and size", () => {
  const { hex, privateKey } = keyPair();
  const { bytes, signature } = signed(index(hex), privateKey);
  const [plugin] = checkIndex(bytes, signature, hex, NOW).plugins;
  assert.equal(plugin.key, "ab".repeat(32));
  assert.equal(plugin.sha256, "cd".repeat(32));
  assert.equal(plugin.size, 1234);
});

test("ids, versions, digests and sizes that could not name a package are refused", () => {
  const { hex, privateKey } = keyPair();
  const entry = index(hex).plugins[0];
  for (const change of [
    { id: "../evil" },
    { id: "com/uqlock" },
    { id: "single" },
    { version: "1.0" },
    { version: "1.0.0/../../x" },
    { sha256: "CD".repeat(32) },
    { sha256: "cd" },
    { size: 0 },
    { size: 17 * 1024 * 1024 },
    { size: "1234" },
    { key: "ab" },
  ]) {
    const { bytes, signature } = signed(index(hex, { plugins: [{ ...entry, ...change }] }), privateKey);
    assert.throws(() => checkIndex(bytes, signature, hex, NOW), /official marketplace index/, JSON.stringify(change));
  }
});

test("a package's address is derived from the base, the id and the version", () => {
  const base = "https://raw.githubusercontent.com/uqlock/registry/HEAD/";
  assert.equal(
    packageUrl(base, "github-releases", "com.uqlock.bangs", "0.2.0"),
    "https://github.com/uqlock/registry/releases/download/com.uqlock.bangs-0.2.0/com.uqlock.bangs-0.2.0.nlplugin",
  );
  assert.equal(
    packageUrl(base, "tree", "com.uqlock.bangs", "0.2.0"),
    "https://raw.githubusercontent.com/uqlock/registry/HEAD/packages/com.uqlock.bangs/com.uqlock.bangs-0.2.0.nlplugin",
  );
  assert.throws(() => packageUrl("https://example.org/market/", "github-releases", "com.uqlock.bangs", "0.2.0"), /raw\.githubusercontent\.com/);
  assert.throws(() => packageUrl(base, "ipfs", "com.uqlock.bangs", "0.2.0"), /not known/);
  assert.throws(() => packageUrl(base, "tree", "com.uqlock.bangs", "0.2.0/../../x"), /cannot name a package/);
});

/** A package container as `package::container` writes it, with a zero key and signature. */
function container(files) {
  const header = [Buffer.from("PLUGPKG\0", "latin1"), Buffer.from([1, 0, files.length, 0])];
  for (const [path, bytes] of files) {
    const size = Buffer.alloc(4);
    size.writeUInt32LE(bytes.length);
    header.push(Buffer.from([Buffer.byteLength(path)]), Buffer.from(path), size, createHash("sha256").update(bytes).digest());
  }
  header.push(Buffer.alloc(96));
  return Buffer.concat([...header, ...files.map(([, bytes]) => bytes)]);
}

const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("rest of the image")]);

function manifest(overrides = {}) {
  return Buffer.from(
    JSON.stringify({
      manifest_version: 1,
      id: "com.uqlock.calculator",
      name: "Calculator",
      version: "0.2.0",
      homepage: "https://github.com/uqlock/plugin-calculator",
      icon: "icon.png",
      capabilities: { required: ["omnibox.keyword", "clipboard.write"], optional: ["net:api.frankfurter.dev"] },
      ...overrides,
    }),
  );
}

function listed(bytes) {
  return { id: "com.uqlock.calculator", version: "0.2.0", size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
}

test("a listed package gives its homepage, capabilities and icon", () => {
  const bytes = container([["plugin.json", manifest()], ["icon.png", PNG]]);
  const pkg = readPackage(bytes, listed(bytes));
  assert.equal(pkg.homepage, "https://github.com/uqlock/plugin-calculator");
  assert.deepEqual(pkg.capabilities, { required: ["omnibox.keyword", "clipboard.write"], optional: ["net:api.frankfurter.dev"] });
  assert.ok(pkg.icon.equals(PNG));
});

test("a theme-only package asks for no capability and may have no homepage", () => {
  const bytes = container([["plugin.json", manifest({ capabilities: undefined, homepage: undefined, icon: undefined })]]);
  assert.deepEqual(readPackage(bytes, listed(bytes)), { homepage: null, capabilities: { required: [], optional: [] }, icon: null });
});

test("a package that is not exactly the listed file is refused", () => {
  const bytes = container([["plugin.json", manifest()], ["icon.png", PNG]]);
  const entry = listed(bytes);
  assert.throws(() => readPackage(bytes, { ...entry, size: bytes.length + 1 }), /bytes, the index lists/);
  for (const i of [0, 20, bytes.length - 1]) {
    const changed = Buffer.from(bytes);
    changed[i] ^= 1;
    assert.throws(() => readPackage(changed, entry), /SHA-256/);
  }
});

test("a listed package with a bad layout, digest or manifest is refused", () => {
  const cases = [
    [Buffer.concat([container([["plugin.json", manifest()], ["icon.png", PNG]]), Buffer.from("x")]), /after the contents/],
    [container([["icon.png", PNG], ["plugin.json", manifest()]]), /first entry/],
    [container([["plugin.json", manifest({ id: "com.uqlock.bangs" })], ["icon.png", PNG]]), /names id/],
    [container([["plugin.json", manifest({ version: "0.1.0" })], ["icon.png", PNG]]), /names version/],
    [container([["plugin.json", manifest({ homepage: "http://github.com/uqlock" })], ["icon.png", PNG]]), /plain https/],
    [container([["plugin.json", manifest({ homepage: "javascript:alert(1)" })], ["icon.png", PNG]]), /plain https/],
    [container([["plugin.json", manifest()], ["icon.png", Buffer.from("GIF89a")]]), /PNG/],
    [container([["plugin.json", manifest({ icon: "missing.png" })]]), /not in the package/],
    [container([["plugin.json", manifest({ capabilities: { required: ["<script>"] } })], ["icon.png", PNG]]), /capability names/],
    [container([["plugin.json", manifest({ capabilities: { granted: [] } })], ["icon.png", PNG]]), /unknown field/],
    [container([["plugin.json", Buffer.from("not json")]]), /not UTF-8 JSON/],
  ];
  for (const [bytes, reason] of cases) {
    assert.throws(() => readPackage(bytes, listed(bytes)), reason);
  }
  // A file whose bytes do not match the digest in the header.
  const good = container([["plugin.json", manifest()], ["icon.png", PNG]]);
  const tampered = Buffer.from(good);
  tampered[tampered.length - 1] ^= 1;
  assert.throws(() => readPackage(tampered, listed(tampered)), /icon\.png does not match its digest/);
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
