// SPDX-License-Identifier: MIT
/** apps/core/src/web-preview/origin.ts — origins of the Elpis page and of its web preview, from the request: same host name, another port, unless the administrator gave the preview its own address. */
import type { FastifyRequest } from "fastify";

export interface PreviewAddress {
  /** `security.preview_url`; empty: derived from the page. */
  readonly url: string;
  readonly https: boolean;
  readonly httpsPort: number;
  readonly directPort: number;
}

const HOST = /^(?:[a-z0-9._-]+|\[[0-9a-f:.]+\])(?::[0-9]{1,5})?$/iu;

function first(v: string | string[] | undefined): string {
  return ((Array.isArray(v) ? v[0] : v) ?? "").split(",")[0]?.trim() ?? "";
}

/** Origin of the page that sent the request, `""` when its host is not one. */
export function requestOrigin(req: Pick<FastifyRequest, "headers" | "protocol">): string {
  const host = first(req.headers["x-forwarded-host"]) || first(req.headers.host);
  const scheme = first(req.headers["x-forwarded-proto"]).toLowerCase() === "https" ? "https" : req.protocol;
  return HOST.test(host) ? new URL(`${scheme}://${host}`).origin : "";
}

export function previewOrigin(page: string, a: PreviewAddress): string {
  if (a.url) return URL.canParse(a.url) && /^https?:/iu.test(a.url) ? new URL(a.url).origin : "";
  if (!page) return "";
  const u = new URL(page);
  const https = a.https || u.protocol === "https:";
  return new URL(`${https ? "https" : "http"}://${u.hostname}:${https ? a.httpsPort : a.directPort}`).origin;
}
