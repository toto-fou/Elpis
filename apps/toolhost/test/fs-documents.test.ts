// SPDX-License-Identifier: MIT
/** apps/toolhost/test/fs-documents.test.ts — `read_file` on documents: a PDF and an Office file are refused without naming a tool, which may be switched off. */
import { writeFileSync } from "node:fs";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { afterEach, beforeEach, expect, it } from "vitest";

import { AgentClient } from "../src/files";
import { readFileArgumentsSchema } from "../src/mcp/fs/fs-arguments-schema";
import { readFile } from "../src/mcp/fs/lecture";
import { installSpaceFactory, Space } from "../src/mcp/space";
import { BacTest, dossierTemporaire } from "./files/aides";

let clean: () => void = () => undefined;
let sandbox: BacTest;

beforeEach(() => {
  let root: string;
  [root, clean] = dossierTemporaire("elpis-documents-");
  sandbox = new BacTest(root, "alice");
  installSpaceFactory(async () => new Space(sandbox.sandboxPath, 7, new AgentClient(sandbox)));
  for (const name of ["contract.pdf", "Report.DOCX", "photo.bin"])
    writeFileSync(path.join(sandbox.sandboxPath, name), Buffer.from([37, 80, 68, 70, 0, 1, 2, 3]));
});

afterEach(async () => {
  installSpaceFactory(null);
  await sandbox.arreter();
  clean();
});

const read = (args: Dict): Promise<Dict> =>
  readFile(readFileArgumentsSchema.parse(args), { signal: new AbortController().signal, meta: {} } as never);

it("refuses a PDF and an Office file, naming no other tool", async () => {
  for (const name of ["contract.pdf", "Report.DOCX"]) {
    const refused = await read({ path: name });
    expect(refused).toMatchObject({ ok: false, error: "office_document" });
    expect(String(refused["fix"])).not.toMatch(/_/u);
  }
});

it("stays a binary file when its bytes are asked for", async () => {
  expect(await read({ path: "contract.pdf", as_base64: true })).toMatchObject({ format: "base64" });
  expect(await read({ path: "photo.bin" })).toMatchObject({ format: "base64" });
});
