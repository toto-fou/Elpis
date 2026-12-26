// SPDX-License-Identifier: MIT
/** tools/demo/scenes/project.mts — sample project of the sandbox (search-service) and its Git history: Thursday's regression, that the agent fixes. */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const TOKENIZER = `import re
import unicodedata

WORD = re.compile(r"[a-z0-9]+")


def normalize(text: str) -> str:
    return unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()


def tokenize(text: str) -> list[str]:
    return WORD.findall(normalize(text))
`;

const INDEX_MONDAY = `from collections import Counter, defaultdict

from .tokenizer import tokenize


class Index:
    def __init__(self, docs: dict[str, str]):
        self.docs = dict(docs)
        self.postings = self._build()

    def _build(self) -> dict[str, set[str]]:
        postings: dict[str, set[str]] = defaultdict(set)
        for doc_id, text in self.docs.items():
            for term in tokenize(text):
                postings[term].add(doc_id)
        return postings

    def search(self, query: str, limit: int = 10) -> list[str]:
        hits: Counter[str] = Counter()
        for term in tokenize(query):
            for doc_id in self.postings.get(term, ()):
                hits[doc_id] += 1
        return [doc_id for doc_id, _ in hits.most_common(limit)]
`;

// Thursday: “pick up the documents added” by building the index again on every query.
export const THURSDAY_INIT = `    def __init__(self, docs: dict[str, str]):
        self.docs = dict(docs)

    def add(self, doc_id: str, text: str) -> None:
        self.docs[doc_id] = text
`;
export const THURSDAY_SEARCH = `        hits: Counter[str] = Counter()
        postings = self._build()
        for term in tokenize(query):
            for doc_id in postings.get(term, ()):
`;

// Fix expected from the agent: index built once, updated by add().
export const FIXED_INIT = `    def __init__(self, docs: dict[str, str]):
        self.docs = dict(docs)
        self.postings = self._build()

    def add(self, doc_id: str, text: str) -> None:
        self.docs[doc_id] = text
        for term in tokenize(text):
            self.postings[term].add(doc_id)
`;
export const FIXED_SEARCH = `        hits: Counter[str] = Counter()
        for term in tokenize(query):
            for doc_id in self.postings.get(term, ()):
`;

const INDEX_THURSDAY = INDEX_MONDAY.replace(
  `    def __init__(self, docs: dict[str, str]):
        self.docs = dict(docs)
        self.postings = self._build()
`,
  THURSDAY_INIT,
).replace(
  `        hits: Counter[str] = Counter()
        for term in tokenize(query):
            for doc_id in self.postings.get(term, ()):
`,
  THURSDAY_SEARCH,
);

const TESTS_MONDAY = `import time

from search_service.index import Index

DOCS = {f"doc{i}": f"release notes {i} " + ("search latency" if i % 20 == 0 else "cache warmup") for i in range(4000)}


def test_finds_matching_documents():
    index = Index({"a": "Fast search", "b": "Slow disk", "c": "Search cache"})
    assert set(index.search("search")) == {"a", "c"}


def test_search_stays_fast():
    index = Index(DOCS)
    start = time.perf_counter()
    for _ in range(50):
        index.search("search latency")
    assert time.perf_counter() - start < 0.25
`;

const TESTS_THURSDAY = `import time

from search_service.index import Index

DOCS = {f"doc{i}": f"release notes {i} " + ("search latency" if i % 20 == 0 else "cache warmup") for i in range(4000)}


def test_finds_matching_documents():
    index = Index({"a": "Fast search", "b": "Slow disk", "c": "Search cache"})
    assert set(index.search("search")) == {"a", "c"}


def test_picks_up_new_documents():
    index = Index({"a": "alpha"})
    index.add("b", "beta release")
    assert index.search("beta") == ["b"]


def test_search_stays_fast():
    index = Index(DOCS)
    start = time.perf_counter()
    for _ in range(50):
        index.search("search latency")
    assert time.perf_counter() - start < 0.25
`;

const README = `# search-service

Full-text search behind \`/api/search\`: an inverted index over the docs, ranked by matching terms.

\`\`\`sh
python3 -m pytest -q
\`\`\`
`;

/** A commit dated in the demo week (made-up author). */
function commit(
  folder: string,
  files: Record<string, string>,
  message: string,
  date: string,
  author: string,
): void {
  for (const [f, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(folder, f)), { recursive: true });
    writeFileSync(path.join(folder, f), content);
  }
  const env = {
    ...process.env,
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_DATE: date,
    GIT_AUTHOR_NAME: author,
    GIT_COMMITTER_NAME: author,
    GIT_AUTHOR_EMAIL: `${author.toLowerCase()}@example.com`,
    GIT_COMMITTER_EMAIL: `${author.toLowerCase()}@example.com`,
  };
  execFileSync("git", ["-C", folder, "add", "-A"], { env });
  execFileSync("git", ["-C", folder, "commit", "-q", "-m", message], { env });
}

/** Writes search-service under `work`: the index on Monday, the doc on Tuesday, the regression on Thursday (index built again on every query). */
export function seed(work: string): void {
  const folder = path.join(work, "search-service");
  mkdirSync(folder, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", folder]);
  commit(
    folder,
    {
      "search_service/__init__.py": "",
      "search_service/tokenizer.py": TOKENIZER,
      "search_service/index.py": INDEX_MONDAY,
      "tests/test_index.py": TESTS_MONDAY,
    },
    "Add inverted index for /api/search",
    "2026-10-19T09:12:00Z",
    "Sam",
  );
  commit(folder, { "README.md": README }, "Document how to run the tests", "2026-10-20T14:40:00Z", "Priya");
  commit(
    folder,
    { "search_service/index.py": INDEX_THURSDAY, "tests/test_index.py": TESTS_THURSDAY },
    "Pick up documents added after startup",
    "2026-10-22T08:57:00Z",
    "Jordan",
  );
}
