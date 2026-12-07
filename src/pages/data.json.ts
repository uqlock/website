// The data the pages were built from, for anyone who wants to check them (icons left out).
import type { APIRoute } from "astro";
import { siteData } from "../lib/site-data.mjs";

export const GET: APIRoute = async () => {
  const data = await siteData();
  const marketplace = data.marketplace && {
    ...data.marketplace,
    plugins: data.marketplace.plugins.map(({ icon, ...plugin }: { icon: unknown }) => plugin),
  };
  return new Response(`${JSON.stringify({ ...data, marketplace }, null, 1)}\n`, {
    headers: { "Content-Type": "application/json" },
  });
};
