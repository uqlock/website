import assert from "node:assert/strict";
import { test } from "node:test";
import { assetKind, byDownloads, capability, counted, day, latest, size, version } from "../src/lib/format.mjs";

test("sizes use powers of 1000 with one decimal under 100", () => {
  assert.equal(size(433), "433 B");
  assert.equal(size(1000), "1.0 kB");
  assert.equal(size(3039), "3.0 kB");
  assert.equal(size(99_949), "99.9 kB");
  assert.equal(size(156_756_020), "157 MB");
  assert.equal(size(218_927_261), "219 MB");
  assert.equal(size(2_500_000_000), "2.5 GB");
});

test("counts are singular for one and keep irregular plurals", () => {
  assert.equal(counted(1, "download"), "1 download");
  assert.equal(counted(0, "download"), "0 downloads");
  assert.equal(counted(12345, "download"), "12,345 downloads");
  assert.equal(counted(2, "capability", "capabilities"), "2 capabilities");
});

test("dates are written in UTC, day first", () => {
  assert.equal(day("2026-12-07T07:59:36Z"), "7 December 2026");
  assert.equal(day("2026-12-31T23:59:59Z"), "31 December 2026");
});

test("a release tag's leading v is dropped only before a digit", () => {
  assert.equal(version("v0.1.0-alpha.1"), "0.1.0-alpha.1");
  assert.equal(version("vintage"), "vintage");
});

test("the newest release is the latest published, whatever the order", () => {
  const a = { tag: "a", published: "2026-11-01T00:00:00Z" };
  const b = { tag: "b", published: "2026-12-01T00:00:00Z" };
  assert.equal(latest([a, b]).tag, "b");
  assert.equal(latest([]), null);
});

test("plugins are ranked by downloads, then by name", () => {
  const ranked = byDownloads([
    { name: "Theme Pack", downloads: 6 },
    { name: "Calculator", downloads: 7 },
    { name: "Bangs", downloads: 7 },
  ]);
  assert.deepEqual(ranked.map((p) => p.name), ["Bangs", "Calculator", "Theme Pack"]);
});

test("release files are described by their extension, other files are not", () => {
  assert.equal(assetKind("x-x86_64.AppImage").label, "AppImage");
  assert.equal(assetKind("x.deb").label, "Debian package");
  assert.equal(assetKind("x.rpm").label, "RPM package");
  assert.equal(assetKind("x.tar.zst").label, "Tarball");
  assert.equal(assetKind("SHA256SUMS").label, "Checksums");
  assert.equal(assetKind("x.zip"), null);
});

test("capabilities take the catalog's grade and words; unknown ones keep only their name", () => {
  assert.deepEqual(capability("clipboard.write"), { name: "clipboard.write", grade: "Low", gives: "Write text to the clipboard during a click on its own control" });
  assert.equal(capability("omnibox.suggest").grade, "Critical");
  assert.deepEqual(capability("net:api.frankfurter.dev"), { name: "net:api.frankfurter.dev", grade: "Medium", gives: "HTTPS to api.frankfurter.dev only" });
  assert.deepEqual(capability("net:"), { name: "net:", grade: null, gives: null });
  assert.deepEqual(capability("made.up"), { name: "made.up", grade: null, gives: null });
});
