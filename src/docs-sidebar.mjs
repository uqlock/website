// The documentation's navigation, in reading order. Each entry is a page under
// src/content/docs/; its title comes from the page.

export const sidebar = [
  { label: "Overview", slug: "docs" },
  {
    label: "Using the browser",
    items: [
      "docs/browser/install",
      "docs/browser/first-run",
      "docs/browser/tabs",
      "docs/browser/private-tabs-and-containers",
      "docs/browser/passwords",
      "docs/browser/blocking",
      "docs/browser/privacy",
      "docs/browser/themes",
      "docs/browser/keyboard",
      "docs/browser/plugins",
      "docs/browser/troubleshooting",
      "docs/browser/reporting-issues",
    ],
  },
  {
    label: "Building plugins",
    items: [
      "docs/plugins",
      "docs/plugins/getting-started",
      "docs/plugins/manifest",
      "docs/plugins/capabilities",
      "docs/plugins/widgets",
      "docs/plugins/logic",
      "docs/plugins/address-bar",
      "docs/plugins/settings",
      "docs/plugins/storage-and-network",
      "docs/plugins/testing",
      "docs/plugins/keys",
      "docs/plugins/themes",
    ],
  },
  {
    label: "Publishing",
    items: ["docs/plugins/publish", "docs/plugins/publish/marketplace", "docs/plugins/publish/official"],
  },
];
