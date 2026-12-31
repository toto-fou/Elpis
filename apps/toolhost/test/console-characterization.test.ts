// SPDX-License-Identifier: MIT
/** apps/toolhost/test/console-characterization.test.ts — the console's container reports on the fake docker of the suite, output by output: the lines `docker ps -a` prints and the labels `docker inspect` gives (recorded from the code of 28/11 before the typed readers; a null body is a 500). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hoteTest } from "./aides";
import type { HoteTest } from "./aides";
import { playConsole } from "./console-host";
import type { ConsoleSpec } from "./console-host";

interface Row {
  spec: ConsoleSpec;
  status: number;
  body: unknown;
}

// prettier-ignore
const ROWS: Row[] = [
  {"spec":{"name":"containers normal","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":7,"username":"bob"}],"count":1}},
  {"spec":{"name":"containers two","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n{\"id\":\"a2\",\"name\":\"elpis-sb-al\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"7|bob","elpis-sb-al":"8|al"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":7,"username":"bob"},{"id":"a2","name":"elpis-sb-al","image":"i","state":"running","status":"Up","created":"c","user_id":8,"username":"al"}],"count":2}},
  {"spec":{"name":"containers blank and invalid lines","ps":"\n  \n{nope\n{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":7,"username":"bob"}],"count":1}},
  {"spec":{"name":"containers not an object","ps":"[1]\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[],"count":0}},
  {"spec":{"name":"containers null line","ps":"null\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[],"count":0}},
  {"spec":{"name":"containers number line","ps":"5\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[],"count":0}},
  {"spec":{"name":"containers text line","ps":"\"x\"\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[],"count":0}},
  {"spec":{"name":"containers name missing","ps":"{\"id\":\"a1\"}\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[],"count":0}},
  {"spec":{"name":"containers name number","ps":"{\"id\":\"a1\",\"name\":5,\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[],"count":0}},
  {"spec":{"name":"containers name null","ps":"{\"id\":\"a1\",\"name\":null,\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[],"count":0}},
  {"spec":{"name":"containers name list","ps":"{\"id\":\"a1\",\"name\":[\"a\"],\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[],"count":0}},
  {"spec":{"name":"containers extra keys kept","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":null,\"status\":\"Up\",\"created\":\"c\",\"extra\":{\"k\":[1,2.5]}}\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":null,"status":"Up","created":"c","extra":{"k":[1,2.5]},"user_id":7,"username":"bob"}],"count":1}},
  {"spec":{"name":"containers key user_id already there","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\",\"user_id\":\"x\",\"username\":\"y\"}\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":7,"username":"bob"}],"count":1}},
  {"spec":{"name":"containers crlf","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\r\n{\"id\":\"a1\",\"name\":\"elpis-sb-al\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\r\n","labels":{"elpis-sb-bob":"7|bob","elpis-sb-al":"8|al"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":7,"username":"bob"},{"id":"a1","name":"elpis-sb-al","image":"i","state":"running","status":"Up","created":"c","user_id":8,"username":"al"}],"count":2}},
  {"spec":{"name":"containers separator inside a value","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\u2028j\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i\u2028j","state":"running","status":"Up","created":"c","user_id":7,"username":"bob"}],"count":1}},
  {"spec":{"name":"containers duplicated names","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n{\"id\":\"a2\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":7,"username":"bob"},{"id":"a2","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":7,"username":"bob"}],"count":2}},
  {"spec":{"name":"containers labels no value","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"<no value>|<no value>"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":null,"username":"<no value>"}],"count":1}},
  {"spec":{"name":"containers labels no bar","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"7"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":7,"username":null}],"count":1}},
  {"spec":{"name":"containers labels text uid","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"x|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":null,"username":"bob"}],"count":1}},
  {"spec":{"name":"containers labels underscore","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"1_0|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":null,"username":"bob"}],"count":1}},
  {"spec":{"name":"containers labels arabic","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"٣|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":null,"username":"bob"}],"count":1}},
  {"spec":{"name":"containers labels spaces","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":" 7 | bob "}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":7,"username":" bob"}],"count":1}},
  {"spec":{"name":"containers labels float","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"7.5|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":null,"username":"bob"}],"count":1}},
  {"spec":{"name":"containers labels empty","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":""}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":null,"username":null}],"count":1}},
  {"spec":{"name":"containers labels empty name","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"7|"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":7,"username":null}],"count":1}},
  {"spec":{"name":"containers labels bars in name","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"7|a|b"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":7,"username":"a|b"}],"count":1}},
  {"spec":{"name":"containers labels plus","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"+7|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":7,"username":"bob"}],"count":1}},
  {"spec":{"name":"containers labels negative","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"-7|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":-7,"username":"bob"}],"count":1}},
  {"spec":{"name":"containers labels huge","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"99999999999999999999|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":null,"username":"bob"}],"count":1}},
  {"spec":{"name":"containers labels zero","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"0|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":0,"username":"bob"}],"count":1}},
];

describe("console container reports: what they read", () => {
  let host: HoteTest;
  beforeAll(async () => {
    host = await hoteTest();
  });
  afterAll(async () => host.fermer());

  it.each(ROWS.map((r) => [r.spec.name, r] as const))("%s", async (_name, row) => {
    const got = await playConsole(host, row.spec);
    expect(got.status).toBe(row.status);
    if (row.body !== null) expect(got.body).toEqual(row.body);
  });
});
