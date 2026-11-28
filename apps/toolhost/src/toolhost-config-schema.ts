// SPDX-License-Identifier: MIT
/** apps/toolhost/src/toolhost-config-schema.ts — `toolhost.json` read through one schema: the forms each key accepts; a key that does not read is left unset and named in `unreadable` (the caller applies its default and traces), never a failure of the file. */
import { decimalFromText, integerFromText, trimWhiteSpace } from "@elpis/config";
import { z } from "zod";

/** What one key gave: nothing (absent, `null`, blank text), a value, or a form it does not accept. */
type KeyRead<T> =
  | { readonly state: "unset" }
  | { readonly state: "value"; readonly value: T }
  | { readonly state: "unreadable" };

const isBlank = (v: unknown): boolean => v === null || (typeof v === "string" && trimWhiteSpace(v) === "");

/** A key read by `forms`; absent, `null` and blank text are unset (`blankIsValue`: only absent and `null`). */
function key<T>(forms: z.ZodType<T>, options: { blankIsValue?: true } = {}) {
  return z
    .unknown()
    .optional()
    .transform((v): KeyRead<T> => {
      if (v === undefined || v === null || (options.blankIsValue === undefined && isBlank(v)))
        return { state: "unset" };
      const read = forms.safeParse(v);
      return read.success ? { state: "value", value: read.data } : { state: "unreadable" };
    });
}

const textForm = z.string();
const portForm = z.union([
  z.number().refine(Number.isSafeInteger),
  z.string().transform((s, ctx) => {
    const n = integerFromText(s);
    if (n === undefined) ctx.addIssue({ code: "custom", message: "expected an integer" });
    return n ?? z.NEVER;
  }),
]);
const decimalForm = z.union([
  z.number().refine(Number.isFinite),
  z.string().transform((s, ctx) => {
    const n = decimalFromText(s);
    if (n === undefined) ctx.addIssue({ code: "custom", message: "expected a number" });
    return n ?? z.NEVER;
  }),
]);
/** A list of texts or a text; the other forms of a list's items are dropped (and counted by the caller through `skippedItems`). */
const familiesForm = z.union([z.array(z.unknown()), z.string()]);

/** A section of keys; any other form (a text, a list) leaves every key of it unset and is itself unreadable. */
function section<S extends z.ZodRawShape>(shape: S) {
  const inner = z.object(shape);
  return z
    .unknown()
    .optional()
    .transform((v) => {
      if (v === undefined || v === null) return { unreadable: false, keys: inner.parse({}) };
      const read = inner.safeParse(v);
      return read.success
        ? { unreadable: false, keys: read.data }
        : { unreadable: true, keys: inner.parse({}) };
    });
}

export const toolhostFileSchema = z.object({
  bind: section({
    host: key(textForm),
    port: key(portForm),
    transport: key(textForm),
    transports: key(z.array(z.unknown())),
  }),
  token_file: key(textForm),
  families: key(familiesForm, { blankIsValue: true }),
  familles_natives: z.unknown().optional(),
  sandbox_dir: key(textForm),
  db_path: key(textForm),
  app_url: key(textForm),
  assets: section({ pw_dir: key(textForm), desktop_dir: key(textForm) }),
  identity_max_skew_s: key(decimalForm),
  mcp_upstream: key(textForm),
  mcp_upstream_sse: key(textForm),
});

/** The families key as it reads: a list (its items that are not text are counted, not kept) or a text in the grammar of `LOCAL_MCP_TOOL_FAMILIES`. */
export type FamiliesKey =
  | { readonly kind: "list"; readonly names: string[]; readonly skippedItems: number }
  | { readonly kind: "text"; readonly text: string };

/** The settings `toolhost.json` holds, typed; every key is `undefined` when unset or unreadable. */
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
  readonly identityMaxSkewS: number | undefined;
  /** `mcp_upstream` and `mcp_upstream_sse` hold a text: the obsolete upstream is declared. */
  readonly upstream: boolean;
  readonly upstreamSse: boolean;
  /** Paths of the keys that hold a form they do not accept (never their values). */
  readonly unreadable: readonly string[];
}

function valueOf<T>(read: KeyRead<T>): T | undefined {
  return read.state === "value" ? read.value : undefined;
}

function textsOf(items: readonly unknown[]): string[] {
  return items.filter((x): x is string => typeof x === "string");
}

type ParsedFile = z.output<typeof toolhostFileSchema>;

function typed(f: ParsedFile): ToolhostFile {
  const unreadable: string[] = [];
  const track = (path: string, k: KeyRead<unknown>): void => {
    if (k.state === "unreadable") unreadable.push(path);
  };
  if (f.bind.unreadable) unreadable.push("bind");
  if (f.assets.unreadable) unreadable.push("assets");
  track("bind.host", f.bind.keys.host);
  track("bind.port", f.bind.keys.port);
  track("bind.transport", f.bind.keys.transport);
  track("bind.transports", f.bind.keys.transports);
  track("token_file", f.token_file);
  track("families", f.families);
  track("sandbox_dir", f.sandbox_dir);
  track("db_path", f.db_path);
  track("app_url", f.app_url);
  track("assets.pw_dir", f.assets.keys.pw_dir);
  track("assets.desktop_dir", f.assets.keys.desktop_dir);
  track("identity_max_skew_s", f.identity_max_skew_s);
  track("mcp_upstream", f.mcp_upstream);
  track("mcp_upstream_sse", f.mcp_upstream_sse);
  const families = valueOf(f.families);
  const transports = valueOf(f.bind.keys.transports);
  return {
    host: valueOf(f.bind.keys.host),
    port: valueOf(f.bind.keys.port),
    transport: valueOf(f.bind.keys.transport),
    transports: transports === undefined ? undefined : textsOf(transports),
    tokenFile: valueOf(f.token_file),
    families:
      families === undefined
        ? undefined
        : typeof families === "string"
          ? { kind: "text", text: families }
          : {
              kind: "list",
              names: textsOf(families),
              skippedItems: families.length - textsOf(families).length,
            },
    nativeFamiliesDeclared: f.familles_natives !== undefined && f.familles_natives !== null,
    sandboxDir: valueOf(f.sandbox_dir),
    dbPath: valueOf(f.db_path),
    appUrl: valueOf(f.app_url),
    pwDir: valueOf(f.assets.keys.pw_dir),
    desktopDir: valueOf(f.assets.keys.desktop_dir),
    identityMaxSkewS: valueOf(f.identity_max_skew_s),
    upstream: f.mcp_upstream.state === "value",
    upstreamSse: f.mcp_upstream_sse.state === "value",
    unreadable,
  };
}

/** `toolhost.json`'s content read key by key; `null` when `raw` is not an object. */
export function parseToolhostFile(raw: unknown): ToolhostFile | null {
  const read = toolhostFileSchema.safeParse(raw);
  return read.success ? typed(read.data) : null;
}

/** The settings of a file that holds no key. */
export const NO_FILE: ToolhostFile = typed(toolhostFileSchema.parse({}));
