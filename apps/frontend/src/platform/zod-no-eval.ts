// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/zod-no-eval.ts — Zod without code evaluation (CSP without 'unsafe-eval'); imported first by the entries, before any schema is built. */
import { z } from "zod";

z.config({ jitless: true });
