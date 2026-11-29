# Change fragments

One small file per pull request, so that pull requests never edit the same
lines of `CHANGELOG.md`.

Path: `changes/<added|changed|fixed|removed|security>/<slug>.md`, where the slug
is a short kebab-case name for the change.

Content: the changelog bullet, in English, starting with `- `:

```md
- **Area: what changed for the user.** One or two lines.
```

`npm run bump -- X.Y.Z` gathers the fragments into the `## X.Y.Z` section of
`CHANGELOG.md` (grouped by type, after anything still written under
`## Unreleased`), then deletes them. Do not edit `CHANGELOG.md` in a pull request.

`npm run bump -- --check` (also run by the CI) fails on anything under `changes/`
other than this file and `<type>/<slug>.md` fragments that start with `- ` and hold no
heading line. Line endings are LF (`.gitattributes`).
