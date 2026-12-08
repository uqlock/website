// Each plugin's screenshots at each width the pages draw them, counted from 1: the images
// its marketplace signs, checked and re-encoded at build time (scripts/data.mjs).
import type { APIRoute, GetStaticPaths } from "astro";
import { siteData } from "../../../lib/site-data.mjs";

interface Plugin { id: string; screenshots: { files: Record<string, Buffer> }[] }

export const getStaticPaths: GetStaticPaths = async () => {
  const data = await siteData();
  return (data.marketplace?.plugins ?? []).flatMap((p: Plugin) =>
    p.screenshots.flatMap((shot, i) =>
      Object.entries(shot.files).map(([w, bytes]) => ({ params: { id: p.id, n: String(i + 1), w }, props: { bytes } })),
    ),
  );
};

export const GET: APIRoute = ({ props }) =>
  new Response(new Uint8Array(props.bytes as Buffer), { headers: { "Content-Type": "image/webp" } });
