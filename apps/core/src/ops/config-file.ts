// SPDX-License-Identifier: MIT
/** apps/core/src/ops/config-file.ts — config.json read back before a page or a task rewrites it. */
import { readFileSync } from "node:fs";

import { estDict, HttpError, statIfPresent, UTF8, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config, CONFIG_ILLISIBLE } from "@elpis/config";

/** config.json to rewrite: absent = `{}`; anything but a readable object, an empty file included, = 500, never overwritten. */
export function readConfigToRewrite(): Dict {
  const file = config.CONFIG_JSON_PATH;
  if (statIfPresent(file) === undefined) return {};
  let read: unknown;
  let failure: unknown = new TypeError("not a JSON object");
  try {
    read = JSON.parse(UTF8.strict.decode(readFileSync(file)));
  } catch (e) {
    failure = e;
  }
  if (estDict(read)) return read;
  warnThrottled("[config] config.json cannot be read, nothing saved", failure);
  throw new HttpError(500, CONFIG_ILLISIBLE);
}
