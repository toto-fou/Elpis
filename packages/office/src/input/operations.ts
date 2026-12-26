// SPDX-License-Identifier: MIT
/** packages/office/src/input/operations.ts — the operations of an edit: each is its names, the fields it takes and what it does; those a model sends are all understood before the first is done. */
import { OfficeError } from "./error";
import { choose, fold, isEmpty, isFields, plainText, rename, unwrapJson } from "./fields";
import type { Aliases, Named, Notes } from "./fields";

/** An operation as it was sent, and its place in the list for the messages; what reads it says which fields it needs. */
export class Asked<in Name extends string> {
  readonly fields: Named<Name>;
  readonly where: string;

  constructor(fields: Named<Name>, where: string) {
    this.fields = fields;
    this.where = where;
  }

  has(...names: Name[]): boolean {
    return names.some((name) => !isEmpty(this.fields[name]));
  }

  text(name: Name): string {
    return plainText(this.fields[name]);
  }

  /** A field the operation cannot do without. */
  required(name: Name, example?: unknown): unknown {
    const value = this.fields[name];
    if (isEmpty(value)) throw this.refuse(`'${name}' is required`, { fix: `add '${name}'`, example });
    return value;
  }

  /** The error that says why it cannot be done, and what to send. */
  refuse(why: string, help: { code?: string; fix?: string; example?: unknown } = {}): OfficeError {
    return new OfficeError(`${this.where}: ${why}`, { code: "invalid_op", ...help });
  }
}

interface Operation<Target, Name extends string = string> {
  /** Other names it is called by. */
  readonly names: readonly string[];
  readonly fields: Aliases<Name>;
  /** The fields that tell it when its name is missing. */
  readonly signs?: readonly string[];
  /** Does it, and says in a few words what was done. */
  readonly run: (target: Target, asked: Asked<Name>) => string | Promise<string>;
}
export type Operations<Target> = Readonly<Record<string, Operation<Target>>>;

/** Declares the operations on a target: the compiler refuses one that reads a field it does not name. */
export const operationOn =
  <Target>() =>
  <Name extends string>(operation: Operation<Target, Name>): Operation<Target, Name> =>
    operation;

const NAME_KEYS = ["op", "action", "type", "operation", "kind", "command", "do", "verb"];

/** The list of operations; one given alone is accepted. */
function listIn(given: unknown, example: unknown): unknown[] {
  let list = unwrapJson(given);
  if (isFields(list))
    list = isFields(list["ops"]) || Array.isArray(list["ops"]) ? [list["ops"]].flat() : [list];
  if (Array.isArray(list) && list.length > 0) return list;
  throw new OfficeError("ops is empty: nothing to do", {
    code: "no_ops",
    fix: "ops = a list of operations, at least one",
    example,
  });
}

/** Does the operations in their order; returns what each one did. `before` is called at the start of each. */
export async function runOperations<Target>(
  given: unknown,
  operations: Operations<Target>,
  target: Target,
  { notes, example, before }: { notes: Notes; example: unknown; before?: () => void },
): Promise<string[]> {
  const names = Object.fromEntries(Object.entries(operations).map(([name, { names: n }]) => [name, n]));
  const read = listIn(given, example).map((item, index): [Operation<Target>, Asked<string>] => {
    const raw = unwrapJson(item);
    if (!isFields(raw))
      throw new OfficeError(`ops[${index}] is not an object`, {
        code: "invalid_op",
        fix: 'each operation is {"op": "...", ...}',
        example,
      });
    const keys = Object.keys(raw).filter((k) => typeof raw[k] === "string");
    const [key] = NAME_KEYS.flatMap((name) => keys.filter((k) => fold(k) === name));
    const rest = Object.fromEntries(Object.entries(raw).filter(([k]) => k !== key));
    const said = key === undefined ? undefined : raw[key];
    let name = said === undefined ? null : choose(said, names, notes, `ops[${index}].op`);
    if (said === undefined) {
      const sent = new Set(Object.keys(rest).map(fold));
      const told = Object.entries(operations).find(([, { signs = [] }]) => signs.some((s) => sent.has(s)));
      name = told?.[0] ?? null;
      if (name !== null) notes.fix(`ops[${index}]: no 'op' given, read as '${name}' from its fields`);
    }
    const operation = name === null ? undefined : operations[name];
    if (name === null || operation === undefined)
      throw new OfficeError(
        `ops[${index}]: ${said === undefined ? "missing 'op'" : `unknown operation '${String(said)}'`}`,
        { code: "unknown_op", fix: `op is one of: ${Object.keys(operations).join(", ")}`, example },
      );
    const where = `ops[${index}] (${name})`;
    return [operation, new Asked(rename(rest, operation.fields, notes, `ops[${index}].`), where)];
  });
  const done: string[] = [];
  for (const [operation, asked] of read) {
    before?.();
    done.push(await operation.run(target, asked));
  }
  return done;
}
