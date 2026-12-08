// Each plugin's cover at each width the pages draw it: the image its marketplace signs,
// checked and re-encoded at build time (scripts/data.mjs), or one made from its icon.
import type { APIRoute, GetStaticPaths } from "astro";
import { siteData } from "../../../lib/site-data.mjs";

interface Plugin { id: string; cover: { files: Record<string, Buffer> } | null }

export const getStaticPaths: GetStaticPaths = async () => {
  const data = await siteData();
  return (data.marketplace?.plugins ?? []).flatMap((p: Plugin) =>
    Object.entries(p.cover?.files ?? {}).map(([w, bytes]) => ({ params: { id: p.id, w }, props: { bytes } })),
  );
};

export const GET: APIRoute = ({ props }) =>
  new Response(new Uint8Array(props.bytes as Buffer), { headers: { "Content-Type": "image/webp" } });
