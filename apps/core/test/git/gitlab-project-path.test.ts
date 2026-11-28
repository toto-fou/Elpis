// SPDX-License-Identifier: MIT
/** apps/core/test/git/gitlab-project-path.test.ts — the GitLab project of a merge request is one path segment: `/` and a space encoded, `!'()*` as they are. */
import type { Dict } from "@elpis/common";
import { describe, expect, it } from "vitest";

import { getProvider } from "../../src/git/fournisseurs";

describe("GitLab project path", () => {
  it("an owner and repository holding ! ' ( ) * and a space form one encoded segment", async () => {
    const urls: string[] = [];
    const http = (url: string): Promise<Dict> => {
      urls.push(url);
      return Promise.resolve({});
    };
    const request = {
      apiBase: "https://gitlab.example/api/v4",
      token: "tok",
      username: "alice",
      owner: "o!'()* x",
      repo: "r",
      head: "agent/x",
      base: "main",
      title: "T",
      body: "B",
      draft: false,
    };
    await Promise.allSettled([getProvider("gitlab").createPr(http, request)]);
    expect(urls[0]).toBe(
      "https://gitlab.example/api/v4/projects/o!'()*%20x%2Fr/merge_requests?source_branch=agent/x&target_branch=main&state=opened",
    );
  });
});
