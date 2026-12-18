# Agent rules

OpenCode Desktop sidebar plugin (contract 1.22) in plain CommonJS. There are no npm dependencies; host services come through `@opencode/plugin` and `@opencode/ui`.

## Layout

- `plugin/main.js`: window, layout, drag-and-drop, rendering.
- `plugin/catalog.js`: projects, assignments, ordering, persisted stores.
- `plugin/actions.js`: menus, dialogs, server requests, export.
- `plugin/locales/en.json`, `plugin/locales/ru.json`: UI strings.
- `test/sidebar.test.cjs`: `node:test` coverage.
- `assets/preview.png`: README preview collage.
- `plugin/local.js`: ignored machine-local binding. Keep it untracked.

## Language

- Write code, identifiers, comments, AGENTS.md, commits, and release notes in English. English is the primary language.
- Keep `README.md` English-first with the Russian section below it; update both languages together.
- `plugin/locales/en.json` is the primary locale. Every key lives in both `en.json` and `ru.json`, and the tests check key parity.

## Checks

Run `node --test test/sidebar.test.cjs` after every change. Update the tests when behavior changes, and keep `README.md` in sync with behavior.

## Commits

Use Conventional Commits in English:

`<type>(<scope>): <description>`

- `description` is a noun phrase, not an infinitive or imperative verb: lowercase, no trailing period, at most 72 characters.
- Examples: `feat(sidebar): drag-and-drop chat ordering`, `fix(locales): missing permission key`, `docs: bilingual README and benefits`.
- Verb openers and `to ...` phrases are wrong: `feat: add drag-and-drop` fails the rule.
- Types: `feat`, `fix`, `docs`, `test`, `refactor`, `chore`, `ci`, `build`, `perf`, `style`, `revert`. Optional scopes: `sidebar`, `locales`, `release`, `docs`.
- Breaking changes use `!` after the type/scope and a `BREAKING CHANGE:` footer.
- Add a body when the reason is not obvious from the subject; otherwise keep the commit to the subject.

## Releases

`version` in `plugin/plugin.toml` is the only version source. GitHub Releases are tag-driven:

- During ordinary development keep `version` equal to the latest released tag. Do not bump it in feature, fix, docs, test, style or refactor commits.
- Decide the next version only when preparing a release, then bump it once in the dedicated `chore(release): X.Y.Z` commit. Batch unreleased changes into that one release; never bump per change or jump several minor/major versions at once.

1. Bump `version` in `plugin/plugin.toml`, update `README.md` if user-visible behavior changed, and commit (`chore(release): 1.5.0`).
2. Create and push the matching tag: `git tag v1.5.0 && git push origin main --tags`.
3. `.github/workflows/release.yml` runs the tests, checks that tag `vX.Y.Z` equals the `plugin.toml` version, packs `opencode-projects/` from `plugin/`, and creates the GitHub Release with generated notes plus `opencode-projects-vX.Y.Z.zip`.

Published tags stay fixed; ship fixes as a new patch version. Generated notes read commit subjects, so keep them Conventional Commits in English.
