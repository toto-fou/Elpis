// SPDX-License-Identifier: MIT
/** packages/browser/test/index.ts — `./test` entry: the sockets of fake browser services belong to the account that runs the tests. */
import { sandboxServiceSettings } from "../src/mode";

sandboxServiceSettings.uid = process.getuid?.() ?? 0;
