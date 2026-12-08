import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import sharp from "sharp";
import { cachedFile, checkImage, checkIndex, checkMedia, countDownloads, generatedCover, mediaUrl, packageUrl, pluginVersions, readPackage, releaseSummary } from "../scripts/data.mjs";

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
  assert.deepEqual(readPackage(bytes, listed(bytes)), {
    homepage: null,
    capabilities: { required: [], optional: [] },
    icon: null,
    contributes: [],
    usage: { keyword: null, prefix: null, themes: 0 },
  });
});

test("a package says what it adds and how it is used, and malformed usage is left out", () => {
  const contributes = { omnibox: { keyword: "calc", prefix: "=" }, settings: { schema: "s.json", version: 1 }, themes: [{ id: "a", file: "a.json" }, { id: "b", file: "b.json" }] };
  const bytes = container([["plugin.json", manifest({ contributes })], ["icon.png", PNG]]);
  const pkg = readPackage(bytes, listed(bytes));
  assert.deepEqual(pkg.contributes, ["omnibox", "settings", "themes"]);
  assert.deepEqual(pkg.usage, { keyword: "calc", prefix: "=", themes: 2 });
  const odd = container([["plugin.json", manifest({ contributes: { omnibox: { keyword: "<b>Calc</b>", prefix: "<script>" } } })], ["icon.png", PNG]]);
  assert.deepEqual(readPackage(odd, listed(odd)).usage, { keyword: null, prefix: null, themes: 0 });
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

const MEDIA_DOMAIN = Buffer.from("plugin marketplace media v1\0", "latin1");
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

function signedMedia(media, privateKey) {
  const bytes = Buffer.from(JSON.stringify(media));
  return { bytes, signature: sign(null, Buffer.concat([MEDIA_DOMAIN, bytes]), privateKey) };
}

/** An image of `width` by `height` as `type` encodes it. */
function image(width, height, type, colour = "#4f7fd9") {
  const img = sharp({ create: { width, height, channels: 3, background: colour } });
  return (type === "jpeg" ? img.jpeg() : type === "webp" ? img.webp() : img.png()).toBuffer();
}

async function pinned(bytes, extra = {}) {
  const meta = await sharp(bytes).metadata();
  return { type: meta.format, width: meta.width, height: meta.height, size: bytes.length, sha256: sha(bytes), ...extra };
}

const PLUGIN = { id: "com.uqlock.bangs", version: "0.2.0", sha256: "cd".repeat(32) };
const COVER = { type: "webp", width: 1600, height: 900, size: 2000, sha256: "11".repeat(32) };
const SHOT = { type: "png", width: 1440, height: 900, size: 3000, sha256: "22".repeat(32), caption: "!w berlin in the address bar" };

function mediaFile(key, overrides = {}, entry = {}) {
  return {
    format: 1,
    key,
    serial: 1,
    plugins: [{ id: PLUGIN.id, version: PLUGIN.version, package_sha256: PLUGIN.sha256, cover: COVER, screenshots: [SHOT], ...entry }],
    ...overrides,
  };
}

test("signed media are read for the package the index lists", () => {
  const { hex, privateKey } = keyPair();
  const { bytes, signature } = signedMedia(mediaFile(hex), privateKey);
  const media = checkMedia(bytes, signature, hex, [PLUGIN]);
  assert.deepEqual(media.get(PLUGIN.id), { cover: COVER, screenshots: [SHOT] });
  // Covers and screenshots are each optional, not both.
  const onlyShots = signedMedia(mediaFile(hex, {}, { cover: undefined }), privateKey);
  assert.equal(checkMedia(onlyShots.bytes, onlyShots.signature, hex, [PLUGIN]).get(PLUGIN.id).cover, null);
});

test("media of another version or package than the listed one are left out, not fatal", () => {
  const { hex, privateKey } = keyPair();
  for (const listedAs of [{ ...PLUGIN, version: "0.3.0" }, { ...PLUGIN, sha256: "ef".repeat(32) }, { ...PLUGIN, id: "com.uqlock.calculator" }]) {
    const { bytes, signature } = signedMedia(mediaFile(hex), privateKey);
    assert.equal(checkMedia(bytes, signature, hex, [listedAs]).size, 0);
  }
});

test("media signed by another key, over the index's domain, or changed are refused", () => {
  const pinnedKey = keyPair();
  const other = keyPair();
  const byOther = signedMedia(mediaFile(other.hex), other.privateKey);
  assert.throws(() => checkMedia(byOther.bytes, byOther.signature, pinnedKey.hex, [PLUGIN]), /does not verify/);
  const naming = signedMedia(mediaFile(other.hex), pinnedKey.privateKey);
  assert.throws(() => checkMedia(naming.bytes, naming.signature, pinnedKey.hex, [PLUGIN]), /not the pinned key/);
  // A signature made for an index does not sign media.
  const bytes = Buffer.from(JSON.stringify(mediaFile(pinnedKey.hex)));
  const asIndex = sign(null, Buffer.concat([Buffer.from("plugin marketplace index v1\0", "latin1"), bytes]), pinnedKey.privateKey);
  assert.throws(() => checkMedia(bytes, asIndex, pinnedKey.hex, [PLUGIN]), /does not verify/);
  const good = signedMedia(mediaFile(pinnedKey.hex), pinnedKey.privateKey);
  const changed = Buffer.from(good.bytes);
  changed[changed.length - 3] ^= 1;
  assert.throws(() => checkMedia(changed, good.signature, pinnedKey.hex, [PLUGIN]), /does not verify/);
});

test("unknown, missing, null and out-of-limit media fields are refused", () => {
  const { hex, privateKey } = keyPair();
  const cases = [
    [mediaFile(hex, { format: 2 }), /format 2/],
    [mediaFile(hex, { extra: true }), /unknown field "extra"/],
    [mediaFile(hex, {}, { rating: 5 }), /unknown field "rating"/],
    [mediaFile(hex, {}, { cover: null }), /cover is null/],
    [mediaFile(hex, {}, { cover: undefined, screenshots: [] }), /neither a cover nor a screenshot/],
    [mediaFile(hex, {}, { cover: { ...COVER, caption: "x" } }), /unknown field "caption"/],
    [mediaFile(hex, {}, { cover: { ...COVER, type: "svg" } }), /not png, jpeg or webp/],
    [mediaFile(hex, {}, { cover: { ...COVER, type: "gif" } }), /not png, jpeg or webp/],
    [mediaFile(hex, {}, { cover: { ...COVER, height: 1000 } }), /16:9/],
    [mediaFile(hex, {}, { cover: { ...COVER, width: 640, height: 360 } }), /16:9/],
    [mediaFile(hex, {}, { cover: { ...COVER, size: 1024 * 1024 + 1 } }), /size is not 1 to 1048576/],
    [mediaFile(hex, {}, { cover: { ...COVER, sha256: "AB".repeat(32) } }), /sha256/],
    [mediaFile(hex, {}, { screenshots: [{ ...SHOT, width: 900, height: 1440 }] }), /from square to 21:9/],
    [mediaFile(hex, {}, { screenshots: [{ ...SHOT, size: 2 * 1024 * 1024 + 1 }] }), /size is not 1 to 2097152/],
    [mediaFile(hex, {}, { screenshots: Array(7).fill(SHOT) }), /at most 6/],
    [mediaFile(hex, {}, { screenshots: [{ ...SHOT, caption: undefined }] }), /lacks caption/],
    [mediaFile(hex, {}, { screenshots: [{ ...SHOT, caption: "" }] }), /1 to 140 characters/],
    [mediaFile(hex, {}, { screenshots: [{ ...SHOT, caption: "x".repeat(141) }] }), /1 to 140 characters/],
    [mediaFile(hex, {}, { screenshots: [{ ...SHOT, caption: "Bidi \u202egnp.exe" }] }), /U\+202E/],
    [mediaFile(hex, {}, { screenshots: [{ ...SHOT, caption: "a\nb" }] }), /U\+000A/],
    [mediaFile(hex, {}, { screenshots: [{ ...SHOT, caption: " padded" }] }), /white space/],
    [mediaFile(hex, {}, { screenshots: [{ ...SHOT, caption: "Cafe\u0301" }] }), /Normalization Form C/],
    [mediaFile(hex, {}, { id: "../../etc" }), /not a plugin id/],
    [mediaFile(hex, {}, { version: "0.2.0/../x" }), /not a version/],
    [{ ...mediaFile(hex), plugins: [mediaFile(hex).plugins[0], mediaFile(hex).plugins[0]] }, /listed twice/],
  ];
  for (const [media, reason] of cases) {
    const { bytes, signature } = signedMedia(media, privateKey);
    assert.throws(() => checkMedia(bytes, signature, hex, [PLUGIN]), reason, JSON.stringify(media).slice(0, 200));
  }
});

test("an image's address is derived beside its package", () => {
  const base = "https://raw.githubusercontent.com/uqlock/registry/HEAD/";
  assert.equal(
    mediaUrl(base, "github-releases", "com.uqlock.bangs", "0.2.0", "webp"),
    "https://github.com/uqlock/registry/releases/download/com.uqlock.bangs-0.2.0/com.uqlock.bangs-0.2.0-cover.webp",
  );
  assert.equal(
    mediaUrl(base, "tree", "com.uqlock.bangs", "0.2.0", "jpeg", 2),
    "https://raw.githubusercontent.com/uqlock/registry/HEAD/packages/com.uqlock.bangs/com.uqlock.bangs-0.2.0-screenshot-2.jpg",
  );
  assert.throws(() => mediaUrl(base, "tree", "com.uqlock.bangs", "0.2.0", "svg"), /not an image type/);
});

test("a downloaded image that is the signed one is re-encoded as WebP at the pages' widths", async () => {
  for (const type of ["png", "jpeg", "webp"]) {
    const bytes = await image(1920, 1080, type);
    const files = await checkImage(bytes, await pinned(bytes), "cover");
    assert.deepEqual(Object.keys(files), ["800", "1600"]);
    for (const [width, file] of Object.entries(files)) {
      const meta = await sharp(file).metadata();
      assert.deepEqual([meta.format, meta.width, meta.height], ["webp", Number(width), (Number(width) * 9) / 16]);
    }
  }
  // Never wider than the image itself.
  const small = await image(700, 400, "png");
  assert.deepEqual(Object.keys(await checkImage(small, await pinned(small), "shot")), ["700"]);
});

test("a downloaded image that is not exactly the signed one is refused", async () => {
  const bytes = await image(1600, 900, "png");
  const pin = await pinned(bytes);
  await assert.rejects(checkImage(Buffer.concat([bytes, Buffer.from([0])]), pin, "cover"), /bytes, media.json signs/);
  const changed = Buffer.from(bytes);
  changed[40] ^= 1;
  await assert.rejects(checkImage(changed, pin, "cover"), /SHA-256/);
  // Signed as another type or other dimensions than its bytes are.
  await assert.rejects(checkImage(bytes, { ...pin, type: "webp" }, "cover"), /is a png, media.json signs a webp/);
  await assert.rejects(checkImage(bytes, { ...pin, width: 1920, height: 1080 }, "cover"), /1600 by 900 pixels, media.json signs 1920 by 1080/);
});

test("SVG, animation and broken image data are refused even when signed", async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><script>alert(1)</script></svg>');
  await assert.rejects(checkImage(svg, { type: "png", width: 1600, height: 900, size: svg.length, sha256: sha(svg) }, "cover"), /not a PNG, JPEG or WebP/);

  const frame = (c) => image(640, 360, "png", c);
  const animated = await sharp([await frame("#ff0000"), await frame("#0000ff")], { join: { animated: true } }).webp().toBuffer();
  await assert.rejects(checkImage(animated, { type: "webp", width: 640, height: 360, size: animated.length, sha256: sha(animated) }, "shot"), /animated/);

  // An APNG: an acTL chunk before the image data.
  const png = await frame("#00ff00");
  const actl = Buffer.concat([Buffer.from([0, 0, 0, 8]), Buffer.from("acTL"), Buffer.from([0, 0, 0, 2, 0, 0, 0, 0]), Buffer.alloc(4)]);
  const apng = Buffer.concat([png.subarray(0, 33), actl, png.subarray(33)]);
  await assert.rejects(checkImage(apng, { type: "png", width: 640, height: 360, size: apng.length, sha256: sha(apng) }, "shot"), /animated/);

  // The right header and a body cut short.
  const cut = (await image(1600, 900, "png", "#123456")).subarray(0, 120);
  await assert.rejects(checkImage(cut, { type: "png", width: 1600, height: 900, size: cut.length, sha256: sha(cut) }, "cover"), /does not decode/);
});

test("a plugin without a cover gets one made from its icon, 16:9", async () => {
  const icon = await sharp({ create: { width: 256, height: 256, channels: 4, background: { r: 63, g: 102, b: 174, alpha: 1 } } }).png().toBuffer();
  const files = await generatedCover(icon);
  assert.deepEqual(Object.keys(files), ["800", "1600"]);
  const meta = await sharp(files["1600"]).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height], ["webp", 1600, 900]);
});

test("a plugin's versions come from its releases, newest first, without drafts or other plugins", () => {
  const release = (tag, published, downloads, draft = false) => ({
    tag_name: tag,
    draft,
    published_at: published,
    assets: [{ name: `${tag}.nlplugin`, download_count: downloads }, { name: `${tag}-cover.webp`, download_count: 900 }],
  });
  const releases = [
    release("com.uqlock.bangs-0.1.0", "2026-12-01T00:00:00Z", 4),
    release("com.uqlock.bangs-0.2.0", "2026-12-07T00:00:00Z", 45),
    release("com.uqlock.bangs-0.3.0", "2026-12-08T00:00:00Z", 0, true),
    release("com.uqlock.bangs-extra-1.0.0", "2026-12-08T00:00:00Z", 9),
    release("com.uqlock.calculator-0.2.0", "2026-12-07T00:00:00Z", 44),
  ];
  assert.deepEqual(pluginVersions(releases, "com.uqlock.bangs"), [
    { version: "0.2.0", published: "2026-12-07T00:00:00Z", downloads: 45 },
    { version: "0.1.0", published: "2026-12-01T00:00:00Z", downloads: 4 },
  ]);
});

test("a cached package or image is read from the cache, and only the signed file is kept", async () => {
  const { mkdtemp, readFile: read, writeFile: write, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const dir = await mkdtemp(path.join(tmpdir(), "site-cache-"));
  try {
    const bytes = Buffer.from("the signed package");
    const digest = sha(bytes);
    let downloads = 0;
    const download = async () => (downloads++, Buffer.from(bytes));
    assert.ok((await cachedFile(dir, digest, bytes.length, download, "pkg")).equals(bytes));
    assert.ok((await cachedFile(dir, digest, bytes.length, download, "pkg")).equals(bytes));
    assert.equal(downloads, 1, "the second build downloaded the file again");
    // A cache file that is not the signed one is replaced by a download.
    await write(path.join(dir, digest), "tampered");
    assert.ok((await cachedFile(dir, digest, bytes.length, download, "pkg")).equals(bytes));
    assert.equal(downloads, 2);
    assert.ok((await read(path.join(dir, digest))).equals(bytes));
    // A download that is not the signed file is handed back for the caller to refuse,
    // and never kept; neither is a missing one.
    const other = Buffer.from("another file");
    const wrong = await cachedFile(dir, sha(Buffer.from("x")), 1, async () => other, "pkg");
    assert.ok(wrong.equals(other));
    await assert.rejects(read(path.join(dir, sha(Buffer.from("x")))), /ENOENT/);
    assert.equal(await cachedFile(dir, sha(Buffer.from("y")), 1, async () => null, "pkg"), null);
    await assert.rejects(cachedFile(dir, "../../etc/passwd", 1, download, "pkg"), /not a SHA-256/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
