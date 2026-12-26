// SPDX-License-Identifier: MIT
/** apps/frontend/precompression.mts — brotli (`.br`) and gzip (`.gz`) variants of the text files of the build, served by the core according to `Accept-Encoding`. */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip } from "node:zlib";

import type { Plugin } from "vite";

const COMPRESSIBLE = /^assets\/.+\.(?:js|css|html|json|svg|ttf|wasm)$/;
// Two files at a time: each compression in progress keeps its state in memory, all of them together went over 1 GB.
const AT_ONCE = 2;
const brotli = promisify(brotliCompress);
const deflate = promisify(gzip);

/** A variant is written only for a file of at least 1 KiB, and when it saves at least 10%. */
async function compress(folder: string, f: string): Promise<void> {
  const bytes = await readFile(join(folder, f));
  if (bytes.length < 1024) return;
  const variants = await Promise.all([
    brotli(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }),
    deflate(bytes, { level: 9 }),
  ]);
  await Promise.all(
    variants.flatMap((v, i) =>
      v.length <= bytes.length * 0.9 ? [writeFile(join(folder, f + (i ? ".gz" : ".br")), v)] : [],
    ),
  );
}

/** Build plugin: the compressible files of the bundle, AT_ONCE at a time. */
export function precompression(): Plugin {
  return {
    name: "elpis-precompression",
    apply: "build",
    async writeBundle(output, bundle) {
      const folder = output.dir ?? "";
      const files = Object.keys(bundle).filter((f) => COMPRESSIBLE.test(f));
      let next = 0;
      const worker = async (): Promise<void> => {
        for (let f = files[next++]; f !== undefined; f = files[next++]) await compress(folder, f);
      };
      await Promise.all(Array.from({ length: AT_ONCE }, worker));
    },
  };
}
