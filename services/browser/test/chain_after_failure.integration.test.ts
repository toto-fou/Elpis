// SPDX-License-Identifier: MIT
/** services/browser/test/chain_after_failure.integration.test.ts — real built service and Chromium: after a page that does not open, a chain goes on from the page shown before. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

import { freePort, portOf, skipReason, startService } from "./helpers/service.ts";
import type { Service } from "./helpers/service.ts";

const SKIP = await skipReason();

interface Reply {
  session_id: string;
  results: { success: boolean; url?: string }[];
}

let pages!: http.Server;
let service!: Service<Reply>;

before(async () => {
  if (SKIP) return;
  pages = http.createServer((req, res) =>
    res.writeHead(200, { "content-type": "text/html" }).end(`<title>${req.url}</title><button>Go</button>`),
  );
  await new Promise<void>((r) => pages.listen(0, "127.0.0.1", r));
  service = await startService<Reply>();
});
after(async () => {
  await service?.stop();
  pages?.close();
});

test(
  "the steps after a page that does not open act on the page before it, and the next page opens",
  { skip: SKIP, timeout: 60_000 },
  async () => {
    const base = `http://127.0.0.1:${portOf(pages)}`;
    const closed = `https://127.0.0.1:${await freePort()}/`;
    const started = await service.post("/start", { owner: "alice", url: `${base}/first`, isolated: true });
    const { body } = await service.post("/chain", {
      owner: "alice",
      session_id: started.body.session_id,
      stop_on_error: false,
      screenshot_on_fail: false,
      actions: [
        { type: "goto", url: closed },
        { type: "click", by_css: "button", timeout: 3000 },
        { type: "goto", url: closed },
        { type: "goto", url: `${base}/second` },
      ],
    });
    assert.deepEqual(
      body.results.map((r) => r.success),
      [false, true, false, true],
      JSON.stringify(body.results),
    );
    assert.equal(body.results[3]?.url, `${base}/second`);
  },
);
