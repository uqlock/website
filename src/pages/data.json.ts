// The data the pages were built from, for anyone who wants to check them (images left
// out: each cover and screenshot keeps its size and caption, not its files).
import type { APIRoute } from "astro";
import { siteData } from "../lib/site-data.mjs";

interface Plugin {
  icon: unknown;
  cover: { generated: boolean; files: unknown } | null;
  screenshots: { files: unknown; caption: string; width: number; height: number }[];
}

export const GET: APIRoute = async () => {
  const data = await siteData();
  const marketplace = data.marketplace && {
    ...data.marketplace,
    plugins: data.marketplace.plugins.map(({ icon, cover, screenshots, ...plugin }: Plugin) => ({
      ...plugin,
      cover: cover && { generated: cover.generated },
      screenshots: screenshots.map(({ files, ...shot }) => shot),
    })),
  };
  return new Response(`${JSON.stringify({ ...data, marketplace }, null, 1)}\n`, {
    headers: { "Content-Type": "application/json" },
  });
};
