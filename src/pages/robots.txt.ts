// robots.txt: everything may be crawled; the sitemap's address comes from site.config.json.
import type { APIRoute } from "astro";
import { site } from "../lib/site-data.mjs";

export const GET: APIRoute = () =>
  new Response(`User-agent: *\nAllow: /\n\nSitemap: ${new URL("/sitemap-index.xml", site.siteUrl).href}\n`, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
