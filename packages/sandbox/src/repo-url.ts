// SPDX-License-Identifier: MIT
/** packages/sandbox/src/repo-url.ts — what the Git relay joins for a repository URL (`parseRepoUrl`), and a refusal before any transfer (`RelayRefused`), without network access (shared leaf). */
import { readRepoUrl } from "@elpis/common/repo-url";

/** Network operation refused before any transfer (URL, scheme, repository). */
export class RelayRefused extends Error {
  override readonly name = "RelayRefused";
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** The (`scheme://host[:port]`, repository, origin as written in the URL) of a repository URL, or `RelayRefused`. */
export function parseRepoUrl(url: string): [string, string, string] {
  const text = (url || "").trim();
  if (!/^https?:/iu.test(text))
    throw new RelayRefused(
      "scheme_not_relayed",
      `scheme '${/^([a-z][a-z0-9+.-]*):/iu.exec(text)?.[1]?.toLowerCase() ?? "?"}': only Git over HTTP(S) goes through the relay.`,
    );
  const r = readRepoUrl(text);
  if (r === null || r.credentials || !r.repo)
    throw new RelayRefused(
      "malformed_url",
      "invalid repository URL (credentials, query, host or repository path)",
    );
  const path = text.indexOf("/", r.scheme.length + 3);
  return [`${r.scheme}://${r.host}`, `/${r.repo}`, text.slice(0, path + 1)];
}
