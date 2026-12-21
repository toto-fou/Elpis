// SPDX-License-Identifier: MIT
/** apps/toolhost/test/git-outputs-characterization.test.ts — what the Git routes make of what the sandbox agent relays (git outputs, stat entries, listings), pinned on a fake agent: one row per input, with its recorded reply. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { RelayRefused } from "@elpis/sandbox/shared";

import { porcelainRefs } from "../src/git/routes";
import { fakeHost } from "./git-fake-host";
import type { Call, CannedReply, FakeHost, Script } from "./git-fake-host";

const TRACKING =
  "%(HEAD)%00%(refname:lstrip=2)%00%(upstream)%00%(upstream:track,nobracket)%00%(upstream:remotename)%00%(push:remotename)";

interface Row {
  name: string;
  method: "GET" | "POST";
  route: string;
  data?: Record<string, unknown>;
  script: Script;
  status: number;
  body?: unknown;
  calls?: unknown[];
}

// prettier-ignore
const ROWS: Row[] = [
  {"name": "status lines", "method": "GET", "route": "status", "data": {"repo": "p"}, "script": {"git": {"status --porcelain=v2 --branch -z -uall": {"out": "# branch.oid aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\u0000# branch.head (detached)\u00001 M. N... 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa a\u00001 .M N... 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa b\u00001 MM N... 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa c\u00001 A. N... 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa d\u0000? e\u00002 R. N... 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa R100 n\u0000v\u0000u UU N... 100644 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa u\u0000u AA N... 100644 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa a2\u0000u DD N... 100644 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa d2\u00001 .D N... 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa x\u00001 C. N... 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa cp\u0000! ig\u0000? é f\u0000u AU N... 100644 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa au\u0000u UA N... 100644 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ua\u0000u DU N... 100644 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa du\u0000u UD N... 100644 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ud\u00002 R. N... 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa R100 b -> c\u0000a\u0000"}}}, "status": 200, "body": {"is_repo": true, "repo": "p", "branch": "(detached HEAD)", "ahead": 0, "behind": 0, "remote_url": "", "staged": [{"path": "a", "status": "M", "add": 0, "del": 0}, {"path": "c", "status": "M", "add": 0, "del": 0}, {"path": "d", "status": "A", "add": 0, "del": 0}, {"path": "n", "status": "R", "add": 0, "del": 0}, {"path": "cp", "status": "C", "add": 0, "del": 0}, {"path": "b -> c", "status": "R", "add": 0, "del": 0}], "modified": [{"path": "b", "status": "M", "add": 0, "del": 0}, {"path": "c", "status": "M", "add": 0, "del": 0}, {"path": "x", "status": "D", "add": 0, "del": 0}], "untracked": [{"path": "e"}, {"path": "é f"}], "conflicted": [{"path": "u", "status": "UU"}, {"path": "a2", "status": "AA"}, {"path": "d2", "status": "DD"}, {"path": "au", "status": "AU"}, {"path": "ua", "status": "UA"}, {"path": "du", "status": "DU"}, {"path": "ud", "status": "UD"}], "operation": null, "truncated": false}},
  {"name": "status numstat forms", "method": "GET", "route": "status", "data": {"repo": "p"}, "script": {"git": {"status --porcelain=v2 --branch -z -uall": {"out": "# branch.oid aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\u0000# branch.head (detached)\u00001 M. N... 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa a\u00001 M. N... 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa b\u00001 M. N... 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa c\u00001 M. N... 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa d\u00001 M. N... 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa e\u00001 M. N... 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa f\u00001 M. N... 100644 100644 100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa g\u0000"}, "diff --cached --numstat -z": {"out": "1\t2\ta\u0000-\t-\tb\u0000+5\t0\tc\u00003\t4\u00001\t2\td\textra\u0000 7\t8\te\u00009\t9\t\u0000"}, "diff --numstat -z": {"out": "1\t1\ta\u0000"}}}, "status": 200, "body": {"is_repo": true, "repo": "p", "branch": "(detached HEAD)", "ahead": 0, "behind": 0, "remote_url": "", "staged": [{"path": "a", "status": "M", "add": 1, "del": 2}, {"path": "b", "status": "M", "add": 0, "del": 0}, {"path": "c", "status": "M", "add": 5, "del": 0}, {"path": "d", "status": "M", "add": 0, "del": 0}, {"path": "e", "status": "M", "add": 7, "del": 8}, {"path": "f", "status": "M", "add": 0, "del": 0}, {"path": "g", "status": "M", "add": 0, "del": 0}], "modified": [], "untracked": [], "conflicted": [], "operation": null, "truncated": false}},
  {"name": "status branch and remote", "method": "GET", "route": "status", "data": {"repo": "p"}, "script": {"git": {"status --porcelain=v2 --branch -z -uall": {"out": "# branch.oid aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\u0000# branch.head feat/x\u0000"}, "remote -v": {"out": "origin\thttps://h/r.git (fetch)\norigin\thttps://h/r.git (push)\n"}}}, "status": 200, "body": {"is_repo": true, "repo": "p", "branch": "feat/x", "ahead": 0, "behind": 0, "remote_url": "https://h/r.git", "staged": [], "modified": [], "untracked": [], "conflicted": [], "operation": null, "truncated": false}},
  {"name": "status remote failed", "method": "GET", "route": "status", "data": {"repo": "p"}, "script": {"git": {"remote -v": {"rc": 2, "out": ""}}}, "status": 200, "body": {"is_repo": true, "repo": "p", "branch": "(detached HEAD)", "ahead": 0, "behind": 0, "remote_url": "", "staged": [], "modified": [], "untracked": [], "conflicted": [], "operation": null, "truncated": false}},
  {"name": "branches forms", "method": "GET", "route": "branches", "data": {"repo": "p"}, "script": {"git": {"for-each-ref --format=%(HEAD)%00%(symref)%00%(refname) refs/heads refs/remotes": {"out": " \u0000\u0000refs/heads/dev\n*\u0000\u0000refs/heads/main\n \u0000refs/remotes/origin/main\u0000refs/remotes/origin/HEAD\n \u0000\u0000refs/remotes/origin/HEADS\n \u0000\u0000refs/remotes/origin/main\n"}}}, "status": 200, "body": {"current": "main", "local": ["dev", "main"], "remote": ["origin/HEADS", "origin/main"]}},
  {"name": "branches no current", "method": "GET", "route": "branches", "data": {"repo": "p"}, "script": {"git": {"for-each-ref --format=%(HEAD)%00%(symref)%00%(refname) refs/heads refs/remotes": {"out": " \u0000\u0000refs/heads/a\n \u0000\u0000refs/heads/b\n"}, "branch --show-current": {"out": "a\n"}}}, "status": 200, "body": {"current": "a", "local": ["a", "b"], "remote": []}},
  {"name": "branches separators", "method": "GET", "route": "branches", "data": {"repo": "p"}, "script": {"git": {"for-each-ref --format=%(HEAD)%00%(symref)%00%(refname) refs/heads refs/remotes": {"out": "*\u0000\u0000refs/heads/a\u2028b\n \u0000\u0000refs/heads/c\u0085d\n \u0000\u0000refs/remotes/o/a\u2028o/b\n"}}}, "status": 200, "body": {"current": "a\u2028b", "local": ["a\u2028b", "c\u0085d"], "remote": ["o/a\u2028o/b"]}},
  {"name": "log \"abc|ab|An|subject\\n\"", "method": "GET", "route": "log", "data": {"repo": "p"}, "script": {"git": {"log -30 --format=%H%x00%h%x00%an%x00%s": {"out": "abc\u0000ab\u0000An\u0000subject\n"}}}, "status": 200, "body": {"commits": [{"hash": "abc", "short": "ab", "author": "An", "message": "subject"}]}},
  {"name": "log \"abc|ab|An|s|with|pipes\\n\"", "method": "GET", "route": "log", "data": {"repo": "p"}, "script": {"git": {"log -30 --format=%H%x00%h%x00%an%x00%s": {"out": "abc\u0000ab\u0000An\u0000s|with|pipes\n"}}}, "status": 200, "body": {"commits": [{"hash": "abc", "short": "ab", "author": "An", "message": "s|with|pipes"}]}},
  {"name": "log \"abc|ab|An\\n\"", "method": "GET", "route": "log", "data": {"repo": "p"}, "script": {"git": {"log -30 --format=%H%x00%h%x00%an%x00%s": {"out": "abc\u0000ab\u0000An\n"}}}, "status": 200, "body": {"commits": []}},
  {"name": "log \"\\n\\nabc|ab|An|s\\n\\nzz\\n\"", "method": "GET", "route": "log", "data": {"repo": "p"}, "script": {"git": {"log -30 --format=%H%x00%h%x00%an%x00%s": {"out": "\n\nabc\u0000ab\u0000An\u0000s\n\nzz\n"}}}, "status": 200, "body": {"commits": [{"hash": "abc", "short": "ab", "author": "An", "message": "s"}]}},
  {"name": "log \"abc|ab|An|s\u2028t\\n\"", "method": "GET", "route": "log", "data": {"repo": "p"}, "script": {"git": {"log -30 --format=%H%x00%h%x00%an%x00%s": {"out": "abc\u0000ab\u0000An\u0000s\u2028t\n"}}}, "status": 200, "body": {"commits": [{"hash": "abc", "short": "ab", "author": "An", "message": "s\u2028t"}]}},
  {"name": "log \"abc|ab|An|s\\r\\nabc|ab|An|t\\n\"", "method": "GET", "route": "log", "data": {"repo": "p"}, "script": {"git": {"log -30 --format=%H%x00%h%x00%an%x00%s": {"out": "abc\u0000ab\u0000An\u0000s\r\nabc\u0000ab\u0000An\u0000t\n"}}}, "status": 200, "body": {"commits": [{"hash": "abc", "short": "ab", "author": "An", "message": "s"}, {"hash": "abc", "short": "ab", "author": "An", "message": "t"}]}},
  {"name": "log \"abc|ab|An|\\n\"", "method": "GET", "route": "log", "data": {"repo": "p"}, "script": {"git": {"log -30 --format=%H%x00%h%x00%an%x00%s": {"out": "abc\u0000ab\u0000An\u0000\n"}}}, "status": 200, "body": {"commits": [{"hash": "abc", "short": "ab", "author": "An", "message": ""}]}},
  {"name": "merge-preview 0", "method": "GET", "route": "merge-preview", "data": {"repo": "p", "branch": "dev"}, "script": {"git": {"log HEAD..dev --format=%H%x00%h%x00%an%x00%s": {"out": "\nhabc\u0000abc\u0000bob\u0000msg\nseul\nhd\u0000d\u0000b|c\u0000a\n"}, "diff --numstat -z HEAD...dev": {"out": "1\t2\ta\u0000-\t-\timg.png\u0000x\u0000"}}}, "status": 200, "body": {"branch": "dev", "commits": [{"hash": "habc", "short": "abc", "author": "bob", "message": "msg"}, {"hash": "hd", "short": "d", "author": "b|c", "message": "a"}], "files": [{"path": "a", "add": 1, "del": 2}, {"path": "img.png", "add": 0, "del": 0}], "total_add": 1, "total_del": 2}},
  {"name": "merge-preview 6", "method": "GET", "route": "merge-preview", "data": {"repo": "p", "branch": "dev"}, "script": {"git": {"log HEAD..dev --format=%H%x00%h%x00%an%x00%s": {"out": "habc\u0000abc\u0000b\u0000m\n"}, "diff --numstat -z HEAD...dev": {"out": "1\t2\ta\u2028b\u0000"}}}, "status": 200, "body": {"branch": "dev", "commits": [{"hash": "habc", "short": "abc", "author": "b", "message": "m"}], "files": [{"path": "a\u2028b", "add": 1, "del": 2}], "total_add": 1, "total_del": 2}},
  {"name": "commit-diff 0", "method": "GET", "route": "commit-diff", "data": {"repo": "p", "hash": "abcd"}, "script": {"git": {"diff-tree --root --no-commit-id -r --name-status -z --diff-merges=first-parent --end-of-options abcd": {"out": "A\u0000a.txt\u0000M\u0000b c.txt\u0000"}}}, "status": 200, "body": {"files": [{"status": "A", "path": "a.txt"}, {"status": "M", "path": "b c.txt"}]}},
  {"name": "commit-diff 1", "method": "GET", "route": "commit-diff", "data": {"repo": "p", "hash": "abcd"}, "script": {"git": {"diff-tree --root --no-commit-id -r --name-status -z --diff-merges=first-parent --end-of-options abcd": {"out": "A\u0000a\u2028b\u0000"}}}, "status": 200, "body": {"files": [{"status": "A", "path": "a\u2028b"}]}},
  {"name": "merge-resolve: each side a file has, its removal otherwise", "method": "POST", "route": "merge-resolve", "data": {"repo": "p", "strategy": "current"}, "script": {"git": {"ls-files -u -z": {"out": "100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa 1\ta.txt\u0000100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa 2\ta.txt\u0000100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa 3\ta.txt\u0000100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa 1\told name\u0000100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa 2\tkept é\u0000100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa 1\tgone\u0000100644 aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa 3\tgone\u0000"}}}, "status": 200, "body": {"ok": true, "resolved": 4, "all_resolved": true, "conflicted_files": []}, "calls": [["stat", ["p", "p/.git"]], ["git", "p", ["ls-files", "-u", "-z"]], ["stat", ["p/.git/rebase-merge", "p/.git/rebase-apply/rebasing", "p/.git/MERGE_HEAD", "p/.git/CHERRY_PICK_HEAD", "p/.git/REVERT_HEAD"]], ["git", "p", ["commit-tree", "HEAD^{tree}", "-p", "stash@{0}^1", "-m", "side"]], ["git", "p", ["commit-tree", "stash@{0}^{tree}", "-p", "stash@{0}^1", "-m", "side"]], ["stat", ["p/a.txt", "p/kept é"]], ["git", "p", ["--literal-pathspecs", "ls-files", "--others", "-z", "--", "a.txt", "kept é"]], ["git", "p", ["rm", "-q", "--", ":(literal)old name", ":(literal)gone"]], ["git", "p", ["checkout-index", "-f", "--stage=2", "--", "a.txt", "kept é"]], ["git", "p", ["update-index", "--cacheinfo", "100644,aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa,a.txt", "--cacheinfo", "100644,aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa,kept é"]]]},
  {"name": "fetch remote names", "method": "POST", "route": "fetch", "data": {"repo": "p"}, "script": {"git": {"remote": {"out": "origin\n-x\nbad name\nup\u2028s\n  spaced  \n"}}}, "status": 200, "body": {"ok": true, "skipped": [{"remote": "origin", "reason": "urls"}, {"remote": "-x", "reason": "urls"}, {"remote": "bad", "reason": "urls"}, {"remote": "name", "reason": "urls"}, {"remote": "up", "reason": "urls"}, {"remote": "s", "reason": "urls"}, {"remote": "spaced", "reason": "urls"}]}, "calls": [["stat", ["p", "p/.git"]], ["git", "p", ["remote"]], ["git", "p", ["for-each-ref", "--points-at=HEAD", "--format=%(HEAD)%00%(refname:lstrip=2)%00%(upstream)%00%(upstream:track,nobracket)%00%(upstream:remotename)%00%(push:remotename)", "refs/heads"]], ["git", "p", ["remote", "get-url", "--all", "origin"]], ["git", "p", ["remote", "get-url", "--all", "bad"]], ["git", "p", ["remote", "get-url", "--all", "name"]], ["git", "p", ["remote", "get-url", "--all", "up"]], ["git", "p", ["remote", "get-url", "--all", "s"]], ["git", "p", ["remote", "get-url", "--all", "spaced"]]]},
  {"name": "pull remote of the branch", "method": "POST", "route": "pull", "data": {"repo": "p"}, "script": {"git": {"for-each-ref --points-at=HEAD --format=%(HEAD)%00%(refname:lstrip=2)%00%(upstream)%00%(upstream:track,nobracket)%00%(upstream:remotename)%00%(push:remotename) refs/heads": {"out": "*\u0000main\u0000refs/heads/dev\u0000\u0000.\u0000.\n"}}}, "status": 200, "body": {"ok": true, "message": ""}, "calls": [["stat", ["p", "p/.git"]], ["git", "p", ["ls-files", "-u", "-z"]], ["stat", ["p/.git/rebase-merge", "p/.git/rebase-apply/rebasing", "p/.git/MERGE_HEAD", "p/.git/CHERRY_PICK_HEAD", "p/.git/REVERT_HEAD"]], ["git", "p", ["for-each-ref", "--points-at=HEAD", "--format=%(HEAD)%00%(refname:lstrip=2)%00%(upstream)%00%(upstream:track,nobracket)%00%(upstream:remotename)%00%(push:remotename)", "refs/heads"]], ["git", "p", ["config", "-z", "--get-regexp", "^(branch\\..*\\.rebase|pull\\.(rebase|ff))$"]], ["git", "p", ["diff", "--name-only", "--no-renames", "--ignore-submodules", "-z", "--cached", "--diff-filter=D", "@{upstream}", "--"]], ["git", "p", ["merge", "--ff-only", "@{upstream}"]], ["git", "p", ["ls-files", "-u", "-z"]]]},
  {"name":"depot stat shape 0","method":"POST","route":"stage","data":{"repo":"p"},"script":{"stat":{"p,p/.git":[{"path":"p","kind":"dir"},{"path":"p/.git","kind":"dir"}]}},"status":200,"body":{"ok":true}},
  {"name":"depot stat shape 1","method":"POST","route":"stage","data":{"repo":"p"},"script":{"stat":{"p,p/.git":[{"path":"p","kind":"dir"},{"path":"p/.git","kind":"file"}]}},"status":200,"body":{"ok":true}},
  {"name":"depot stat shape 2","method":"POST","route":"stage","data":{"repo":"p"},"script":{"stat":{"p,p/.git":[{"path":"p","kind":"link","link":true,"target":"/x","outside":true},{"path":"p/.git","kind":"dir"}]}},"status":403,"body":{"detail":"Path outside the sandbox"}},
  {"name":"depot stat shape 3","method":"POST","route":"stage","data":{"repo":"p"},"script":{"stat":{"p,p/.git":[{"path":"p","kind":"link","link":true,"target":"x"},{"path":"p/.git","kind":"dir"}]}},"status":404,"body":{"detail":"Folder not found: p"}},
  {"name":"depot stat shape 4","method":"POST","route":"stage","data":{"repo":"p"},"script":{"stat":{"p,p/.git":[{"path":"p","kind":"error","error":"outside_root","message":"m"},{"path":"p/.git","kind":"dir"}]}},"status":403,"body":{"detail":"Path outside the sandbox"}},
  {"name":"depot stat shape 5","method":"POST","route":"stage","data":{"repo":"p"},"script":{"stat":{"p,p/.git":[{"path":"p","kind":"error","error":"io","message":"m"},{"path":"p/.git","kind":"dir"}]}},"status":404,"body":{"detail":"Folder not found: p"}},
  {"name":"depot stat shape 6","method":"POST","route":"stage","data":{"repo":"p"},"script":{"stat":{"p,p/.git":[{"path":"p","kind":"missing"},{"path":"p/.git","kind":"missing"}]}},"status":404,"body":{"detail":"Folder not found: p"}},
  {"name":"depot stat shape 7","method":"POST","route":"stage","data":{"repo":"p"},"script":{"stat":{"p,p/.git":[{"path":"p","kind":"file","link":false,"size":1,"mtime_ns":1,"mode":1,"ino":1,"dev":1},{"path":"p/.git","kind":"dir"}]}},"status":404,"body":{"detail":"Folder not found: p"}},
  {"name":"depot stat shape 8","method":"POST","route":"stage","data":{"repo":"p"},"script":{"stat":{"p,p/.git":[{"path":"p","kind":"dir"},{"path":"p/.git","kind":"missing"}]}},"status":400,"body":{"detail":"'p' is not a Git repository"}},
  {"name":"depot stat shape 9","method":"POST","route":"stage","data":{"repo":"p"},"script":{"stat":{"p,p/.git":[{"path":"p","kind":"dir"},{"path":"p/.git","kind":"error","error":"io","message":"m"}]}},"status":400,"body":{"detail":"'p' is not a Git repository"}},
  {"name":"depot stat shape 10","method":"POST","route":"stage","data":{"repo":"p"},"script":{"stat":{"p,p/.git":[{"path":"p","kind":"dir"},{"path":"p/.git","kind":"link","link":true,"target":"t"}]}},"status":200,"body":{"ok":true}},
  {"name":"depot stat shape 11","method":"POST","route":"stage","data":{"repo":"p"},"script":{"stat":{"p,p/.git":[{"path":"p","kind":"dir"},{"path":"p/.git","kind":"other"}]}},"status":200,"body":{"ok":true}},
  {"name":"depot stat shape 12","method":"POST","route":"stage","data":{"repo":"p"},"script":{"stat":{"p,p/.git":[{"path":"p","kind":"dir"}]}},"status":502},
  {"name":"repos root marker dir","method":"GET","route":"repos","script":{"stat":{".git":[{"path":".git","kind":"dir"}]}},"status":200,"body":{"repos":[{"path":".","name":"work","branch":"(HEAD)"}]}},
  {"name":"repos root marker file","method":"GET","route":"repos","script":{"stat":{".git":[{"path":".git","kind":"file"}]}},"status":200,"body":{"repos":[{"path":".","name":"work","branch":"(HEAD)"}]}},
  {"name":"repos root marker missing","method":"GET","route":"repos","script":{"stat":{".git":[{"path":".git","kind":"missing"}]}},"status":200,"body":{"repos":[]}},
  {"name":"repos root marker error","method":"GET","route":"repos","script":{"stat":{".git":[{"path":".git","kind":"error","error":"io","message":"m"}]}},"status":200,"body":{"repos":[]}},
  {"name":"repos root marker link","method":"GET","route":"repos","script":{"stat":{".git":[{"path":".git","kind":"link","link":true,"target":"t"}]}},"status":200,"body":{"repos":[]}},
  {"name":"repos root marker other","method":"GET","route":"repos","script":{"stat":{".git":[{"path":".git","kind":"other"}]}},"status":200,"body":{"repos":[]}},
  {"name":"tree entries","method":"GET","route":"tree","data":{"repo":"p"},"script":{"list":[{"path":"p/a","kind":"dir","size":0,"mtime_ns":1,"mode":1},{"path":"p/a/b.txt","kind":"file","size":3,"mtime_ns":1,"mode":1},{"path":"p/é","kind":"link","size":0,"mtime_ns":1,"mode":1}]},"status":200,"body":{"items":[{"name":"a","path":"a","type":"folder","children":[{"name":"b.txt","path":"a/b.txt","type":"file","size":3}]}],"truncated":false}},
];

/** Git replies of a repository on `main`, which follows `upstream` of `remote`. */
const onMain = (upstream: string, remote: string): NonNullable<Script["git"]> => ({
  [`for-each-ref --points-at=HEAD --format=${TRACKING} refs/heads`]: {
    out: `*\0main\0${upstream}\0\0${remote}\0${remote}\n`,
  },
});
const ON_MAIN = onMain("refs/remotes/origin/main", "origin");
const REPO_URL = "https://h/o/r.git";
const CLONE = `-c init.defaultBranch=main clone -- ${REPO_URL} r`;
const push = (
  reply: CannedReply,
  trial = "push --dry-run --porcelain --end-of-options origin refs/heads/main",
) => ({
  git: { ...ON_MAIN, "remote get-url --all --push origin": { out: `${REPO_URL}\n` } },
  net: { [trial]: reply },
});

type Refusal = [
  name: string,
  method: "GET" | "POST",
  route: string,
  data: Record<string, unknown>,
  script: Script,
  status: number,
  detail: string,
];
// prettier-ignore
const REFUSALS: Refusal[] = [
  ["status: no answer in time", "GET", "status", {}, { git: { "status --porcelain=v2 --branch -z -uall": { timedOut: true } } }, 504, "git status: timed out"],
  ["push: no answer in time", "POST", "push", { branch: "main" }, push({ timedOut: true }), 504, "git push: timed out"],
  ["push: refused by the relay", "POST", "push", { branch: "main" }, push({ rc: 128, refusals: ["Git relay: a", "Git relay: b"] }), 409, "Git relay: a\nGit relay: b"],
  ["push: an existing tag rewritten", "POST", "push", { branch: "v1", force: true }, push({ out: "+\trefs/tags/v1:refs/tags/v1\tforced\n" }, "push --dry-run --porcelain --force-with-lease --end-of-options origin refs/heads/v1"), 409, "Git relay: existing tag rewritten (refs/tags/v1)"],
  ["push: rejected without a ref", "POST", "push", { branch: "main" }, push({ rc: 1 }), 400, "git gave no reason (exit code 1)"],
  ["push: failed without a word", "POST", "push", { branch: "main" }, push({ rc: 128 }), 400, "git gave no reason (exit code 128)"],
  ["push: a remote with several addresses", "POST", "push", { remote: "up" }, { git: { ...ON_MAIN, "remote get-url --all --push up": { out: "a\nb\n" } } }, 400, "remote 'up' has several URLs, which the relay does not support"],
  ["push: a remote that git would read as an option", "POST", "push", { remote: "-x" }, { git: ON_MAIN }, 400, "Invalid remote"],
  ["pull: a remote that git would read as an option", "POST", "pull", {}, { git: onMain("refs/remotes/-x/main", "-x") }, 400, "Invalid branch remote"],
  ["pull: no answer in time", "POST", "pull", {}, { git: { ...onMain("refs/heads/dev", "."), "merge --ff-only @{upstream}": { timedOut: true } } }, 504, "git pull: timed out"],
  ["clone: refused by the relay", "POST", "clone", { url: REPO_URL }, { net: { [CLONE]: { rc: 128, refusals: ["Git relay: server refused"] } }, stat: { r: [{ path: "r", kind: "missing" }] } }, 409, "Git relay: server refused"],
  ["clone: an address the relay cannot read", "POST", "clone", { url: REPO_URL }, { net: { [CLONE]: new RelayRefused("malformed_url", "Malformed repository URL") }, stat: { r: [{ path: "r", kind: "missing" }] } }, 400, "Malformed repository URL"],
  ["show-file: absent at that commit", "GET", "show-file", { hash: "HEAD", path: "g" }, { git: { "show --end-of-options HEAD:g": { rc: 128, err: "fatal: no such path" } } }, 404, "fatal: no such path"],
  ["show-file: a hash that git would read as an option", "GET", "show-file", { hash: "-x", path: "a" }, {}, 400, "Invalid hash"],
  ["restore-commit: state not readable", "POST", "restore-commit", { hash: "0123456789abcdef" }, { git: { "rev-parse HEAD": { out: "cafe\n" }, "status --porcelain=v1 -uall": { rc: 128, err: "broken\n" } } }, 500, "Could not check the state of the working tree; restore cancelled: broken"],
  ["init: refused by git", "POST", "init", {}, { git: { "init -b main": { rc: 1, err: " refused \n" } } }, 500, "refused"],
  ["init: outside the sandbox", "POST", "init", { dir: "../x" }, {}, 403, "Path outside the sandbox"],
];

/** `git config` of the repository, then the commands that merge what was fetched when a fast-forward is not possible. */
const PULLS: [config: string, commands: string[]][] = [
  ["", ["merge --ff-only @{upstream}"]],
  ["pull.ff\nonly", ["merge --ff-only @{upstream}"]],
  ["pull.ff\ntrue", ["merge --no-edit @{upstream}"]],
  ["pull.rebase\nFalse", ["merge --no-edit @{upstream}"]],
  ["pull.rebase\ntrue", ["merge --ff-only @{upstream}", "rebase @{upstream}"]],
  ["branch.main.rebase\nmerges", ["merge --ff-only @{upstream}", "rebase @{upstream}"]],
];

/** Git commands among the calls, as they are typed. */
const commands = (calls: Call[]): string[] =>
  calls.filter(([kind]) => kind === "git").map(([, , args]) => (args as string[]).join(" "));

describe("git routes: relayed outputs and entries", () => {
  let host: FakeHost;
  beforeAll(async () => {
    host = await fakeHost();
  });
  afterAll(async () => host.close());

  it.each(REFUSALS)("%s", async (_name, method, route, data, script, status, detail) => {
    const r = await host.call(method, route, { repo: "p", ...data }, script);
    expect([r.status, typeof r.body === "string" ? JSON.parse(r.body) : r.body]).toEqual([
      status,
      { detail },
    ]);
  });

  it.each(PULLS)("pull with %j", async (config, expected) => {
    const r = await host.call(
      "POST",
      "pull",
      { repo: "p" },
      {
        git: {
          ...onMain("refs/heads/dev", "."),
          "config -z --get-regexp ^(branch\\..*\\.rebase|pull\\.(rebase|ff))$": { out: `${config}\0` },
          "merge --ff-only @{upstream}": { rc: 1 },
          "merge-base --is-ancestor @{upstream} HEAD": { rc: 1 },
        },
      },
    );
    expect(commands(r.calls).filter((c) => /^(merge|rebase) /u.test(c))).toEqual(expected);
  });

  it("log: between 1 and 100 commits", async () => {
    for (const [n, max] of [
      ["0", 1],
      ["500", 100],
    ] as const)
      expect(commands((await host.call("GET", "log", { repo: "p", n })).calls)).toEqual([
        `log -${max} --format=%H%x00%h%x00%an%x00%s`,
      ]);
  });

  it("porcelainRefs: what a push would do to each ref", () => {
    const report =
      "To http://h/r.git\n \trefs/heads/m:refs/heads/m\ta..b\n*\trefs/tags/v2:refs/tags/v2\t[new tag]\n" +
      "+\trefs/heads/a:refs/heads/a\t+x...y (forced update)\n-\t:refs/heads/old\t[deleted]\n" +
      "!\trefs/heads/b:refs/heads/b\t[rejected] (fetch first)\n=\trefs/tags/v1:refs/tags/v1\t[up to date]\nDone\n";
    expect(porcelainRefs(report)).toEqual({
      updated: ["refs/heads/m", "refs/tags/v2"],
      forced: ["refs/heads/a"],
      deleted: ["refs/heads/old"],
      refused: ["refs/heads/b"],
    });
  });

  it.each(ROWS)("$name", async (row) => {
    const r = await host.call(row.method, row.route, row.data, row.script);
    expect(r.status).toBe(row.status);
    if (row.body !== undefined) expect(r.body).toEqual(row.body);
    if (row.calls !== undefined) expect(r.calls).toEqual(row.calls);
  });
});
