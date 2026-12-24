// SPDX-License-Identifier: MIT
/** apps/core/test/tools/mcp/error-outcomes.test.ts — the MCP client's URL helpers on an address that does not read: a neutral text, never a raise. */
import { describe, expect, it } from "vitest";

import { maskAddress, isServiceReachable, urlWithoutSecrets } from "../../../src/tools/mcp/clients";

describe("MCP client URL helpers", () => {
  it("urlSansSecret drops credentials and query, and names an unreadable URL as such", () => {
    expect(urlWithoutSecrets("https://u:p@exemple.org:8443/mcp?token=abc")).toBe(
      "https://exemple.org:8443/mcp?…",
    );
    for (const url of ["http://[::1", "http://a]b/", "http://[::1]x/"])
      expect(urlWithoutSecrets(url), url).toBe("(url illisible)");
  });

  it("masquerAdresse hides the address of a shared server in a message, also when the URL does not read", () => {
    expect(maskAddress("échec sur https://exemple.org:8443/mcp", "https://exemple.org:8443/mcp")).toBe(
      "échec sur (adresse masquée)",
    );
    expect(maskAddress("échec sur http://[::1", "http://[::1")).toBe("échec sur (adresse masquée)");
  });

  it("serviceJoignable answers false for an address that does not read", async () => {
    for (const url of ["http://[::1", "http://h:abc/", "http://h:99999/"])
      expect(await isServiceReachable(url, 50), url).toBe(false);
  });
});
