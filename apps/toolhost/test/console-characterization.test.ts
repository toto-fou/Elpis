// SPDX-License-Identifier: MIT
/** apps/toolhost/test/console-characterization.test.ts — the console's container reports on the fake docker of the suite, output by output: the lines `docker ps` prints and the labels `docker inspect` gives (recorded from the code of 28/11 before the typed readers; a null body is a 500). */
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
  {"spec":{"name":"running normal","route":"running","ps":"elpis-sb-a\t1\ta\tnet\tspec\t1\tres\n"},"status":200,"body":{"containers":[["elpis-sb-a","1","a","net","spec","1","res"]]}},
  {"spec":{"name":"running four fields","route":"running","ps":"a\t1\tb\tc\n"},"status":200,"body":{"containers":[["a","1","b","c","","",""]]}},
  {"spec":{"name":"running three fields","route":"running","ps":"a\t1\tb\n"},"status":200,"body":{"containers":[]}},
  {"spec":{"name":"running more than seven","route":"running","ps":"a\t1\tb\tc\td\te\tf\tg\th\n"},"status":200,"body":{"containers":[["a","1","b","c","d","e","f"]]}},
  {"spec":{"name":"running blank lines","route":"running","ps":"\n\na\t1\tb\tc\n\n"},"status":200,"body":{"containers":[["a","1","b","c","","",""]]}},
  {"spec":{"name":"running crlf","route":"running","ps":"a\t1\tb\tc\r\nd\t2\te\tf\r\n"},"status":200,"body":{"containers":[["a","1","b","c","","",""],["d","2","e","f","","",""]]}},
  {"spec":{"name":"running lone cr","route":"running","ps":"a\t1\tb\tc\rd\t2\te\tf\n"},"status":200,"body":{"containers":[["a","1","b","c","","",""],["d","2","e","f","","",""]]}},
  {"spec":{"name":"running separators","route":"running","ps":"a\t1\tb\tc\u2028d\t2\te\tf\n"},"status":200,"body":{"containers":[["a","1","b","c\u2028d","2","e","f"]]}},
  {"spec":{"name":"running separators vt ff fs","route":"running","ps":"a\t1\tb\tc\u000bd\t2\te\tf\fg\t3\th\ti\u001cj\n"},"status":200,"body":{"containers":[["a","1","b","c\u000bd","2","e","f\fg"]]}},
  {"spec":{"name":"running nel","route":"running","ps":"a\t1\tb\tc\u0085d\t2\te\tf\n"},"status":200,"body":{"containers":[["a","1","b","c\u0085d","2","e","f"]]}},
  {"spec":{"name":"running empty","route":"running","ps":""},"status":200,"body":{"containers":[]}},
  {"spec":{"name":"containers normal","route":"containers","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":7,"username":"bob"}],"count":1}},
  {"spec":{"name":"containers two","route":"containers","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n{\"id\":\"a2\",\"name\":\"elpis-sb-al\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"7|bob","elpis-sb-al":"8|al"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":7,"username":"bob"},{"id":"a2","name":"elpis-sb-al","image":"i","state":"running","status":"Up","created":"c","user_id":8,"username":"al"}],"count":2}},
  {"spec":{"name":"containers blank and invalid lines","route":"containers","ps":"\n  \n{nope\n{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":7,"username":"bob"}],"count":1}},
  {"spec":{"name":"containers not an object","route":"containers","ps":"[1]\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[],"count":0}},
  {"spec":{"name":"containers null line","route":"containers","ps":"null\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[],"count":0}},
  {"spec":{"name":"containers number line","route":"containers","ps":"5\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[],"count":0}},
  {"spec":{"name":"containers text line","route":"containers","ps":"\"x\"\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[],"count":0}},
  {"spec":{"name":"containers name missing","route":"containers","ps":"{\"id\":\"a1\"}\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[],"count":0}},
  {"spec":{"name":"containers name number","route":"containers","ps":"{\"id\":\"a1\",\"name\":5,\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[],"count":0}},
  {"spec":{"name":"containers name null","route":"containers","ps":"{\"id\":\"a1\",\"name\":null,\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[],"count":0}},
  {"spec":{"name":"containers name list","route":"containers","ps":"{\"id\":\"a1\",\"name\":[\"a\"],\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[],"count":0}},
  {"spec":{"name":"containers extra keys kept","route":"containers","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":null,\"status\":\"Up\",\"created\":\"c\",\"extra\":{\"k\":[1,2.5]}}\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":null,"status":"Up","created":"c","extra":{"k":[1,2.5]},"user_id":7,"username":"bob"}],"count":1}},
  {"spec":{"name":"containers key user_id already there","route":"containers","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\",\"user_id\":\"x\",\"username\":\"y\"}\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":7,"username":"bob"}],"count":1}},
  {"spec":{"name":"containers crlf","route":"containers","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\r\n{\"id\":\"a1\",\"name\":\"elpis-sb-al\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\r\n","labels":{"elpis-sb-bob":"7|bob","elpis-sb-al":"8|al"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":7,"username":"bob"},{"id":"a1","name":"elpis-sb-al","image":"i","state":"running","status":"Up","created":"c","user_id":8,"username":"al"}],"count":2}},
  {"spec":{"name":"containers separator inside a value","route":"containers","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\u2028j\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i\u2028j","state":"running","status":"Up","created":"c","user_id":7,"username":"bob"}],"count":1}},
  {"spec":{"name":"containers duplicated names","route":"containers","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n{\"id\":\"a2\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"7|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":7,"username":"bob"},{"id":"a2","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":7,"username":"bob"}],"count":2}},
  {"spec":{"name":"containers labels no value","route":"containers","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"<no value>|<no value>"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":null,"username":"<no value>"}],"count":1}},
  {"spec":{"name":"containers labels no bar","route":"containers","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"7"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":7,"username":null}],"count":1}},
  {"spec":{"name":"containers labels text uid","route":"containers","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"x|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":null,"username":"bob"}],"count":1}},
  {"spec":{"name":"containers labels underscore","route":"containers","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"1_0|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":null,"username":"bob"}],"count":1}},
  {"spec":{"name":"containers labels arabic","route":"containers","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"٣|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":null,"username":"bob"}],"count":1}},
  {"spec":{"name":"containers labels spaces","route":"containers","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":" 7 | bob "}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":7,"username":" bob"}],"count":1}},
  {"spec":{"name":"containers labels float","route":"containers","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"7.5|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":null,"username":"bob"}],"count":1}},
  {"spec":{"name":"containers labels empty","route":"containers","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":""}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":null,"username":null}],"count":1}},
  {"spec":{"name":"containers labels empty name","route":"containers","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"7|"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":7,"username":null}],"count":1}},
  {"spec":{"name":"containers labels bars in name","route":"containers","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"7|a|b"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":7,"username":"a|b"}],"count":1}},
  {"spec":{"name":"containers labels plus","route":"containers","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"+7|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":7,"username":"bob"}],"count":1}},
  {"spec":{"name":"containers labels negative","route":"containers","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"-7|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":-7,"username":"bob"}],"count":1}},
  {"spec":{"name":"containers labels huge","route":"containers","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"99999999999999999999|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":null,"username":"bob"}],"count":1}},
  {"spec":{"name":"containers labels zero","route":"containers","ps":"{\"id\":\"a1\",\"name\":\"elpis-sb-bob\",\"image\":\"i\",\"state\":\"running\",\"status\":\"Up\",\"created\":\"c\"}\n","labels":{"elpis-sb-bob":"0|bob"}},"status":200,"body":{"containers":[{"id":"a1","name":"elpis-sb-bob","image":"i","state":"running","status":"Up","created":"c","user_id":0,"username":"bob"}],"count":1}},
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
