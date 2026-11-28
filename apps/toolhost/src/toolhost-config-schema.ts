// SPDX-License-Identifier: MIT
/** apps/toolhost/src/toolhost-config-schema.ts — `toolhost.json` read through the config package's constructors: the forms each key accepts and its default; a key that does not read takes its default (its restrictive value on a protection) and is listed in `unreadable`, never a failure of the file. */
import {
  absentWhenNull,
  absentWhenUnset,
  failClosed,
  int,
  intOrUnset,
  parseJsonFile,
  section,
  textOrUnset,
  UNREADABLE,
  UNREADABLE_FORM,
} from "@elpis/config";
import { z } from "zod";

const listOrUnset = () => z.preprocess(absentWhenUnset, z.array(z.unknown()).nullable().default(null));

/** `families`: a list or a text in the grammar of `LOCAL_MCP_TOOL_FAMILIES`; blank text is a value, any other form is unreadable (nothing is served). */
const families = failClosed(
  z.preprocess(
    absentWhenNull,
    z
      .union([z.array(z.unknown()), z.string(), UNREADABLE_FORM])
      .nullable()
      .default(null),
  ),
  UNREADABLE,
);

const toolhostFileSchema = z.object({
  bind: section({
    host: failClosed(textOrUnset(), "127.0.0.1"),
    port: intOrUnset(),
    transport: textOrUnset(),
    transports: listOrUnset(),
  }),
  token_file: textOrUnset(),
  families,
  familles_natives: z.unknown().optional(),
  sandbox_dir: textOrUnset(),
  db_path: textOrUnset(),
  app_url: textOrUnset(),
  assets: section({ pw_dir: textOrUnset(), desktop_dir: textOrUnset() }),
  identity_max_skew_s: failClosed(int(60), 1),
  mcp_upstream: textOrUnset(),
  mcp_upstream_sse: textOrUnset(),
});

/** The families key as it reads: a list (its items that are not text are counted, not kept), a text, or a form that reads as neither. */
type FamiliesKey =
  | { readonly kind: "list"; readonly names: string[]; readonly skippedItems: number }
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "unreadable" };

/** The settings `toolhost.json` holds, typed; a key is `undefined` when unset or unreadable. */
export interface ToolhostFile {
  readonly host: string | undefined;
  readonly port: number | undefined;
  readonly transport: string | undefined;
  /** Texts of `bind.transports` (an empty list stays an empty list), `undefined` when the key is not a list. */
  readonly transports: readonly string[] | undefined;
  readonly tokenFile: string | undefined;
  readonly families: FamiliesKey | undefined;
  /** `familles_natives` is present (any value but `null`): the key is obsolete. */
  readonly nativeFamiliesDeclared: boolean;
  readonly sandboxDir: string | undefined;
  readonly dbPath: string | undefined;
  readonly appUrl: string | undefined;
  readonly pwDir: string | undefined;
  readonly desktopDir: string | undefined;
  /** 60 when unset; 1 (the restrictive value) when the key does not read. */
  readonly identityMaxSkewS: number;
  /** `mcp_upstream` and `mcp_upstream_sse` hold a text: the obsolete upstream is declared. */
  readonly upstream: boolean;
  readonly upstreamSse: boolean;
  /** Paths of the keys that hold a form they do not accept (never their values). */
  readonly unreadable: readonly string[];
}

const orUndefined = <T>(v: T | null): T | undefined => v ?? undefined;
const textsOf = (items: readonly unknown[]): string[] =>
  items.filter((x): x is string => typeof x === "string");

function typed(f: z.output<typeof toolhostFileSchema>, unreadable: readonly string[]): ToolhostFile {
  const declared = f.families;
  return {
    host: orUndefined(f.bind.host),
    port: orUndefined(f.bind.port),
    transport: orUndefined(f.bind.transport),
    transports: f.bind.transports === null ? undefined : textsOf(f.bind.transports),
    tokenFile: orUndefined(f.token_file),
    families:
      declared === null
        ? undefined
        : declared === UNREADABLE
          ? { kind: "unreadable" }
          : typeof declared === "string"
            ? { kind: "text", text: declared }
            : {
                kind: "list",
                names: textsOf(declared),
                skippedItems: declared.length - textsOf(declared).length,
              },
    nativeFamiliesDeclared: f.familles_natives !== undefined && f.familles_natives !== null,
    sandboxDir: orUndefined(f.sandbox_dir),
    dbPath: orUndefined(f.db_path),
    appUrl: orUndefined(f.app_url),
    pwDir: orUndefined(f.assets.pw_dir),
    desktopDir: orUndefined(f.assets.desktop_dir),
    identityMaxSkewS: f.identity_max_skew_s,
    upstream: f.mcp_upstream !== null,
    upstreamSse: f.mcp_upstream_sse !== null,
    unreadable,
  };
}

/** `toolhost.json`'s content read key by key; `null` when `raw` is not an object. */
export function parseToolhostFile(raw: unknown): ToolhostFile | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { file, fallbacks } = parseJsonFile(raw, toolhostFileSchema, "toolhost.json");
  return typed(
    file,
    fallbacks.map((x) => x.path),
  );
}

/** The settings of a file that holds no key. */
export const NO_FILE: ToolhostFile = typed(toolhostFileSchema.parse({}), []);
