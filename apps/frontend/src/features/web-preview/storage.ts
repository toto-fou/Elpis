// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/web-preview/storage.ts — what a previewed application keeps in the browser: its storages follow the frame in its name, its cookies are asked of Elpis, since a page without an origin has neither. */

type Texts = Record<string, string>;
interface Kept {
  localStorage: Texts;
  sessionStorage: Texts;
  /** `window.name`, as the application sees it. */
  name: string;
}

/** Characters, for both storages together. */
const MAX_KEPT = 1_000_000;
/** Elpis may be busy: started without its storages, the application would soon replace them. */
const ANSWER_MS = 10_000;
const asObject = (v: unknown): object => (v !== null && typeof v === "object" ? v : {});

/** The texts of an object, in one without a prototype: any name can be a key. */
function texts(v: unknown): Texts {
  const out = Object.create(null) as Texts;
  for (const [key, value] of Object.entries(asObject(v))) if (typeof value === "string") out[key] = value;
  return out;
}

/** The object of a JSON text, empty for any other text. */
export function parsedObject(text: string): Record<string, unknown> {
  try {
    return asObject(JSON.parse(text)) as Record<string, unknown>;
  } catch (e) {
    if (e instanceof SyntaxError) return {};
    throw e;
  }
}

const isKept = (text: string): boolean => "localStorage" in parsedObject(text);

function readKept(text: string): Kept {
  const { localStorage, sessionStorage, name } = parsedObject(text);
  return {
    localStorage: texts(localStorage),
    sessionStorage: texts(sessionStorage),
    // The one its own page gave to a frame, before anything was kept there.
    name: isKept(text) ? (typeof name === "string" ? name : "") : text,
  };
}

/** A `Storage` whose content is a plain object; `changed` runs before each write with what it adds, and may refuse it. */
function storageOf(data: Texts, changed: (added: number) => void): Storage {
  // As kept, where a quote takes two characters.
  const written = (key: string, text: string): number => JSON.stringify([key, text]).length;
  const sizeOf = (key: string): number => (key in data ? written(key, data[key] ?? "") : 0);
  const remove = (key: string): void => {
    changed(-sizeOf(key));
    Reflect.deleteProperty(data, key);
  };
  const methods = {
    getItem: (key: unknown) => data[String(key)] ?? null,
    setItem: (key: unknown, value: unknown) => {
      const name = String(key);
      const text = String(value);
      changed(written(name, text) - sizeOf(name));
      data[name] = text;
    },
    removeItem: (key: unknown) => remove(String(key)),
    clear: () => Object.keys(data).forEach(remove),
    key: (i: number) => Object.keys(data)[i] ?? null,
  };
  return new Proxy(methods, {
    get: (_m, key) =>
      key === "length" ? Object.keys(data).length : (Reflect.get(methods, key) ?? data[String(key)]),
    set: (_m, key, value) => {
      methods.setItem(key, value);
      return true;
    },
    deleteProperty: (_m, key) => {
      remove(String(key));
      return true;
    },
    has: (_m, key) => Reflect.has(methods, key) || String(key) in data,
    ownKeys: () => Object.keys(data),
    getOwnPropertyDescriptor: (_m, key) => Object.getOwnPropertyDescriptor(data, key),
  }) as unknown as Storage;
}

/** What the page around this one keeps for a new frame; nothing when it does not answer. */
const askedOf = (page: Window): Promise<string> =>
  new Promise((found) => {
    window.addEventListener("message", ({ source, data }: MessageEvent<unknown>) => {
      if (source === page && typeof data === "string" && (!data || isKept(data))) found(data);
    });
    setTimeout(found, ANSWER_MS, "");
  });

/** Storages of the page, kept from one page to the next in the name of its frame; `saved` receives them as a text once they rest, or nothing to ask for them. Returns what tells that they are there, and how to give them to a frame of the page. */
export function keepStorages(saved: (kept: string) => void): { ready: Promise<void>; text: () => string } {
  const slot = Object.getOwnPropertyDescriptor(window, "name");
  const kept = readKept(window.name);
  let size = JSON.stringify(kept).length;
  let isPending = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = (): void => {
    isPending = false;
    const text = JSON.stringify(kept);
    slot?.set?.call(window, text);
    clearTimeout(timer);
    timer = setTimeout(() => saved(text), 300);
  };
  const changed = (added: number): void => {
    if (added > 0 && size + added > MAX_KEPT)
      throw new DOMException("The storage is full.", "QuotaExceededError");
    size += added;
    // Once for all the writes of a same task, and before the page is left.
    if (!isPending) queueMicrotask(save);
    isPending = true;
  };
  for (const which of ["localStorage", "sessionStorage"] as const)
    Object.defineProperty(window, which, { value: storageOf(kept[which], changed), configurable: true });
  Object.defineProperty(window, "name", {
    get: () => kept.name,
    set: (name: unknown) => {
      kept.name = String(name);
      changed(0);
    },
    configurable: true,
  });

  const text = (): string => JSON.stringify(kept);
  const isNew = !isKept(String(slot?.get?.call(window)));
  // Also what the former page wrote just before it was left.
  saved(isNew ? "" : text());
  const ready = isNew
    ? askedOf(parent).then((found) => {
        const { localStorage, sessionStorage, name } = readKept(found);
        Object.assign(kept.localStorage, localStorage);
        Object.assign(kept.sessionStorage, sessionStorage);
        kept.name ||= name;
        size = text().length;
      })
    : Promise.resolve();
  return { ready, text };
}

/** `document.cookie`, read and written where the cookies of the server are kept. */
export function keepCookies(base: string): void {
  // The browser's own: a library may read the cookies from its own `send`.
  const { open, send } = XMLHttpRequest.prototype;
  const ask = (method: string, line?: string): string => {
    const asked = new XMLHttpRequest();
    open.call(asked, method, `${location.origin}${base}?${location.pathname.replace(base, "")}`, false);
    try {
      send.call(asked, line);
    } catch (e) {
      // The browser waits for no answer while a page is left.
      if (e instanceof DOMException) return "";
      throw e;
    }
    return asked.status === 200 ? asked.responseText : "";
  };
  Object.defineProperty(document, "cookie", {
    get: () => ask("GET"),
    set: (line: unknown) => void ask("POST", String(line)),
    configurable: true,
  });
}
