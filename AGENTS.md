# AGENTS.md

Development guide for `@wkqco33/pi-loop-guard`. Follow it exactly; CI enforces
most of it.

## What this is

A pi extension that detects runaway agent loops and hard-stops them. Published to
npm as a pi package; users install it with `pi install npm:@wkqco33/pi-loop-guard`.

## Architecture: pure core, thin shell

```text
extensions/loop-guard.ts   impure shell: pi events, timers, UI, abort
src/detector.ts            pure loop-detection state machine
src/config.ts              pure config resolution
src/text.ts                pure text/signature helpers
src/digest.ts              signature digests (node:crypto)
src/messages.ts            pure en/ko strings
src/types.ts               config model, defaults, env keys
tests/*.test.ts            node:test suites, one per src module plus integration
```

### Hard rules

- `src/` must not import from `@earendil-works/pi-coding-agent`. It stays pure so
  it is testable with plain `node --test`.
- `extensions/loop-guard.ts` is the only place that touches pi. Keep it thin:
  read the event, delegate to `src/`, notify.
- Every behavioural decision (thresholds, cycle matching, normalization) belongs
  in `src/`, never inline in the shell.

## Test-driven workflow

Write the failing test first, then the implementation.

1. **Red** — add a test to the matching `tests/<module>.test.ts`. Run
   `npm run test:watch` and confirm it fails for the right reason.
2. **Green** — implement the smallest change in `src/` that passes.
3. **Refactor** — clean up while tests stay green.
4. **Wire** — call the new behaviour from `extensions/loop-guard.ts`.
5. **Integrate** — add a case to `tests/integration.test.ts` that drives the real
   factory through the fake pi host.

Requirements:

- `npm run coverage` must keep **100% line coverage** on `src/`. Branch coverage
  should stay above 90%.
- New detections need at least one detector unit test, one integration test, and
  a row in both README tables.
- Test the boundary, not just the happy path: threshold-minus-one, streak resets,
  window eviction, malformed config, unknown locale.

### Adding a new detection signal

1. Add the kind to `DetectionKind` and any extra fields to `Detection`
   (`src/detector.ts`).
2. Add a `record*` method that returns a `Detection` at the threshold.
3. Add the string to the `Messages` interface and **both** the `en` and `ko`
   dictionaries (`src/messages.ts`), then a `case` in `describeDetection`.
4. Handle the event in `extensions/loop-guard.ts` and route it through
   `handleDetection` (or return `{ block, terminate }` for tool calls).
5. Add the config field to `LoopGuardConfig`, `DEFAULT_CONFIG`, `ENV_KEYS`, and
   `NUMERIC_KEYS` (`src/types.ts`, `src/config.ts`).
6. Update `README.md`, `README.ko.md`, and `CHANGELOG.md`.

## TypeScript constraints

The package ships raw `.ts` and pi/Node run it through **type-stripping**, so only
erasable syntax is allowed. `tsconfig.json` sets `erasableSyntaxOnly: true`.

Never use:

- `enum` — use a union type plus a `const` array
- `namespace` / `module`
- parameter properties (`constructor(private readonly x: T)`) — declare the field
  and assign it in the body
- decorators, `declare` class fields with initializers that need emit

Always:

- use explicit `.ts` extensions in relative imports (`./config.ts`, `../src/text.ts`)
- use `import type` for pi types
- keep `strict` and `noUncheckedIndexedAccess` clean; prefer `?.` over `!`

## Style and formatting

- `npm run format` before every commit. Never hand-format; CI runs
  `npm run format:check`.
- Formatter: oxfmt via `.oxfmtrc.json` — tabs, print width 80, double quotes,
  semicolons, trailing commas, LF. `.editorconfig` mirrors it.
- Markdown is **excluded** from oxfmt: the editor's markdownlint autofix owns
  `*.md` (tables are aligned differently by the two tools, and letting both run
  makes `format:check` flap). Do not hand-align tables.
- Prefer small pure functions with explicit return types on exported functions.
- Keep line count low; if a function needs a paragraph of explanation, split it.

## Comments

Comments explain **why**, never **what**. Rules:

- No narration of the edit, no "agent monologue", no restating the code.
- No commented-out code, no TODO without an issue reference.
- One short JSDoc line per exported symbol. Only add a second line when a
  non-obvious constraint needs recording (for example the depth cap in
  `stableJson`).
- Keep domain facts that are not inferable from code (threshold semantics, the
  soft/hard split, the depth-overflow boundary).

## Performance

`tool_call` and `message_end` fire on every turn, so keep them cheap.

- **Never retain raw serialized tool inputs.** A `write` input can be megabytes
  and history keeps nine entries. Always pass signatures through
  `digestSignature` before handing them to the detector.
- `stableJson` must not throw and must not recurse without a depth cap.
- Do not add per-call `Map`/array growth without eviction.
- Measure with `npm run bench` before and after a change to a hot path, and quote
  the numbers in the PR description.

## Packaging

- `peerDependencies` only for pi-provided packages (`@earendil-works/pi-coding-agent`);
  never bundle or add them to `dependencies`.
- `files` in `package.json` is the publish whitelist. Add new shipped paths there;
  `tests/` and `bench/` stay unpublished.
- Keep the `pi` manifest pointing at `./extensions` and the `pi-package` keyword.
- Verify the packed layout before releasing: `npm run pack:check`, then
  `pi -e <extracted-package>/extensions/loop-guard.ts` and confirm `/loop-guard`
  appears in `pi --mode rpc` `get_commands`.

## Verify before committing

Use `npm` (not `pnpm`; `package-lock.json` is the lockfile):

```bash
npm run verify   # typecheck + format:check + tests
```

## Commits and releases

- Conventional commits with English type prefix and Korean description (`feat(guard): ...`, `fix:`, `perf:`, `docs:`, `test:`, `chore:`).
- Releases are tag-driven: bump `version`, move the `CHANGELOG.md` entry from
  `Unreleased`, commit, then `git tag vX.Y.Z && git push origin vX.Y.Z`.
  `.github/workflows/release.yml` publishes with provenance.
- Publishing uses npm Trusted Publishing (OIDC) from `release.yml`; there is no
  `NPM_TOKEN` secret. Do not publish locally. The Trusted Publisher entry on
  npmjs.com must name this repository and the workflow file `release.yml`.
