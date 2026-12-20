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

## Native UI

Match the installed OpenCode Desktop Stable version's upstream source for sidebar icons, buttons, menus, popovers, dialogs, and controls. Prefer host UI components and native menu hierarchies. Verify visual and pointer behavior in Stable before claiming that it works; mocked tests alone cannot establish visual parity or hover behavior.

## Commits

Leave development changes uncommitted until the user explicitly approves a commit. Push only when explicitly requested or approved.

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

- Do not bump `version` during development or per commit; keep it equal to the latest released tag until a push is ready.
- Release only when the user approves a push. Bump `version` exactly once per approved release push, no matter how many changes or commits are included: collect all pending changes into one `chore(release): X.Y.Z` commit. Never bump per change and never push more than one version bump in a batch.
- Development and local verification do not require a commit, tag, push, or release. Never push user-visible changes without their one release bump.
- Version parts are integers and may be multi-digit after the first: `1.9.0` is followed by `1.10.0`, not `2.0.0`. Use semver for the whole batch: features bump minor, fixes bump patch; keep `2.0.0` for actual breaking changes.
- Every `chore(release): X.Y.Z` commit must have a concise body that lists the changes arriving with the release, derived from the included commits and actual changes. Even when many commits are batched, cover them all briefly in the body instead of leaving it empty or writing only the version.

1. Bump `version` in `plugin/plugin.toml`, update `README.md` if user-visible behavior changed, and commit (`chore(release): X.Y.Z`) with the concise release-changes body.
2. Create and push the release commit and matching tag together: `git tag vX.Y.Z && git push origin main --tags`.
3. `.github/workflows/release.yml` runs the tests, checks that tag `vX.Y.Z` equals the `plugin.toml` version, packs `opencode-projects/` from `plugin/`, and creates the GitHub Release with generated notes plus `opencode-projects-vX.Y.Z.zip`.
4. Verify the workflow succeeded and the GitHub Release for that tag is published before reporting completion.

Published tags stay fixed; ship fixes as a new patch version. Generated notes read commit subjects, so keep them Conventional Commits in English.
