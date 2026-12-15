// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/engines.ts — engine type declared in the form (alias of `llama.engine`) and what the console shows for it. */

import type { TextKey } from "../../platform/i18n";

type EngineTypeConsole = "llamacpp" | "vllm" | "sglang" | "generic";

const ALIAS: Readonly<Record<string, EngineTypeConsole>> = {
  "": "llamacpp",
  llamacpp: "llamacpp",
  "llama.cpp": "llamacpp",
  "llama-cpp": "llamacpp",
  llama_cpp: "llamacpp",
  llama: "llamacpp",
  vllm: "vllm",
  sglang: "sglang",
};

/** Same normalization as the server (`typeMoteurLlama`): known aliases, else generic. */
export function declaredType(raw: unknown): EngineTypeConsole {
  const key = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return ALIAS[key] ?? "generic";
}

interface ConsoleProfile {
  summary: TextKey;
  port: number;
  concurrence: TextKey;
}

const PROFILES: Readonly<Record<EngineTypeConsole, ConsoleProfile>> = {
  llamacpp: {
    summary: "admin:engines.profile.llamacpp.summary",
    port: 8080,
    concurrence: "admin:engines.profile.llamacpp.concurrency",
  },
  vllm: {
    summary: "admin:engines.profile.vllm.summary",
    port: 8000,
    concurrence: "admin:engines.profile.vllm.concurrency",
  },
  sglang: {
    summary: "admin:engines.profile.sglang.summary",
    port: 30000,
    concurrence: "admin:engines.profile.sglang.concurrency",
  },
  generic: {
    summary: "admin:engines.profile.generic.summary",
    port: 8000,
    concurrence: "admin:engines.profile.generic.concurrency",
  },
};

export function consoleProfile(type: EngineTypeConsole): ConsoleProfile {
  return PROFILES[type];
}
