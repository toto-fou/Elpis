// SPDX-License-Identifier: MIT
/** packages/common/test/web-address.test.ts — where an http(s) address leads: scheme, comparable host, port. */
import { describe, expect, it } from "vitest";

import { webAddress } from "../src";

describe("webAddress", () => {
  it.each([
    ["https://Example.org./a?b#c", "https", "example.org", 443],
    ["http://user:pass@example.org:8080/", "http", "example.org", 8080],
    ["http://[2001:DB8::1]/", "http", "2001:db8::1", 80],
    ["http://0x7f.1/", "http", "127.0.0.1", 80],
    ["https://bücher.example/", "https", "xn--bcher-kva.example", 443],
  ])("%s", (url, scheme, host, port) => {
    expect(webAddress(url)).toEqual({ scheme, host, port });
  });

  it.each(["", "example.org", "http://", "ftp://example.org/", "about:blank", "git@example.org:a.git"])(
    "nothing for %j",
    (text) => {
      expect(webAddress(text)).toBeNull();
    },
  );
});
