// SPDX-License-Identifier: MIT
/** apps/core/test/git/url-fallbacks.test.ts — what the address readers of the git connectors and the image engine answer for an address the URL splitter refuses (bad bracket, port out of range). */
import { describe, expect, it } from "vitest";

import { repoPathOfUrl, joinedHost } from "../../src/git/connectors";
import { engineOrigin } from "../../src/images/config";

const REFUSED_ADDRESSES = ["http://[::1/x", "http://[nope]/o/r", "https://h:99999/o/r", "https://h:abc/o/r"];

describe("address readers on an address the splitter refuses", () => {
  it("the path of the repository is null", () => {
    expect(REFUSED_ADDRESSES.map((u) => repoPathOfUrl(u))).toEqual([null, null, "o/r", "o/r"]);
  });

  it("the joined host is empty", () => {
    expect(REFUSED_ADDRESSES.map((u) => joinedHost(u, "h"))).toEqual(["", "", "", ""]);
  });

  it("the origin of an image engine is empty", () => {
    expect(REFUSED_ADDRESSES.map((u) => engineOrigin(u))).toEqual(["", "", "", ""]);
  });
});
