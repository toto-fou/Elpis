// SPDX-License-Identifier: MIT
/** apps/core/src/git/detection.ts — remote repository URL: detected provider, host, owner, repository; bare host of an input. */
import { urlsplit, trimChars } from "@elpis/common";

const DETECTED_TO_TYPE: ReadonlyMap<string, string> = new Map([
  ["github", "github"],
  ["gitlab", "gitlab"],
  ["bitbucket", "bitbucket-cloud"],
]);

// `.` without DOTALL: anything but `\n` (the JS `.` also refuses `\r`, U+2028 and U+2029).
const URL_HTTP = /^https?:\/\/(?:[^@]+@)?([^/]+)\/([^\n]+?)(?:\.git)?\/?$/u;
const URL_SSH = /^(?:[^@/]+@)?([^:/]+):([^\n]+?)(?:\.git)?$/u;

interface DetectedRepo {
  provider: string;
  host: string;
  owner: string;
  repo: string;
}

/** `{provider, host, owner, repo}` (host in its case, port included) or `null` if the URL cannot be read. */
export function detectProvider(remoteUrl: string | null | undefined): DetectedRepo | null {
  if (!remoteUrl) return null;
  const url = remoteUrl.trim();
  const m = (url.includes("://") ? URL_HTTP : URL_SSH).exec(url);
  if (!m) return null;
  const host = m[1] ?? "";
  const parts = trimChars(m[2] ?? "", "/").split("/");
  if (parts.length < 2) return null;
  const hostLc = host.toLowerCase();
  let provider = "unknown";
  if (hostLc === "github.com") provider = "github";
  else if (hostLc === "gitlab.com") provider = "gitlab";
  else if (hostLc === "bitbucket.org") provider = "bitbucket";
  else if (hostLc.includes("gitlab")) provider = "gitlab";
  return { provider, host, owner: parts[0] ?? "", repo: parts.slice(1).join("/") };
}

/** Connector type of a detected provider, `generic` by default. */
export function defaultProviderType(detected: string | null | undefined): string {
  return DETECTED_TO_TYPE.get(detected || "") ?? "generic";
}

/** Lowercase `host[:port]` of a URL, an SSH form or a pasted `host/path`; throws like `urlsplit` on invalid brackets. */
export function normalizeHost(raw: string | null | undefined): string {
  const s = (raw || "").trim();
  if (!s) return "";
  let netloc: string;
  const at = s.indexOf("@");
  const afterAt = at >= 0 ? s.slice(at + 1) : "";
  if (s.includes("://")) netloc = urlsplit(s).netloc || "";
  else if (at >= 0 && afterAt.includes(":") && !afterAt.slice(0, afterAt.indexOf(":")).includes("/"))
    netloc = afterAt.slice(0, afterAt.indexOf(":"));
  else {
    const slash = s.indexOf("/");
    netloc = slash >= 0 ? s.slice(0, slash) : s;
  }
  if (netloc.includes("@")) netloc = netloc.slice(netloc.lastIndexOf("@") + 1);
  return netloc.trim().toLowerCase();
}
