// SPDX-License-Identifier: MIT
/** packages/auth/test/reading-pins.test.ts — how the session payload, the session settings, account rows, token rows, token policy and group rows are read: form → outcome. */
import { describe, expect, it } from "vitest";

import { accesPerime } from "../src/etat-compte";
import { exigerRole, exigerUtilisateur } from "../src/garde";
import type { DependancesAuth } from "../src/garde";
import { listGroups } from "../src/groupes";
import { politique, resoudreJeton } from "../src/jetons";
import type { DependancesJetons } from "../src/jetons";
import { methodeDuCompte } from "../src/comptes";
import { fluxEncoreValide, Session, validerSession } from "../src/session";
import type { LigneUtilisateur } from "../src/session";
import { EXPECTED } from "./reading-pins.expected";
import { poserIdentite } from "./aides-session";

const NOW = 1_800_000_000;
const ABSENT = "ABSENT";

/** A form is JSON text, `NaN`, `Infinity`, or `ABSENT` for a missing key. */
function value(form: string): unknown {
  if (form === "NaN") return Number.NaN;
  if (form === "Infinity") return Number.POSITIVE_INFINITY;
  return JSON.parse(form);
}

function withField(base: Record<string, string>, field: string, form: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries({ ...base, [field]: form })) if (v !== ABSENT) out[k] = value(v);
  return out;
}

async function outcome(run: () => unknown): Promise<string> {
  try {
    const r = await run();
    return typeof r === "string" ? r : (JSON.stringify(r) ?? "undefined");
  } catch (e) {
    return `throws ${e instanceof Error ? e.name : "?"}`;
  }
}

type Table = Record<string, unknown>;
type Forms = Record<string, Record<string, string>>;

async function table(
  forms: Record<string, readonly string[]>,
  run: (field: string, form: string) => unknown,
): Promise<Forms> {
  const out: Forms = {};
  for (const [field, list] of Object.entries(forms)) {
    out[field] = {};
    for (const form of list)
      (out[field] as Record<string, string>)[form] = await outcome(() => run(field, form));
  }
  return out;
}

const TIME_FORMS = [
  String(NOW - 10),
  `"${NOW - 10}"`,
  `${NOW - 10}.5`,
  "true",
  "false",
  "null",
  "0",
  ABSENT,
  "NaN",
  "Infinity",
  "-1",
  "[1]",
  "{}",
  '"abc"',
  '""',
];

// ── session payload read by validerSession ───────────────────────────────────

const SESSION_BASE: Record<string, string> = {
  user_id: "1",
  _login_ts: String(NOW - 10),
  _sid: '"sid1"',
  _auth: '"password"',
  _exp: String(NOW + 1000),
  _last_activity_ts: String(NOW - 20),
};
const SESSION_FORMS: Record<string, readonly string[]> = {
  _login_ts: TIME_FORMS,
  _exp: [
    String(NOW + 1000),
    String(NOW - 1),
    `"${NOW + 1000}"`,
    "null",
    "true",
    ABSENT,
    "NaN",
    "Infinity",
    "0",
    "[1]",
  ],
  _sid: ['"sid1"', '"revoked"', '""', "null", "5", "true", "0", "[]", "{}", ABSENT],
  _auth: ['"password"', '"oidc:a"', '"other"', '""', "null", "5", "true", ABSENT],
  _last_activity_ts: TIME_FORMS,
};
const LIGNE: LigneUtilisateur = { id: 1, username: "u", is_admin: 0, session_min_ts: 0, must_change_pwd: 0 };

async function validity(
  session: Record<string, unknown>,
  cfg: unknown,
  ligne: LigneUtilisateur | null = LIGNE,
): Promise<string> {
  const s = new Session();
  poserIdentite(s, session);
  const r = await validerSession(s, 1, {
    config: () => ({ security: { session: cfg } }),
    utilisateur: async () => ligne,
    revoquee: async (sid) => sid === "revoked",
    maintenant: () => NOW,
    sessionAdmise: (auth, l) => methodeDuCompte(auth, { ...l, pass_hash: "h" }),
  });
  return r.valide ? "valid" : "refused";
}

describe("session payload: form → verdict of validerSession", () => {
  for (const field of Object.keys(SESSION_FORMS))
    it(field, async () => {
      const got = await table({ [field]: SESSION_FORMS[field] ?? [] }, (f, form) =>
        validity(withField(SESSION_BASE, f, form), { idle_timeout_sec: 600 }),
      );
      expect(got[field]).toEqual(EXPECTED.session[field]);
    });
});

const CONFIG_FORMS: Record<string, readonly string[]> = {
  max_age_sec: [
    "86400",
    "5",
    '"5"',
    '" 5 "',
    "5.9",
    "true",
    "false",
    "null",
    '"abc"',
    '""',
    "-5",
    "1e999",
    "[5]",
    ABSENT,
  ],
  idle_timeout_sec: [
    "600",
    "600.5",
    "5",
    '"5"',
    '"1_0"',
    "5.9",
    "true",
    "false",
    "null",
    '"abc"',
    '""',
    "-5",
    "[5]",
    ABSENT,
  ],
  global_min_ts: [
    String(NOW - 5),
    String(NOW - 20),
    `"${NOW - 5}"`,
    `${NOW - 5}.5`,
    "true",
    "false",
    "null",
    '"abc"',
    '""',
    '"nan"',
    '"inf"',
    "NaN",
    "0",
    "[1]",
    ABSENT,
  ],
};

describe("session settings: form → verdict of validerSession", () => {
  for (const key of Object.keys(CONFIG_FORMS))
    it(key, async () => {
      const got = await table({ [key]: CONFIG_FORMS[key] ?? [] }, async (k, form) => {
        const cfg: Record<string, unknown> = {};
        if (form !== ABSENT) cfg[k] = value(form);
        return validity(withField(SESSION_BASE, "_exp", ABSENT), cfg);
      });
      expect(got[key]).toEqual(EXPECTED.config[key]);
    });

  it("a session settings section that is not an object", async () => {
    const got: Record<string, string> = {};
    for (const form of ['"x"', "[1]", "null", "5", "{}"]) {
      const s = new Session();
      poserIdentite(s, withField(SESSION_BASE, "_exp", ABSENT));
      got[form] = await outcome(async () => {
        const r = await validerSession(s, 1, {
          config: () => ({ security: { session: value(form) } }),
          utilisateur: async () => LIGNE,
          revoquee: async () => false,
          maintenant: () => NOW,
        });
        return r.valide ? "valid" : "refused";
      });
    }
    expect(got).toEqual(EXPECTED.config["section"]);
  });
});

describe("account row session floor: form → verdict of validerSession", () => {
  it("session_min_ts", async () => {
    const forms = [
      "0",
      "null",
      String(NOW - 20),
      String(NOW - 5),
      `"${NOW - 5}"`,
      '"x"',
      '""',
      "true",
      "false",
      "NaN",
      "Infinity",
      "[1]",
      ABSENT,
    ];
    const got: Record<string, string> = {};
    for (const form of forms) {
      const ligne: Record<string, unknown> = { ...LIGNE };
      if (form === ABSENT) delete ligne["session_min_ts"];
      else ligne["session_min_ts"] = value(form);
      got[form] = await outcome(() => validity(withField(SESSION_BASE, "_exp", ABSENT), {}, ligne));
    }
    expect(got).toEqual(EXPECTED.account["session_min_ts"]);
  });
});

// ── stream revalidation ──────────────────────────────────────────────────────

describe("stream revalidation: form → verdict of fluxEncoreValide", () => {
  const run = (
    loginTs: unknown,
    sid: unknown,
    meta: { exp?: unknown; auth?: unknown },
    etat: unknown = 0,
  ): Promise<boolean> =>
    fluxEncoreValide(
      1,
      loginTs,
      sid,
      {
        config: () => ({}),
        revoquee: async (s) => s === "revoked",
        maintenant: () => NOW,
        sessionMinTs: async () => etat as number,
        sessionAdmise: (auth, l) => methodeDuCompte(auth, { ...l, pass_hash: "h" }),
      },
      meta,
    );
  it("login time, session id, expiry, method, floor", async () => {
    const out: Table = {
      loginTs: await table({ loginTs: TIME_FORMS }, (_f, form) =>
        run(value(form === ABSENT ? "null" : form), "sid1", {}),
      ),
      sid: await table({ sid: SESSION_FORMS["_sid"] ?? [] }, (_f, form) =>
        run(NOW - 10, form === ABSENT ? undefined : value(form), {}),
      ),
      exp: await table({ exp: SESSION_FORMS["_exp"] ?? [] }, (_f, form) =>
        run(NOW - 10, "sid1", form === ABSENT ? {} : { exp: value(form) }),
      ),
      auth: await table({ auth: SESSION_FORMS["_auth"] ?? [] }, (_f, form) =>
        run(NOW - 10, "sid1", form === ABSENT ? {} : { auth: value(form) }),
      ),
      floor: await table(
        {
          floor: [
            "0",
            "null",
            String(NOW - 20),
            String(NOW - 5),
            '"x"',
            "true",
            "NaN",
            '{"min":0}',
            `{"min":${NOW - 5}}`,
            '{"min":"x"}',
            `{"suspended_at":${NOW}}`,
            `{"suspended_at":"x"}`,
            "undefined",
          ],
        },
        (_f, form) => run(NOW - 10, "sid1", {}, form === "undefined" ? undefined : value(form)),
      ),
    };
    expect(out).toEqual(EXPECTED.flux);
  });
});

// ── exigerUtilisateur and exigerRole ─────────────────────────────────────────

function authDep(row: unknown): DependancesAuth {
  return {
    base: { get: async () => row } as unknown as DependancesAuth["base"],
    config: () => ({}),
    attributsCookie: () => ({ cookie_name: "c", same_site: "lax", https_only: false, max_age: 1000 }),
    secret: () => "s",
    jetonService: () => "",
    maintenant: () => NOW,
  };
}

function request(session: Session): Parameters<typeof exigerUtilisateur>[0] {
  return { session, url: "/api/x", headers: {} } as unknown as Parameters<typeof exigerUtilisateur>[0];
}

describe("account in the session: form → verdict of the guards", () => {
  it("user_id and must_change_pwd", async () => {
    const guard = async (state: Record<string, unknown>, row: Record<string, unknown>): Promise<string> => {
      const s = new Session();
      poserIdentite(s, state);
      return outcome(async () => {
        try {
          const uid = await exigerUtilisateur(
            request(s),
            authDep({ username: "u", session_min_ts: 0, ...row }),
          );
          return `uid ${uid}`;
        } catch (e) {
          const status = e instanceof Error && "statusCode" in e ? String(e.statusCode) : "?";
          return `${status}${s.vide ? " cleared" : ""}${e instanceof Error ? ` ${e.message}` : ""}`;
        }
      });
    };
    const out: Table = {
      user_id: await table(
        {
          user_id: [
            "1",
            "7",
            "-1",
            "0",
            '"1"',
            '"abc"',
            "1.5",
            "1.0",
            "true",
            "false",
            "null",
            ABSENT,
            "NaN",
            "Infinity",
            "[1]",
            "{}",
            '""',
            "9007199254740993",
          ],
        },
        (_f, form) =>
          guard(withField({ _login_ts: String(NOW - 10) }, "user_id", form), { must_change_pwd: 0 }),
      ),
      must_change_pwd: await table(
        { must_change_pwd: ["0", "1", "2", "null", '"0"', '"1"', '""', "true", "false", "NaN", ABSENT] },
        (_f, form) =>
          guard({ user_id: 1, _login_ts: NOW - 10 }, form === ABSENT ? {} : { must_change_pwd: value(form) }),
      ),
    };
    expect(out).toEqual({
      user_id: EXPECTED.guards["user_id"],
      must_change_pwd: EXPECTED.guards["must_change_pwd"],
    });
  });

  it("is_admin", async () => {
    const forms = [
      "0",
      "1",
      "2",
      "3",
      "-1",
      "null",
      '"1"',
      '"2"',
      "true",
      "false",
      "1.0",
      "NaN",
      "[1]",
      ABSENT,
    ];
    const out: Record<string, string> = {};
    for (const form of forms) {
      const s = new Session();
      poserIdentite(s, { user_id: 1, _login_ts: NOW - 10 });
      const row: Record<string, unknown> = { username: "u", session_min_ts: 0, must_change_pwd: 0 };
      if (form !== ABSENT) row["is_admin"] = value(form);
      const run = (roles: readonly number[]): Promise<string> =>
        outcome(async () => {
          try {
            await exigerRole(request(s), authDep(row), roles, "no");
            return "granted";
          } catch (e) {
            return e instanceof Error && "statusCode" in e ? `refused ${String(e.statusCode)}` : "throws";
          }
        });
      out[form] = `${await run([1])} | ${await run([1, 2])}`;
    }
    expect(out).toEqual(EXPECTED.roles["is_admin"]);
  });
});

// ── external identity freshness ──────────────────────────────────────────────

describe("identity columns: form → verdict of accesPerime", () => {
  it("ident_is_admin and ident_checked_at", () => {
    const adminForms = ["0", "1", "2", "null", '"1"', "true", "1.0", "NaN", "[1]", ABSENT];
    const checkedForms = [
      String(NOW - 100),
      `"${NOW - 100}"`,
      String(NOW - 100 * 86400),
      "0",
      "-1",
      "null",
      '"x"',
      '""',
      "true",
      "NaN",
      "Infinity",
      "[1]",
      ABSENT,
    ];
    const pack = (f: string[], read: (form: string) => boolean): Record<string, string> =>
      Object.fromEntries(f.map((x) => [x, read(x) ? "stale" : "fresh"]));
    const out = {
      ident_is_admin: pack(adminForms, (form) => {
        const ligne: Record<string, unknown> = { ident_provider_id: null };
        if (form !== ABSENT) ligne["ident_is_admin"] = value(form);
        return accesPerime(ligne, new Map(), NOW, true);
      }),
      ident_checked_at: pack(checkedForms, (form) => {
        const ligne: Record<string, unknown> = { ident_provider_id: "p", ident_is_admin: 0 };
        if (form !== ABSENT) ligne["ident_checked_at"] = value(form);
        return accesPerime(ligne, new Map([["p", 30]]), NOW, false);
      }),
    };
    expect(out).toEqual(EXPECTED.identity);
  });
});

// ── token policy and token rows ──────────────────────────────────────────────

describe("token policy: form → policy", () => {
  it("each key", async () => {
    const forms: Record<string, readonly string[]> = {
      tools_enabled: [
        "true",
        "false",
        '"false"',
        '"0"',
        '"off"',
        '"OFF"',
        '"no"',
        '"true"',
        '"yes"',
        "0",
        "1",
        "null",
        '"maybe"',
        '""',
        "[]",
        "{}",
        ABSENT,
      ],
      tools_families: [
        '"fs,shell"',
        '" fs , shell "',
        '["fs","shell"]',
        '["fs",5,null]',
        '"fs,fs,x"',
        '""',
        "[]",
        "null",
        "5",
        "true",
        "{}",
        '{"fs":1}',
        '"fs;shell"',
        ABSENT,
      ],
      max_days: [
        "90",
        "0",
        "3650",
        "5000",
        "-5",
        '"30"',
        '" 30 "',
        '"1_0"',
        "30.7",
        "true",
        "null",
        '"abc"',
        '""',
        "[1]",
        ABSENT,
      ],
      max_per_user: ["20", "0", "1", "1000", "5000", '"7"', "7.5", "true", "null", '"abc"', "[1]", ABSENT],
    };
    const out = await table(forms, (key, form) => {
      const tokens: Record<string, unknown> = {};
      if (form !== ABSENT) tokens[key] = value(form);
      const p = politique({ mcp: { tokens } });
      return key === "tools_enabled"
        ? p.tools_enabled
        : key === "tools_families"
          ? p.tools_families
          : key === "max_days"
            ? p.max_days
            : p.max_per_user;
    });
    expect(out).toEqual(EXPECTED.policy);
  });
});

const TOKEN = `ept_${"a".repeat(40)}`;
const TOKEN_ROW: Record<string, string> = {
  id: "5",
  user_id: "7",
  kind: '"tools"',
  name: '"n"',
  hint: '"aaaa"',
  families: '"fs,shell"',
  created_at: String(NOW - 100),
  expires_at: String(NOW + 1000),
  last_used_at: "null",
  username: '"u"',
  suspended_at: "0",
};

describe("token row: form → resolved token", () => {
  it("each column", async () => {
    const forms: Record<string, readonly string[]> = {
      id: ["5", '"5"', "0", "5.5", "null", "true", ABSENT],
      user_id: ["7", '"7"', "0", "null", "true", ABSENT],
      kind: ['"tools"', '"vision"', '"other"', "5", "null", ABSENT],
      families: ['"fs,shell"', '""', '"fs,,shell"', '"x"', "null", "5", ABSENT],
      expires_at: [
        String(NOW + 1000),
        String(NOW - 1),
        `"${NOW + 1000}"`,
        `"${NOW - 1}"`,
        "null",
        "0",
        "true",
        '"x"',
        '""',
        "NaN",
        "[1]",
        ABSENT,
      ],
      username: ['"u"', '""', "null", "5", "true", ABSENT],
      suspended_at: ["0", "null", `${NOW}`, '"0"', '"x"', ABSENT],
    };
    const out = await table(forms, async (field, form) => {
      const row = withField(TOKEN_ROW, field, form);
      const dep: DependancesJetons = {
        base: { get: async () => row } as unknown as DependancesJetons["base"],
        config: () => ({}),
        maintenant: () => NOW,
        revoquerOauth: async () => 0,
      };
      const r = await resoudreJeton(dep, TOKEN, ["tools", "vision"], false);
      return r === null
        ? "refused"
        : {
            id: r.id,
            user_id: r.user_id,
            kind: r.kind,
            families: r.families,
            expires_at: r.expires_at,
            username: r.username,
          };
    });
    expect(out).toEqual(EXPECTED.tokens);
  });
});

// ── group rows ───────────────────────────────────────────────────────────────

describe("group row: form → listed group", () => {
  it("each column", async () => {
    const base: Record<string, string> = {
      id: "3",
      name: '"g"',
      description: '"d"',
      created_at: "1700000000.5",
      member_count: "2",
    };
    const forms: Record<string, readonly string[]> = {
      id: ["3", '"3"', "null", "3.5", "true"],
      created_at: ["1700000000.5", "1700000000", '"1700000000"', "null", '"x"', "true", "NaN"],
      member_count: ["2", '"2"', "null", "2.5"],
    };
    const out = await table(forms, (field, form) =>
      listGroups({ all: async () => [withField(base, field, form)] } as unknown as Parameters<
        typeof listGroups
      >[0]).then((rows) =>
        JSON.stringify(rows, (_k, v: unknown) => (typeof v === "number" && Number.isNaN(v) ? "NaN" : v)),
      ),
    );
    expect(out).toEqual(EXPECTED.groups);
  });
});
