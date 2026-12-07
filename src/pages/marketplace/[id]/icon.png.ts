// Each plugin's icon, taken from its verified package at build time.
import type { APIRoute, GetStaticPaths } from "astro";
import { siteData } from "../../../lib/site-data.mjs";

export const getStaticPaths: GetStaticPaths = async () => {
  const data = await siteData();
  return (data.marketplace?.plugins ?? [])
    .filter((p: { icon: Buffer | null }) => p.icon)
    .map((p: { id: string; icon: Buffer }) => ({ params: { id: p.id }, props: { icon: p.icon } }));
};

export const GET: APIRoute = ({ props }) =>
  new Response(new Uint8Array(props.icon as Buffer), { headers: { "Content-Type": "image/png" } });
