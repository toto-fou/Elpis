// SPDX-License-Identifier: MIT
/** packages/browser/test/index.ts — `./test` entry: the sockets of fake browser services belong to the account that runs the tests. */
import { reglagesServiceBac } from "../src/mode";

reglagesServiceBac.uid = process.getuid?.() ?? 0;
