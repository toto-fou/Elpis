// SPDX-License-Identifier: MIT
/** apps/toolhost/test/toolhost-config-characterization.test.ts — how `toolhost.json` and the environment are read, key by key: each row gives the file, the environment and what differs from the defaults (recorded from the code of 28/11 before the schema; `<root>` stands for the repository root). */
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";

import { config } from "@elpis/config";
import { oublierManifeste } from "@elpis/mcp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { chargerConfig } from "../src/config";

interface Row {
  name: string;
  file?: unknown;
  raw?: string;
  env?: Record<string, string>;
  throws?: string;
  diff?: Record<string, unknown>;
}

// prettier-ignore
const ROWS: Row[] = [
  {"name":"defaults","file":{},"diff":{}},
  {"name":"bind.host = \"h\"","file":{"bind":{"host":"h"}},"diff":{"host":"h"}},
  {"name":"bind.host = \" h \"","file":{"bind":{"host":" h "}},"diff":{"host":"h"}},
  {"name":"bind.host = \"0.0.0.0\"","file":{"bind":{"host":"0.0.0.0"}},"diff":{"host":"0.0.0.0"}},
  {"name":"bind.host = \"\"","file":{"bind":{"host":""}},"diff":{}},
  {"name":"bind.host = \" \"","file":{"bind":{"host":" "}},"diff":{}},
  {"name":"bind.host = null","file":{"bind":{"host":null}},"diff":{"warnings":["schéma : bind.host : null is not of type \"string\""]}},
  {"name":"bind.host = 5","file":{"bind":{"host":5}},"diff":{"warnings":["schéma : bind.host : 5 is not of type \"string\"","toolhost.json: bind.host: unreadable form, the default is used"]}},
  {"name":"bind.host = 0","file":{"bind":{"host":0}},"diff":{"warnings":["schéma : bind.host : 0 is not of type \"string\"","toolhost.json: bind.host: unreadable form, the default is used"]}},
  {"name":"bind.host = true","file":{"bind":{"host":true}},"diff":{"warnings":["schéma : bind.host : true is not of type \"string\"","toolhost.json: bind.host: unreadable form, the default is used"]}},
  {"name":"bind.host = false","file":{"bind":{"host":false}},"diff":{"warnings":["schéma : bind.host : false is not of type \"string\"","toolhost.json: bind.host: unreadable form, the default is used"]}},
  {"name":"bind.host = []","file":{"bind":{"host":[]}},"diff":{"warnings":["schéma : bind.host : [] is not of type \"string\"","toolhost.json: bind.host: unreadable form, the default is used"]}},
  {"name":"bind.host = {}","file":{"bind":{"host":{}}},"diff":{"warnings":["schéma : bind.host : {} is not of type \"string\"","toolhost.json: bind.host: unreadable form, the default is used"]}},
  {"name":"bind.host = [\"a\"]","file":{"bind":{"host":["a"]}},"diff":{"warnings":["schéma : bind.host : [\"a\"] is not of type \"string\"","toolhost.json: bind.host: unreadable form, the default is used"]}},
  {"name":"bind.host = {\"a\":1}","file":{"bind":{"host":{"a":1}}},"diff":{"warnings":["schéma : bind.host : {\"a\":1} is not of type \"string\"","toolhost.json: bind.host: unreadable form, the default is used"]}},
  {"name":"env LOCAL_MCP_HOST = \"e\"","file":{},"env":{"LOCAL_MCP_HOST":"e"},"diff":{"host":"e"}},
  {"name":"env LOCAL_MCP_HOST = \" e \"","file":{},"env":{"LOCAL_MCP_HOST":" e "},"diff":{"host":"e"}},
  {"name":"env LOCAL_MCP_HOST = \" \"","file":{},"env":{"LOCAL_MCP_HOST":" "},"diff":{}},
  {"name":"env LOCAL_MCP_HOST = \"\"","file":{},"env":{"LOCAL_MCP_HOST":""},"diff":{}},
  {"name":"host env over file","file":{"bind":{"host":"f"}},"env":{"LOCAL_MCP_HOST":"e"},"diff":{"host":"e"}},
  {"name":"bind.port = 8080","file":{"bind":{"port":8080}},"diff":{"port":8080}},
  {"name":"bind.port = \"8080\"","file":{"bind":{"port":"8080"}},"diff":{"port":8080,"warnings":["schéma : bind.port : \"8080\" is not of type \"integer\""]}},
  {"name":"bind.port = \" 8080 \"","file":{"bind":{"port":" 8080 "}},"diff":{"port":8080,"warnings":["schéma : bind.port : \" 8080 \" is not of type \"integer\""]}},
  {"name":"bind.port = 0","file":{"bind":{"port":0}},"diff":{"warnings":["schéma : bind.port : 0 is less than the minimum of 1"]}},
  {"name":"bind.port = \"0\"","file":{"bind":{"port":"0"}},"diff":{"warnings":["schéma : bind.port : \"0\" is not of type \"integer\""]}},
  {"name":"bind.port = \"\"","file":{"bind":{"port":""}},"diff":{"warnings":["schéma : bind.port : \"\" is not of type \"integer\""]}},
  {"name":"bind.port = null","file":{"bind":{"port":null}},"diff":{"warnings":["schéma : bind.port : null is not of type \"integer\""]}},
  {"name":"bind.port = 80.5","file":{"bind":{"port":80.5}},"diff":{"port":80,"warnings":["schéma : bind.port : 80.5 is not of type \"integer\"","toolhost.json: bind.port: unreadable form, the default is used"]}},
  {"name":"bind.port = \"x\"","file":{"bind":{"port":"x"}},"diff":{"warnings":["schéma : bind.port : \"x\" is not of type \"integer\"","toolhost.json: bind.port: unreadable form, the default is used"]}},
  {"name":"bind.port = \"1_0\"","file":{"bind":{"port":"1_0"}},"diff":{"warnings":["schéma : bind.port : \"1_0\" is not of type \"integer\"","toolhost.json: bind.port: unreadable form, the default is used"]}},
  {"name":"bind.port = \"٣\"","file":{"bind":{"port":"٣"}},"diff":{"warnings":["schéma : bind.port : \"٣\" is not of type \"integer\"","toolhost.json: bind.port: unreadable form, the default is used"]}},
  {"name":"bind.port = true","file":{"bind":{"port":true}},"diff":{"warnings":["schéma : bind.port : true is not of type \"integer\"","toolhost.json: bind.port: unreadable form, the default is used"]}},
  {"name":"bind.port = false","file":{"bind":{"port":false}},"diff":{"warnings":["schéma : bind.port : false is not of type \"integer\"","toolhost.json: bind.port: unreadable form, the default is used"]}},
  {"name":"bind.port = -1","file":{"bind":{"port":-1}},"diff":{"port":-1,"warnings":["schéma : bind.port : -1 is less than the minimum of 1"]}},
  {"name":"bind.port = 100000000000000000000","file":{"bind":{"port":100000000000000000000}},"diff":{"warnings":["schéma : bind.port : 100000000000000000000 is greater than the maximum of 65535","toolhost.json: bind.port: unreadable form, the default is used"]}},
  {"name":"bind.port = \"99999999999999999999\"","file":{"bind":{"port":"99999999999999999999"}},"diff":{"warnings":["schéma : bind.port : \"99999999999999999999\" is not of type \"integer\"","toolhost.json: bind.port: unreadable form, the default is used"]}},
  {"name":"bind.port = []","file":{"bind":{"port":[]}},"diff":{"warnings":["schéma : bind.port : [] is not of type \"integer\"","toolhost.json: bind.port: unreadable form, the default is used"]}},
  {"name":"bind.port = {}","file":{"bind":{"port":{}}},"diff":{"warnings":["schéma : bind.port : {} is not of type \"integer\"","toolhost.json: bind.port: unreadable form, the default is used"]}},
  {"name":"bind.port = [\"a\"]","file":{"bind":{"port":["a"]}},"diff":{"warnings":["schéma : bind.port : [\"a\"] is not of type \"integer\"","toolhost.json: bind.port: unreadable form, the default is used"]}},
  {"name":"bind.port = 70000","file":{"bind":{"port":70000}},"diff":{"port":70000,"warnings":["schéma : bind.port : 70000 is greater than the maximum of 65535"]}},
  {"name":"bind.port = \"80.5\"","file":{"bind":{"port":"80.5"}},"diff":{"warnings":["schéma : bind.port : \"80.5\" is not of type \"integer\"","toolhost.json: bind.port: unreadable form, the default is used"]}},
  {"name":"bind.port = \"+80\"","file":{"bind":{"port":"+80"}},"diff":{"port":80,"warnings":["schéma : bind.port : \"+80\" is not of type \"integer\""]}},
  {"name":"bind.port = \"1e3\"","file":{"bind":{"port":"1e3"}},"diff":{"warnings":["schéma : bind.port : \"1e3\" is not of type \"integer\"","toolhost.json: bind.port: unreadable form, the default is used"]}},
  {"name":"env LOCAL_MCP_PORT = \"9000\"","file":{},"env":{"LOCAL_MCP_PORT":"9000"},"diff":{"port":9000}},
  {"name":"env LOCAL_MCP_PORT = \"0\"","file":{},"env":{"LOCAL_MCP_PORT":"0"},"diff":{"port":0}},
  {"name":"env LOCAL_MCP_PORT = \"x\"","file":{},"env":{"LOCAL_MCP_PORT":"x"},"diff":{}},
  {"name":"env LOCAL_MCP_PORT = \" \"","file":{},"env":{"LOCAL_MCP_PORT":" "},"diff":{}},
  {"name":"env LOCAL_MCP_PORT = \"\"","file":{},"env":{"LOCAL_MCP_PORT":""},"diff":{}},
  {"name":"env LOCAL_MCP_PORT = \" 9000 \"","file":{},"env":{"LOCAL_MCP_PORT":" 9000 "},"diff":{"port":9000}},
  {"name":"env LOCAL_MCP_PORT = \"1_0\"","file":{},"env":{"LOCAL_MCP_PORT":"1_0"},"diff":{}},
  {"name":"env LOCAL_MCP_PORT = \"80.5\"","file":{},"env":{"LOCAL_MCP_PORT":"80.5"},"diff":{}},
  {"name":"env LOCAL_MCP_PORT = \"-1\"","file":{},"env":{"LOCAL_MCP_PORT":"-1"},"diff":{"port":-1}},
  {"name":"port env over file","file":{"bind":{"port":8080}},"env":{"LOCAL_MCP_PORT":"9000"},"diff":{"port":9000}},
  {"name":"port env bad over file","file":{"bind":{"port":8080}},"env":{"LOCAL_MCP_PORT":"x"},"diff":{"port":8080}},
  {"name":"bind.transport = \"SSE\"","file":{"bind":{"transport":"SSE"}},"diff":{"transport":"sse","warnings":["schéma : bind.transport : \"SSE\" is not one of [\"streamable-http\",\"http\",\"sse\",\"stdio\"]"]}},
  {"name":"bind.transport = \"streamable_http\"","file":{"bind":{"transport":"streamable_http"}},"diff":{"warnings":["schéma : bind.transport : \"streamable_http\" is not one of [\"streamable-http\",\"http\",\"sse\",\"stdio\"]"]}},
  {"name":"bind.transport = \"http\"","file":{"bind":{"transport":"http"}},"diff":{}},
  {"name":"bind.transport = \"stdio\"","file":{"bind":{"transport":"stdio"}},"diff":{"transport":"stdio","transports":[]}},
  {"name":"bind.transport = \"streamable-http\"","file":{"bind":{"transport":"streamable-http"}},"diff":{}},
  {"name":"bind.transport = \" Http \"","file":{"bind":{"transport":" Http "}},"diff":{"warnings":["schéma : bind.transport : \" Http \" is not one of [\"streamable-http\",\"http\",\"sse\",\"stdio\"]"]}},
  {"name":"bind.transport = \"\"","file":{"bind":{"transport":""}},"diff":{"warnings":["schéma : bind.transport : \"\" is not one of [\"streamable-http\",\"http\",\"sse\",\"stdio\"]"]}},
  {"name":"bind.transport = \" \"","file":{"bind":{"transport":" "}},"diff":{"warnings":["schéma : bind.transport : \" \" is not one of [\"streamable-http\",\"http\",\"sse\",\"stdio\"]"]}},
  {"name":"bind.transport = null","file":{"bind":{"transport":null}},"diff":{"warnings":["schéma : bind.transport : null is not of type \"string\"","schéma : bind.transport : null is not one of [\"streamable-http\",\"http\",\"sse\",\"stdio\"]"]}},
  {"name":"bind.transport = 5","file":{"bind":{"transport":5}},"diff":{"warnings":["schéma : bind.transport : 5 is not of type \"string\"","schéma : bind.transport : 5 is not one of [\"streamable-http\",\"http\",\"sse\",\"stdio\"]","toolhost.json: bind.transport: unreadable form, the default is used"]}},
  {"name":"bind.transport = 0","file":{"bind":{"transport":0}},"diff":{"warnings":["schéma : bind.transport : 0 is not of type \"string\"","schéma : bind.transport : 0 is not one of [\"streamable-http\",\"http\",\"sse\",\"stdio\"]","toolhost.json: bind.transport: unreadable form, the default is used"]}},
  {"name":"bind.transport = true","file":{"bind":{"transport":true}},"diff":{"warnings":["schéma : bind.transport : true is not of type \"string\"","schéma : bind.transport : true is not one of [\"streamable-http\",\"http\",\"sse\",\"stdio\"]","toolhost.json: bind.transport: unreadable form, the default is used"]}},
  {"name":"bind.transport = false","file":{"bind":{"transport":false}},"diff":{"warnings":["schéma : bind.transport : false is not of type \"string\"","schéma : bind.transport : false is not one of [\"streamable-http\",\"http\",\"sse\",\"stdio\"]","toolhost.json: bind.transport: unreadable form, the default is used"]}},
  {"name":"bind.transport = []","file":{"bind":{"transport":[]}},"diff":{"warnings":["schéma : bind.transport : [] is not of type \"string\"","schéma : bind.transport : [] is not one of [\"streamable-http\",\"http\",\"sse\",\"stdio\"]","toolhost.json: bind.transport: unreadable form, the default is used"]}},
  {"name":"bind.transport = {}","file":{"bind":{"transport":{}}},"diff":{"warnings":["schéma : bind.transport : {} is not of type \"string\"","schéma : bind.transport : {} is not one of [\"streamable-http\",\"http\",\"sse\",\"stdio\"]","toolhost.json: bind.transport: unreadable form, the default is used"]}},
  {"name":"bind.transport = [\"a\"]","file":{"bind":{"transport":["a"]}},"diff":{"warnings":["schéma : bind.transport : [\"a\"] is not of type \"string\"","schéma : bind.transport : [\"a\"] is not one of [\"streamable-http\",\"http\",\"sse\",\"stdio\"]","toolhost.json: bind.transport: unreadable form, the default is used"]}},
  {"name":"bind.transport = {\"a\":1}","file":{"bind":{"transport":{"a":1}}},"diff":{"warnings":["schéma : bind.transport : {\"a\":1} is not of type \"string\"","schéma : bind.transport : {\"a\":1} is not one of [\"streamable-http\",\"http\",\"sse\",\"stdio\"]","toolhost.json: bind.transport: unreadable form, the default is used"]}},
  {"name":"env LOCAL_MCP_TRANSPORT = \"sse\"","file":{},"env":{"LOCAL_MCP_TRANSPORT":"sse"},"diff":{"transport":"sse"}},
  {"name":"env LOCAL_MCP_TRANSPORT = \" \"","file":{},"env":{"LOCAL_MCP_TRANSPORT":" "},"diff":{}},
  {"name":"env LOCAL_MCP_TRANSPORT = \"\"","file":{},"env":{"LOCAL_MCP_TRANSPORT":""},"diff":{}},
  {"name":"bind.transports = [\"http\",\"sse\"]","file":{"bind":{"transports":["http","sse"]}},"diff":{}},
  {"name":"bind.transports = [\"HTTP\",\" sse \"]","file":{"bind":{"transports":["HTTP"," sse "]}},"diff":{"warnings":["schéma : bind.transports.0 : \"HTTP\" is not one of [\"http\",\"streamable-http\",\"sse\"]","schéma : bind.transports.1 : \" sse \" is not one of [\"http\",\"streamable-http\",\"sse\"]"]}},
  {"name":"bind.transports = [\"streamable_http\"]","file":{"bind":{"transports":["streamable_http"]}},"diff":{"transports":["http"],"warnings":["schéma : bind.transports.0 : \"streamable_http\" is not one of [\"http\",\"streamable-http\",\"sse\"]"]}},
  {"name":"bind.transports = []","file":{"bind":{"transports":[]}},"diff":{"transports":["http"],"warnings":["aucun transport réseau reconnu — repli sur http"]}},
  {"name":"bind.transports = [\"bad\"]","file":{"bind":{"transports":["bad"]}},"diff":{"transports":["http"],"warnings":["schéma : bind.transports.0 : \"bad\" is not one of [\"http\",\"streamable-http\",\"sse\"]","aucun transport réseau reconnu — repli sur http"]}},
  {"name":"bind.transports = [5,\"http\"]","file":{"bind":{"transports":[5,"http"]}},"diff":{"transports":["http"],"warnings":["schéma : bind.transports.0 : 5 is not of type \"string\"","schéma : bind.transports.0 : 5 is not one of [\"http\",\"streamable-http\",\"sse\"]"]}},
  {"name":"bind.transports = [\"http\",\"http\"]","file":{"bind":{"transports":["http","http"]}},"diff":{"transports":["http"]}},
  {"name":"bind.transports = \"http\"","file":{"bind":{"transports":"http"}},"diff":{"warnings":["schéma : bind.transports : \"http\" is not of type \"array\"","toolhost.json: bind.transports: unreadable form, the default is used"]}},
  {"name":"bind.transports = \"http,sse\"","file":{"bind":{"transports":"http,sse"}},"diff":{"warnings":["schéma : bind.transports : \"http,sse\" is not of type \"array\"","toolhost.json: bind.transports: unreadable form, the default is used"]}},
  {"name":"bind.transports = \"\"","file":{"bind":{"transports":""}},"diff":{"warnings":["schéma : bind.transports : \"\" is not of type \"array\""]}},
  {"name":"bind.transports = \" \"","file":{"bind":{"transports":" "}},"diff":{"warnings":["schéma : bind.transports : \" \" is not of type \"array\""]}},
  {"name":"bind.transports = null","file":{"bind":{"transports":null}},"diff":{"warnings":["schéma : bind.transports : null is not of type \"array\""]}},
  {"name":"bind.transports = 5","file":{"bind":{"transports":5}},"diff":{"warnings":["schéma : bind.transports : 5 is not of type \"array\"","toolhost.json: bind.transports: unreadable form, the default is used"]}},
  {"name":"bind.transports = 0","file":{"bind":{"transports":0}},"diff":{"warnings":["schéma : bind.transports : 0 is not of type \"array\"","toolhost.json: bind.transports: unreadable form, the default is used"]}},
  {"name":"bind.transports = true","file":{"bind":{"transports":true}},"diff":{"warnings":["schéma : bind.transports : true is not of type \"array\"","toolhost.json: bind.transports: unreadable form, the default is used"]}},
  {"name":"bind.transports = false","file":{"bind":{"transports":false}},"diff":{"warnings":["schéma : bind.transports : false is not of type \"array\"","toolhost.json: bind.transports: unreadable form, the default is used"]}},
  {"name":"bind.transports = []","file":{"bind":{"transports":[]}},"diff":{"transports":["http"],"warnings":["aucun transport réseau reconnu — repli sur http"]}},
  {"name":"bind.transports = {}","file":{"bind":{"transports":{}}},"diff":{"warnings":["schéma : bind.transports : {} is not of type \"array\"","toolhost.json: bind.transports: unreadable form, the default is used"]}},
  {"name":"bind.transports = [\"a\"]","file":{"bind":{"transports":["a"]}},"diff":{"transports":["http"],"warnings":["schéma : bind.transports.0 : \"a\" is not one of [\"http\",\"streamable-http\",\"sse\"]","aucun transport réseau reconnu — repli sur http"]}},
  {"name":"bind.transports = {\"a\":1}","file":{"bind":{"transports":{"a":1}}},"diff":{"warnings":["schéma : bind.transports : {\"a\":1} is not of type \"array\"","toolhost.json: bind.transports: unreadable form, the default is used"]}},
  {"name":"env TOOLHOST_TRANSPORTS = \"http;sse\"","file":{},"env":{"TOOLHOST_TRANSPORTS":"http;sse"},"diff":{}},
  {"name":"env TOOLHOST_TRANSPORTS = \"sse\"","file":{},"env":{"TOOLHOST_TRANSPORTS":"sse"},"diff":{"transports":["sse"]}},
  {"name":"env TOOLHOST_TRANSPORTS = \"\"","file":{},"env":{"TOOLHOST_TRANSPORTS":""},"diff":{"transports":["http"],"warnings":["aucun transport réseau reconnu — repli sur http"]}},
  {"name":"env TOOLHOST_TRANSPORTS = \" \"","file":{},"env":{"TOOLHOST_TRANSPORTS":" "},"diff":{"transports":["http"],"warnings":["aucun transport réseau reconnu — repli sur http"]}},
  {"name":"env TOOLHOST_TRANSPORTS = \"bad\"","file":{},"env":{"TOOLHOST_TRANSPORTS":"bad"},"diff":{"transports":["http"],"warnings":["aucun transport réseau reconnu — repli sur http"]}},
  {"name":"env TOOLHOST_TRANSPORTS = \"http,,sse\"","file":{},"env":{"TOOLHOST_TRANSPORTS":"http,,sse"},"diff":{}},
  {"name":"stdio drops transports","file":{"bind":{"transport":"stdio","transports":["http"]}},"diff":{"transport":"stdio","transports":[]}},
  {"name":"families = [\"fs\",\"git\"]","file":{"families":["fs","git"]},"diff":{"families":["fs","git"],"familles_natives":["fs","git"]}},
  {"name":"families = [\"fs\",\"pirate\"]","file":{"families":["fs","pirate"]},"diff":{"families":["fs"],"familles_natives":["fs"],"warnings":["schéma : families.1 : \"pirate\" is not one of [\"fs\",\"shell\",\"git\",\"chart\",\"office\",\"memory\",\"skill\",\"skill_run\",\"todo\",\"browser\",\"desktop\"]","famille inconnue ignorée : \"pirate\""]}},
  {"name":"families = [\"GIT\",\" fs \"]","file":{"families":["GIT"," fs "]},"diff":{"families":["fs","git"],"familles_natives":["fs","git"],"warnings":["schéma : families.0 : \"GIT\" is not one of [\"fs\",\"shell\",\"git\",\"chart\",\"office\",\"memory\",\"skill\",\"skill_run\",\"todo\",\"browser\",\"desktop\"]","schéma : families.1 : \" fs \" is not one of [\"fs\",\"shell\",\"git\",\"chart\",\"office\",\"memory\",\"skill\",\"skill_run\",\"todo\",\"browser\",\"desktop\"]"]}},
  {"name":"families = [5,\"fs\"]","file":{"families":[5,"fs"]},"diff":{"families":["fs"],"familles_natives":["fs"],"warnings":["schéma : families.0 : 5 is not of type \"string\"","schéma : families.0 : 5 is not one of [\"fs\",\"shell\",\"git\",\"chart\",\"office\",\"memory\",\"skill\",\"skill_run\",\"todo\",\"browser\",\"desktop\"]","toolhost.json: families: 1 item(s) that are not text ignored"]}},
  {"name":"families = [5]","file":{"families":[5]},"diff":{"families":[],"familles_natives":[],"warnings":["schéma : families.0 : 5 is not of type \"string\"","schéma : families.0 : 5 is not one of [\"fs\",\"shell\",\"git\",\"chart\",\"office\",\"memory\",\"skill\",\"skill_run\",\"todo\",\"browser\",\"desktop\"]","toolhost.json: families: 1 item(s) that are not text ignored"]}},
  {"name":"families = []","file":{"families":[]},"diff":{"families":[],"familles_natives":[]}},
  {"name":"families = \"fs,git\"","file":{"families":"fs,git"},"diff":{"families":["fs","git"],"familles_natives":["fs","git"],"warnings":["schéma : families : \"fs,git\" is not of type \"array\""]}},
  {"name":"families = \"bogus\"","file":{"families":"bogus"},"diff":{"families":["fs","shell","git","chart","office","memory","skill","skill_run","todo","browser","desktop"],"warnings":["schéma : families : \"bogus\" is not of type \"array\"","famille d'outils inconnue ignorée : \"bogus\"","aucune famille connue dans \"bogus\" → toutes les familles"]}},
  {"name":"families = \"all\"","file":{"families":"all"},"diff":{"families":["fs","shell","git","chart","office","memory","skill","skill_run","todo","browser","desktop"],"warnings":["schéma : families : \"all\" is not of type \"array\""]}},
  {"name":"families = \"all,-fs\"","file":{"families":"all,-fs"},"diff":{"families":["shell","git","chart","office","memory","skill","skill_run","todo","browser","desktop"],"familles_natives":["shell","git","office","skill_run","browser","desktop"],"warnings":["schéma : families : \"all,-fs\" is not of type \"array\""]}},
  {"name":"families = \"\"","file":{"families":""},"diff":{"families":["fs","shell","git","chart","office","memory","skill","skill_run","todo","browser","desktop"],"warnings":["schéma : families : \"\" is not of type \"array\""]}},
  {"name":"families = \" \"","file":{"families":" "},"diff":{"families":["fs","shell","git","chart","office","memory","skill","skill_run","todo","browser","desktop"],"warnings":["schéma : families : \" \" is not of type \"array\""]}},
  {"name":"families = 5","file":{"families":5},"diff":{"families":[],"familles_natives":[],"warnings":["schéma : families : 5 is not of type \"array\"","toolhost.json: families: unreadable form, no family is served"]}},
  {"name":"families = 0","file":{"families":0},"diff":{"families":[],"familles_natives":[],"warnings":["schéma : families : 0 is not of type \"array\"","toolhost.json: families: unreadable form, no family is served"]}},
  {"name":"families = true","file":{"families":true},"diff":{"families":[],"familles_natives":[],"warnings":["schéma : families : true is not of type \"array\"","toolhost.json: families: unreadable form, no family is served"]}},
  {"name":"families = false","file":{"families":false},"diff":{"families":[],"familles_natives":[],"warnings":["schéma : families : false is not of type \"array\"","toolhost.json: families: unreadable form, no family is served"]}},
  {"name":"families = {}","file":{"families":{}},"diff":{"families":[],"familles_natives":[],"warnings":["schéma : families : {} is not of type \"array\"","toolhost.json: families: unreadable form, no family is served"]}},
  {"name":"families = {\"a\":1}","file":{"families":{"a":1}},"diff":{"families":[],"familles_natives":[],"warnings":["schéma : families : {\"a\":1} is not of type \"array\"","toolhost.json: families: unreadable form, no family is served"]}},
  {"name":"env LOCAL_MCP_TOOL_FAMILIES = \"git\"","file":{},"env":{"LOCAL_MCP_TOOL_FAMILIES":"git"},"diff":{"families":["git"],"familles_natives":["git"]}},
  {"name":"env LOCAL_MCP_TOOL_FAMILIES = \"\"","file":{},"env":{"LOCAL_MCP_TOOL_FAMILIES":""},"diff":{"families":["fs","shell","git","chart","office","memory","skill","skill_run","todo","browser","desktop"]}},
  {"name":"env LOCAL_MCP_TOOL_FAMILIES = \" \"","file":{},"env":{"LOCAL_MCP_TOOL_FAMILIES":" "},"diff":{"families":["fs","shell","git","chart","office","memory","skill","skill_run","todo","browser","desktop"]}},
  {"name":"env LOCAL_MCP_TOOL_FAMILIES = \"bogus\"","file":{},"env":{"LOCAL_MCP_TOOL_FAMILIES":"bogus"},"diff":{"families":["fs","shell","git","chart","office","memory","skill","skill_run","todo","browser","desktop"],"warnings":["famille d'outils inconnue ignorée : \"bogus\"","aucune famille connue dans \"bogus\" → toutes les familles"]}},
  {"name":"token_file = \"tok\"","file":{"token_file":"tok"},"diff":{"token_file":"<data>/tok"}},
  {"name":"token_file = \" tok \"","file":{"token_file":" tok "},"diff":{"token_file":"<data>/tok"}},
  {"name":"token_file = \"/abs/tok\"","file":{"token_file":"/abs/tok"},"diff":{"token_file":"/abs/tok"}},
  {"name":"token_file = \"~/tok\"","file":{"token_file":"~/tok"},"diff":{"token_file":"<HOME>/tok"}},
  {"name":"token_file = \"\"","file":{"token_file":""},"diff":{}},
  {"name":"token_file = \" \"","file":{"token_file":" "},"diff":{}},
  {"name":"token_file = null","file":{"token_file":null},"diff":{"warnings":["schéma : token_file : null is not of type \"string\""]}},
  {"name":"token_file = 5","file":{"token_file":5},"diff":{"warnings":["schéma : token_file : 5 is not of type \"string\"","toolhost.json: token_file: unreadable form, the default is used"]}},
  {"name":"token_file = 0","file":{"token_file":0},"diff":{"warnings":["schéma : token_file : 0 is not of type \"string\"","toolhost.json: token_file: unreadable form, the default is used"]}},
  {"name":"token_file = true","file":{"token_file":true},"diff":{"warnings":["schéma : token_file : true is not of type \"string\"","toolhost.json: token_file: unreadable form, the default is used"]}},
  {"name":"token_file = []","file":{"token_file":[]},"diff":{"warnings":["schéma : token_file : [] is not of type \"string\"","toolhost.json: token_file: unreadable form, the default is used"]}},
  {"name":"token_file = {}","file":{"token_file":{}},"diff":{"warnings":["schéma : token_file : {} is not of type \"string\"","toolhost.json: token_file: unreadable form, the default is used"]}},
  {"name":"token_file = [\"a\"]","file":{"token_file":["a"]},"diff":{"warnings":["schéma : token_file : [\"a\"] is not of type \"string\"","toolhost.json: token_file: unreadable form, the default is used"]}},
  {"name":"sandbox_dir = \"sb\"","file":{"sandbox_dir":"sb"},"diff":{"sandbox_dir":"<data>/sb"}},
  {"name":"sandbox_dir = \" /abs/sb \"","file":{"sandbox_dir":" /abs/sb "},"diff":{"sandbox_dir":"/abs/sb"}},
  {"name":"sandbox_dir = \"\"","file":{"sandbox_dir":""},"diff":{}},
  {"name":"sandbox_dir = null","file":{"sandbox_dir":null},"diff":{"warnings":["schéma : sandbox_dir : null is not of type \"string\""]}},
  {"name":"sandbox_dir = 5","file":{"sandbox_dir":5},"diff":{"warnings":["schéma : sandbox_dir : 5 is not of type \"string\"","toolhost.json: sandbox_dir: unreadable form, the default is used"]}},
  {"name":"sandbox_dir = true","file":{"sandbox_dir":true},"diff":{"warnings":["schéma : sandbox_dir : true is not of type \"string\"","toolhost.json: sandbox_dir: unreadable form, the default is used"]}},
  {"name":"sandbox_dir = []","file":{"sandbox_dir":[]},"diff":{"warnings":["schéma : sandbox_dir : [] is not of type \"string\"","toolhost.json: sandbox_dir: unreadable form, the default is used"]}},
  {"name":"sandbox_dir = {}","file":{"sandbox_dir":{}},"diff":{"warnings":["schéma : sandbox_dir : {} is not of type \"string\"","toolhost.json: sandbox_dir: unreadable form, the default is used"]}},
  {"name":"sandbox_dir = [\"a\"]","file":{"sandbox_dir":["a"]},"diff":{"warnings":["schéma : sandbox_dir : [\"a\"] is not of type \"string\"","toolhost.json: sandbox_dir: unreadable form, the default is used"]}},
  {"name":"db_path = \"d.db\"","file":{"db_path":"d.db"},"diff":{"db_path":"<data>/d.db"}},
  {"name":"db_path = \"/abs/d.db\"","file":{"db_path":"/abs/d.db"},"diff":{"db_path":"/abs/d.db"}},
  {"name":"db_path = \"\"","file":{"db_path":""},"diff":{}},
  {"name":"db_path = null","file":{"db_path":null},"diff":{"warnings":["schéma : db_path : null is not of type \"string\""]}},
  {"name":"db_path = 5","file":{"db_path":5},"diff":{"warnings":["schéma : db_path : 5 is not of type \"string\"","toolhost.json: db_path: unreadable form, the default is used"]}},
  {"name":"db_path = true","file":{"db_path":true},"diff":{"warnings":["schéma : db_path : true is not of type \"string\"","toolhost.json: db_path: unreadable form, the default is used"]}},
  {"name":"db_path = []","file":{"db_path":[]},"diff":{"warnings":["schéma : db_path : [] is not of type \"string\"","toolhost.json: db_path: unreadable form, the default is used"]}},
  {"name":"db_path = {}","file":{"db_path":{}},"diff":{"warnings":["schéma : db_path : {} is not of type \"string\"","toolhost.json: db_path: unreadable form, the default is used"]}},
  {"name":"app_url = \"http://c/\"","file":{"app_url":"http://c/"},"diff":{"app_url":"http://c"}},
  {"name":"app_url = \" http://c// \"","file":{"app_url":" http://c// "},"diff":{"app_url":"http://c"}},
  {"name":"app_url = \"\"","file":{"app_url":""},"diff":{}},
  {"name":"app_url = \" \"","file":{"app_url":" "},"diff":{}},
  {"name":"app_url = null","file":{"app_url":null},"diff":{"warnings":["schéma : app_url : null is not of type \"string\""]}},
  {"name":"app_url = 5","file":{"app_url":5},"diff":{"warnings":["schéma : app_url : 5 is not of type \"string\"","toolhost.json: app_url: unreadable form, the default is used"]}},
  {"name":"app_url = true","file":{"app_url":true},"diff":{"warnings":["schéma : app_url : true is not of type \"string\"","toolhost.json: app_url: unreadable form, the default is used"]}},
  {"name":"app_url = 0","file":{"app_url":0},"diff":{"warnings":["schéma : app_url : 0 is not of type \"string\"","toolhost.json: app_url: unreadable form, the default is used"]}},
  {"name":"app_url = []","file":{"app_url":[]},"diff":{"warnings":["schéma : app_url : [] is not of type \"string\"","toolhost.json: app_url: unreadable form, the default is used"]}},
  {"name":"app_url = {}","file":{"app_url":{}},"diff":{"warnings":["schéma : app_url : {} is not of type \"string\"","toolhost.json: app_url: unreadable form, the default is used"]}},
  {"name":"app_url = [\"a\"]","file":{"app_url":["a"]},"diff":{"warnings":["schéma : app_url : [\"a\"] is not of type \"string\"","toolhost.json: app_url: unreadable form, the default is used"]}},
  {"name":"env TOOLHOST_APP_URL = \"http://e/\"","file":{},"env":{"TOOLHOST_APP_URL":"http://e/"},"diff":{"app_url":"http://e"}},
  {"name":"env TOOLHOST_APP_URL = \" \"","file":{},"env":{"TOOLHOST_APP_URL":" "},"diff":{}},
  {"name":"env TOOLHOST_APP_URL = \"\"","file":{},"env":{"TOOLHOST_APP_URL":""},"diff":{}},
  {"name":"assets.pw_dir = \"/p\"","file":{"assets":{"pw_dir":"/p"}},"diff":{"pw_dir":"/p"}},
  {"name":"assets.pw_dir = \" /p \"","file":{"assets":{"pw_dir":" /p "}},"diff":{"pw_dir":"/p"}},
  {"name":"assets.pw_dir = \"\"","file":{"assets":{"pw_dir":""}},"diff":{}},
  {"name":"assets.pw_dir = null","file":{"assets":{"pw_dir":null}},"diff":{"warnings":["schéma : assets.pw_dir : null is not of type \"string\""]}},
  {"name":"assets.pw_dir = 5","file":{"assets":{"pw_dir":5}},"diff":{"warnings":["schéma : assets.pw_dir : 5 is not of type \"string\"","toolhost.json: assets.pw_dir: unreadable form, the default is used"]}},
  {"name":"assets.pw_dir = true","file":{"assets":{"pw_dir":true}},"diff":{"warnings":["schéma : assets.pw_dir : true is not of type \"string\"","toolhost.json: assets.pw_dir: unreadable form, the default is used"]}},
  {"name":"assets.pw_dir = 0","file":{"assets":{"pw_dir":0}},"diff":{"warnings":["schéma : assets.pw_dir : 0 is not of type \"string\"","toolhost.json: assets.pw_dir: unreadable form, the default is used"]}},
  {"name":"assets.pw_dir = []","file":{"assets":{"pw_dir":[]}},"diff":{"warnings":["schéma : assets.pw_dir : [] is not of type \"string\"","toolhost.json: assets.pw_dir: unreadable form, the default is used"]}},
  {"name":"assets.pw_dir = {}","file":{"assets":{"pw_dir":{}}},"diff":{"warnings":["schéma : assets.pw_dir : {} is not of type \"string\"","toolhost.json: assets.pw_dir: unreadable form, the default is used"]}},
  {"name":"assets.pw_dir = [\"a\"]","file":{"assets":{"pw_dir":["a"]}},"diff":{"warnings":["schéma : assets.pw_dir : [\"a\"] is not of type \"string\"","toolhost.json: assets.pw_dir: unreadable form, the default is used"]}},
  {"name":"assets.desktop_dir = \"/p\"","file":{"assets":{"desktop_dir":"/p"}},"diff":{"desktop_dir":"/p"}},
  {"name":"assets.desktop_dir = \" /p \"","file":{"assets":{"desktop_dir":" /p "}},"diff":{"desktop_dir":"/p"}},
  {"name":"assets.desktop_dir = \"\"","file":{"assets":{"desktop_dir":""}},"diff":{}},
  {"name":"assets.desktop_dir = null","file":{"assets":{"desktop_dir":null}},"diff":{"warnings":["schéma : assets.desktop_dir : null is not of type \"string\""]}},
  {"name":"assets.desktop_dir = 5","file":{"assets":{"desktop_dir":5}},"diff":{"warnings":["schéma : assets.desktop_dir : 5 is not of type \"string\"","toolhost.json: assets.desktop_dir: unreadable form, the default is used"]}},
  {"name":"assets.desktop_dir = true","file":{"assets":{"desktop_dir":true}},"diff":{"warnings":["schéma : assets.desktop_dir : true is not of type \"string\"","toolhost.json: assets.desktop_dir: unreadable form, the default is used"]}},
  {"name":"assets.desktop_dir = 0","file":{"assets":{"desktop_dir":0}},"diff":{"warnings":["schéma : assets.desktop_dir : 0 is not of type \"string\"","toolhost.json: assets.desktop_dir: unreadable form, the default is used"]}},
  {"name":"assets.desktop_dir = []","file":{"assets":{"desktop_dir":[]}},"diff":{"warnings":["schéma : assets.desktop_dir : [] is not of type \"string\"","toolhost.json: assets.desktop_dir: unreadable form, the default is used"]}},
  {"name":"assets.desktop_dir = {}","file":{"assets":{"desktop_dir":{}}},"diff":{"warnings":["schéma : assets.desktop_dir : {} is not of type \"string\"","toolhost.json: assets.desktop_dir: unreadable form, the default is used"]}},
  {"name":"assets.desktop_dir = [\"a\"]","file":{"assets":{"desktop_dir":["a"]}},"diff":{"warnings":["schéma : assets.desktop_dir : [\"a\"] is not of type \"string\"","toolhost.json: assets.desktop_dir: unreadable form, the default is used"]}},
  {"name":"env PW_SCREENS_DIR = \"/e\"","file":{},"env":{"PW_SCREENS_DIR":"/e"},"diff":{"pw_dir":"/e"}},
  {"name":"env PW_SCREENS_DIR = \" \"","file":{},"env":{"PW_SCREENS_DIR":" "},"diff":{}},
  {"name":"env PW_SCREENS_DIR = \"\"","file":{},"env":{"PW_SCREENS_DIR":""},"diff":{}},
  {"name":"assets not an object","file":{"assets":"x"},"diff":{"warnings":["schéma : assets : \"x\" is not of type \"object\"","toolhost.json: assets: unreadable form, the default is used"]}},
  {"name":"assets array","file":{"assets":["x"]},"diff":{"warnings":["schéma : assets : [\"x\"] is not of type \"object\"","toolhost.json: assets: unreadable form, the default is used"]}},
  {"name":"bind not an object","file":{"bind":"x"},"diff":{"warnings":["schéma : bind : \"x\" is not of type \"object\"","toolhost.json: bind: unreadable form, the default is used"]}},
  {"name":"bind array","file":{"bind":["x"]},"diff":{"warnings":["schéma : bind : [\"x\"] is not of type \"object\"","toolhost.json: bind: unreadable form, the default is used"]}},
  {"name":"bind null","file":{"bind":null},"diff":{"warnings":["schéma : bind : null is not of type \"object\""]}},
  {"name":"identity_max_skew_s = 60","file":{"identity_max_skew_s":60},"diff":{}},
  {"name":"identity_max_skew_s = 2","file":{"identity_max_skew_s":2},"diff":{"identity_max_skew_s":2}},
  {"name":"identity_max_skew_s = 2.5","file":{"identity_max_skew_s":2.5},"diff":{"identity_max_skew_s":2,"warnings":["toolhost.json: identity_max_skew_s: unreadable form, the default is used"]}},
  {"name":"identity_max_skew_s = 1","file":{"identity_max_skew_s":1},"diff":{"identity_max_skew_s":1}},
  {"name":"identity_max_skew_s = 0.5","file":{"identity_max_skew_s":0.5},"diff":{"warnings":["schéma : identity_max_skew_s : 0.5 is less than the minimum of 1","toolhost.json: identity_max_skew_s: unreadable form, the default is used"]}},
  {"name":"identity_max_skew_s = 0","file":{"identity_max_skew_s":0},"diff":{"warnings":["schéma : identity_max_skew_s : 0 is less than the minimum of 1"]}},
  {"name":"identity_max_skew_s = -1","file":{"identity_max_skew_s":-1},"diff":{"warnings":["schéma : identity_max_skew_s : -1 is less than the minimum of 1","identity_max_skew_s=-1 refusé (fini, au moins 1) : 60 s"]}},
  {"name":"identity_max_skew_s = \"2\"","file":{"identity_max_skew_s":"2"},"diff":{"identity_max_skew_s":2,"warnings":["schéma : identity_max_skew_s : \"2\" is not of type \"number\""]}},
  {"name":"identity_max_skew_s = \" 2 \"","file":{"identity_max_skew_s":" 2 "},"diff":{"identity_max_skew_s":2,"warnings":["schéma : identity_max_skew_s : \" 2 \" is not of type \"number\""]}},
  {"name":"identity_max_skew_s = \"2.5\"","file":{"identity_max_skew_s":"2.5"},"diff":{"identity_max_skew_s":1,"warnings":["schéma : identity_max_skew_s : \"2.5\" is not of type \"number\"","toolhost.json: identity_max_skew_s: unreadable form, the default is used"]}},
  {"name":"identity_max_skew_s = \"nan\"","file":{"identity_max_skew_s":"nan"},"diff":{"identity_max_skew_s":1,"warnings":["schéma : identity_max_skew_s : \"nan\" is not of type \"number\"","toolhost.json: identity_max_skew_s: unreadable form, the default is used"]}},
  {"name":"identity_max_skew_s = \"inf\"","file":{"identity_max_skew_s":"inf"},"diff":{"identity_max_skew_s":1,"warnings":["schéma : identity_max_skew_s : \"inf\" is not of type \"number\"","toolhost.json: identity_max_skew_s: unreadable form, the default is used"]}},
  {"name":"identity_max_skew_s = \"x\"","file":{"identity_max_skew_s":"x"},"diff":{"identity_max_skew_s":1,"warnings":["schéma : identity_max_skew_s : \"x\" is not of type \"number\"","toolhost.json: identity_max_skew_s: unreadable form, the default is used"]}},
  {"name":"identity_max_skew_s = \"1e2\"","file":{"identity_max_skew_s":"1e2"},"diff":{"identity_max_skew_s":1,"warnings":["schéma : identity_max_skew_s : \"1e2\" is not of type \"number\"","toolhost.json: identity_max_skew_s: unreadable form, the default is used"]}},
  {"name":"identity_max_skew_s = \"1_0\"","file":{"identity_max_skew_s":"1_0"},"diff":{"identity_max_skew_s":1,"warnings":["schéma : identity_max_skew_s : \"1_0\" is not of type \"number\"","toolhost.json: identity_max_skew_s: unreadable form, the default is used"]}},
  {"name":"identity_max_skew_s = \"٣\"","file":{"identity_max_skew_s":"٣"},"diff":{"identity_max_skew_s":1,"warnings":["schéma : identity_max_skew_s : \"٣\" is not of type \"number\"","toolhost.json: identity_max_skew_s: unreadable form, the default is used"]}},
  {"name":"identity_max_skew_s = null","file":{"identity_max_skew_s":null},"diff":{"warnings":["schéma : identity_max_skew_s : null is not of type \"number\""]}},
  {"name":"identity_max_skew_s = null","file":{"identity_max_skew_s":null},"diff":{"warnings":["schéma : identity_max_skew_s : null is not of type \"number\""]}},
  {"name":"identity_max_skew_s = true","file":{"identity_max_skew_s":true},"diff":{"identity_max_skew_s":1,"warnings":["schéma : identity_max_skew_s : true is not of type \"number\"","toolhost.json: identity_max_skew_s: unreadable form, the default is used"]}},
  {"name":"identity_max_skew_s = false","file":{"identity_max_skew_s":false},"diff":{"identity_max_skew_s":1,"warnings":["schéma : identity_max_skew_s : false is not of type \"number\"","toolhost.json: identity_max_skew_s: unreadable form, the default is used"]}},
  {"name":"identity_max_skew_s = \"\"","file":{"identity_max_skew_s":""},"diff":{"warnings":["schéma : identity_max_skew_s : \"\" is not of type \"number\""]}},
  {"name":"identity_max_skew_s = \" \"","file":{"identity_max_skew_s":" "},"diff":{"warnings":["schéma : identity_max_skew_s : \" \" is not of type \"number\""]}},
  {"name":"identity_max_skew_s = []","file":{"identity_max_skew_s":[]},"diff":{"identity_max_skew_s":1,"warnings":["schéma : identity_max_skew_s : [] is not of type \"number\"","toolhost.json: identity_max_skew_s: unreadable form, the default is used"]}},
  {"name":"identity_max_skew_s = {}","file":{"identity_max_skew_s":{}},"diff":{"identity_max_skew_s":1,"warnings":["schéma : identity_max_skew_s : {} is not of type \"number\"","toolhost.json: identity_max_skew_s: unreadable form, the default is used"]}},
  {"name":"identity_max_skew_s = [\"a\"]","file":{"identity_max_skew_s":["a"]},"diff":{"identity_max_skew_s":1,"warnings":["schéma : identity_max_skew_s : [\"a\"] is not of type \"number\"","toolhost.json: identity_max_skew_s: unreadable form, the default is used"]}},
  {"name":"identity_max_skew_s = 100000000000000000000","file":{"identity_max_skew_s":100000000000000000000},"diff":{"identity_max_skew_s":1,"warnings":["toolhost.json: identity_max_skew_s: unreadable form, the default is used"]}},
  {"name":"familles_natives = [\"fs\"]","file":{"familles_natives":["fs"]},"diff":{"warnings":["familles_natives ignoré : toute famille portée en TypeScript de families est servie par l'hôte (retirez une famille de families pour ne pas la servir)"]}},
  {"name":"familles_natives = []","file":{"familles_natives":[]},"diff":{"warnings":["familles_natives ignoré : toute famille portée en TypeScript de families est servie par l'hôte (retirez une famille de families pour ne pas la servir)"]}},
  {"name":"familles_natives = null","file":{"familles_natives":null},"diff":{"warnings":["schéma : familles_natives : null is not of type \"array\""]}},
  {"name":"familles_natives = \"x\"","file":{"familles_natives":"x"},"diff":{"warnings":["schéma : familles_natives : \"x\" is not of type \"array\"","familles_natives ignoré : toute famille portée en TypeScript de families est servie par l'hôte (retirez une famille de families pour ne pas la servir)"]}},
  {"name":"familles_natives = 0","file":{"familles_natives":0},"diff":{"warnings":["schéma : familles_natives : 0 is not of type \"array\"","familles_natives ignoré : toute famille portée en TypeScript de families est servie par l'hôte (retirez une famille de families pour ne pas la servir)"]}},
  {"name":"familles_natives = \"\"","file":{"familles_natives":""},"diff":{"warnings":["schéma : familles_natives : \"\" is not of type \"array\"","familles_natives ignoré : toute famille portée en TypeScript de families est servie par l'hôte (retirez une famille de families pour ne pas la servir)"]}},
  {"name":"mcp_upstream = \"http://x\"","file":{"mcp_upstream":"http://x"},"diff":{"warnings":["mcp_upstream ignoré : elpis-tools n'existe plus, les familles sont servies par l'hôte"]}},
  {"name":"mcp_upstream = \"\"","file":{"mcp_upstream":""},"diff":{}},
  {"name":"mcp_upstream = \" \"","file":{"mcp_upstream":" "},"diff":{}},
  {"name":"mcp_upstream = null","file":{"mcp_upstream":null},"diff":{"warnings":["schéma : mcp_upstream : null is not of type \"string\""]}},
  {"name":"mcp_upstream = 0","file":{"mcp_upstream":0},"diff":{"warnings":["schéma : mcp_upstream : 0 is not of type \"string\"","toolhost.json: mcp_upstream: unreadable form, the default is used"]}},
  {"name":"mcp_upstream = 5","file":{"mcp_upstream":5},"diff":{"warnings":["schéma : mcp_upstream : 5 is not of type \"string\"","toolhost.json: mcp_upstream: unreadable form, the default is used"]}},
  {"name":"mcp_upstream = true","file":{"mcp_upstream":true},"diff":{"warnings":["schéma : mcp_upstream : true is not of type \"string\"","toolhost.json: mcp_upstream: unreadable form, the default is used"]}},
  {"name":"mcp_upstream = []","file":{"mcp_upstream":[]},"diff":{"warnings":["schéma : mcp_upstream : [] is not of type \"string\"","toolhost.json: mcp_upstream: unreadable form, the default is used"]}},
  {"name":"mcp_upstream = {}","file":{"mcp_upstream":{}},"diff":{"warnings":["schéma : mcp_upstream : {} is not of type \"string\"","toolhost.json: mcp_upstream: unreadable form, the default is used"]}},
  {"name":"mcp_upstream = [\"a\"]","file":{"mcp_upstream":["a"]},"diff":{"warnings":["schéma : mcp_upstream : [\"a\"] is not of type \"string\"","toolhost.json: mcp_upstream: unreadable form, the default is used"]}},
  {"name":"mcp_upstream = {\"a\":1}","file":{"mcp_upstream":{"a":1}},"diff":{"warnings":["schéma : mcp_upstream : {\"a\":1} is not of type \"string\"","toolhost.json: mcp_upstream: unreadable form, the default is used"]}},
  {"name":"env TOOLHOST_MCP_UPSTREAM = \"http://x\"","file":{},"env":{"TOOLHOST_MCP_UPSTREAM":"http://x"},"diff":{"warnings":["mcp_upstream ignoré : elpis-tools n'existe plus, les familles sont servies par l'hôte"]}},
  {"name":"env TOOLHOST_MCP_UPSTREAM = \"\"","file":{},"env":{"TOOLHOST_MCP_UPSTREAM":""},"diff":{}},
  {"name":"env TOOLHOST_MCP_UPSTREAM = \" \"","file":{},"env":{"TOOLHOST_MCP_UPSTREAM":" "},"diff":{}},
  {"name":"unreadable JSON","raw":"{ nope","diff":{"source":"defaults","db_path":"","warnings":["toolhost.json illisible : Expected property name or '}' in JSON at position 2 (line 1 column 3)"]}},
  {"name":"array JSON","raw":"[1]","diff":{"source":"defaults","db_path":"","warnings":["toolhost.json : objet JSON attendu"]}},
  {"name":"BOM","raw":"\ufeff{}","diff":{"source":"defaults","db_path":"","warnings":["toolhost.json illisible : Unexpected token '\ufeff', \"\ufeff{}\" is not valid JSON"]}},
  {"name":"null JSON","raw":"null","diff":{"source":"defaults","db_path":"","warnings":["toolhost.json : objet JSON attendu"]}},
  {"name":"empty file","raw":"","diff":{"source":"defaults","db_path":"","warnings":["toolhost.json illisible : Unexpected end of JSON input"]}},
  {"name":"token env","file":{},"env":{"LOCAL_MCP_TOKEN":" tok "},"diff":{}},
  {"name":"unknown top keys","file":{"x":1,"bind":{"y":2}},"diff":{"warnings":["schéma : bind : Additional properties are not allowed (\"y\" was unexpected)"]}},
];

const folder = mkdtempSync(path.join(tmpdir(), "elpis-toolhost-config-"));

/** The loaded configuration as plain data (token and raw object left out, numbers that are not finite as text). */
function view(row: Row): Record<string, unknown> {
  const file = path.join(folder, "toolhost.json");
  writeFileSync(file, row.raw ?? JSON.stringify(row.file));
  const { path: _path, token: _token, ...rest } = chargerConfig(file, row.env ?? {});
  const text = JSON.stringify(rest, (_k, v: unknown) =>
    typeof v === "number" && !Number.isFinite(v) ? String(v) : v,
  );
  return JSON.parse(
    text.replaceAll(config.DATA_DIR, "<data>").replaceAll(config.PROJECT_ROOT, "<root>"),
  ) as Record<string, unknown>;
}

describe("toolhost.json: the forms each key reads", () => {
  let defaults: Record<string, unknown>;
  beforeAll(() => {
    copyFileSync(path.join(config.PROJECT_ROOT, "mcp.example.json"), path.join(folder, "mcp.json"));
    vi.stubEnv("APP_MCP_MANIFEST", path.join(folder, "mcp.json"));
    oublierManifeste();
    defaults = view({ name: "defaults", file: {} });
  });
  afterAll(() => {
    vi.unstubAllEnvs();
    oublierManifeste();
    rmSync(folder, { recursive: true, force: true });
  });

  it.each(ROWS)("$name", (row) => {
    if (row.throws !== undefined) {
      expect(() => view(row)).toThrow(row.throws);
      return;
    }
    const got = view(row);
    const diff = Object.fromEntries(
      Object.entries(got).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(defaults[k])),
    );
    // `<HOME>` in a recorded row stands for the home folder of whoever runs the test.
    expect(diff).toEqual(JSON.parse(JSON.stringify(row.diff).replaceAll("<HOME>", homedir())));
  });
});
