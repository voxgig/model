# AGENTS.md

Guidance for AI coding agents (and humans) working **on** the `@voxgig/model`
codebase. For using the tool, start at the [README](./README.md) and
[docs/](./docs/). This file is about developing the package itself.

This repository holds **two implementations** of the same tool:

- **`ts/`** — the TypeScript package `@voxgig/model` (npm library + CLI).
  **TypeScript is canonical.**
- **`go/`** — the Go module `github.com/voxgig/model/go`, kept in architectural
  parity with the TypeScript version.

Keep this file accurate: if you change the build, test layout, or a convention,
update it in the same change.


## Status output from long-running work

Every transient task reports its status at least every 30 seconds, even if
the report is one line, with a percentage-complete estimate wherever one can
be computed (items done of items total, phases done of phases). That covers a
build, a test or validation run, a script, a background agent, and a wait on
CI or a release. It covers an agent's own updates to the person it works for
too: relay progress at the same cadence rather than going quiet until the
work is done. Silence longer than that cannot be told apart from a hang.

## Layout

```
ts/                 TypeScript implementation (canonical)
  src/              library source (model.ts, build.ts, watch.ts, ...)
  test/             node:test suites
  dist/ dist-test/  COMMITTED build output
  bin/voxgig-model  CLI entry (plain JS)
  model/            the package's own sample model
  package.json
go/                 Go implementation (parity)
  *.go              package `model` (build.go, producer.go, watch.go, ...)
  cmd/voxgig-model/ Go CLI entry
  *_test.go         go test suites
  go.mod  go.sum
docs/               tutorial / how-to / reference / explanation
test/spec/          shared TSV parity fixtures, run by BOTH test suites
STYLE-GUIDE.md      how the reader-facing pages are written (normative)
tools/check_prose.py  the prose gate's second half; `--files` prints the page set
.vale.ini  .vale/   Vale config, the vocabulary, and the banned list
Makefile            orchestrates both: `make build`, `make test`, `make scan-prose`
.github/workflows/  CI (a `ts` job and a `go` job, plus the `docs` prose gate)
```


## Build & test

From the repository root, `make` drives both implementations:

```bash
make build     # build-ts + build-go
make test      # test-ts + test-go + scan-prose
make           # all: build then test
```

### TypeScript (run from `ts/`)

```bash
cd ts
npm install
npm run build              # tsc --build src test  -> dist/ and dist-test/
npm test                   # node --test + coverage gate (see below)
npm run test-debug         # same tests with --enable-source-maps
TEST_PATTERN=watch npm run test-some
npm run test-cov           # lcov report
```

`npm test` enforces a **coverage gate** on the package's own emitted code:
`--test-coverage-include='dist/**'` with minimums of 95% lines, 95%
functions and 90% branches.

**Gotcha:** `--test-coverage-include`/`--exclude` match the *reported*
paths, which `--enable-source-maps` rewrites to `src/*.ts`. Source maps
must therefore stay OFF in the coverage run — with them on, `dist/**`
matches nothing and coverage silently reports a meaningless **100%**.
Use `npm run test-debug` when you want mapped stack traces.

**You must `npm run build` before `npm test`** — tests run against compiled
output in `dist-test/` and import the library from `dist/`.

### Go (run from `go/`)

```bash
cd go
go build ./...
go vet ./...
gofmt -l .                 # must print nothing
go test ./...
```

Go **1.25+** is required. `aontu/go` declares `go 1.24.7`, but the
`golang.org/x/text` releases that fix GO-2026-5970 (an infinite loop on
invalid UTF-8, reachable from model generation) declare `go 1.25.0`. CI
tests on that minimum.


## House style, in code

- TypeScript: 2-space indent, no semicolons, single quotes, CommonJS. Match
  the file you are in.
- Go: standard `gofmt`, package `model`, and the `/* Copyright © ... */`
  header every file carries.
- **Never `console.log` in TypeScript library code** — use the pino logger.
  In Go, log through the `Log` interface. A stray print in a library reaches
  every consumer's output and cannot be turned off by the one who sees it.


## Critical gotchas (TypeScript)

1. **Run TS commands from `ts/`.** `tsc --build src test` resolves `src` and
   `test` as project paths relative to the current directory; from the wrong
   directory it fails with `TS5083` and silently leaves `dist/` stale — so
   tests then run against old code.

2. **`src` is a composite project and `test` references it.** The test suites
   import from `../dist/*`, so `ts/test/tsconfig.json` declares a project
   reference to `../src` (and `ts/src/tsconfig.json` sets `composite`).
   Without the reference, a clean build — `npm run reset`, or any
   `tsc --build src test` with `dist/` absent — fails with `TS2307` on
   `../dist/*`, because module resolution doesn't see files `src` emits later
   in the same invocation. The `.tsbuildinfo` files are written into `dist/`
   and `dist-test/` (gitignored; `npm run clean` removes them with the rest).

3. **`ts/dist/` and `ts/dist-test/` are committed.** After any source change,
   rebuild and commit the regenerated output alongside the `.ts`.

4. **The CLI (`ts/bin/voxgig-model`) is plain JavaScript**, not compiled. It
   `require`s `dist/model.js`, so the library must be built.

5. **`aontu` (npm) reads `opts.err`, not `opts.errs`** — collect mode. See
   `ts/src/build.ts: resolveModel`.

6. **Generated test fixtures go in `ts/test/_gen/`** (gitignored). Tests write
   their own fixtures there at runtime; do not commit them.

7. **`aontu` is a plain npm dependency with a floor, not a pin** (see
   `ts/package.json`). A project installs one aontu for the whole toolchain;
   an exact pin here cannot dedupe with it, and npm would nest a second engine
   for this package alone. The aontu floor is the release the toolchain moved
   to together, on or after 0.73, which made `.aontu` the only source
   extension. The range stops below the first release that renames the `top`
   type (0.77.0), which the toolchain's model files still write; it moves when
   they do. **Do not declare `@tabnas/jsonic` or `@tabnas/parser` here.**
   aontu pins both exactly and its plugins take them as `>=0` peers. npm
   resolves a range declared here to the newest release, so once that is
   ahead of aontu's pin, aontu's copy is nested under it while the hoisted
   plugins bind to the newer one, and a single build runs on two parser
   versions. Undeclared, aontu's pins are hoisted and shared by everything;
   `npm ls @tabnas/parser` shows one version. The CLI bin parses `--build`
   with that same jsonic, resolved from aontu's location by `createRequire`.
   aontu was once vendored as a committed
   `ts/vendor/aontu-<version>.tgz` tarball, because the npm package lives in
   a monorepo subdir (`aontu-lang/aontu` → `ts/`) that npm cannot install
   from git, and GitHub `main` was ahead of the npm release. The npm release caught up and the
   vendor mechanism was retired. If npm ever lags `main` again, the fallback
   is to vendor a tarball: `git clone` aontu at the target commit, `npm pack`
   its `ts/`, commit the `.tgz` under `ts/vendor/` (whitelist it in
   `.gitignore` against the global `*.tgz` rule), and reference it as
   `"aontu": "file:vendor/aontu-<version>.tgz"`.


## The Go port

The Go module ports the **architecture**, not every mechanism. The build
lifecycle (pre → reload → post), producers, model output, dryrun, and watch
semantics match TypeScript. Two things differ by necessity:

- **The config declares actions; the registry binds them.** Like TypeScript,
  Go resolves `.model-config/model-config.aontu` (auto-created when missing),
  writes `model-config.json`, and takes the action order from
  `sys.model.order.action` (`go/config.go`). But Go cannot load code at
  runtime, so the action *functions* are registered programmatically via
  `ModelSpec.Actions` (`map[string]ActionDef`) and bound to the
  config-declared names — see `go/producer.go`.
- **The config build is optional.** It is on by default; disable it with
  `ModelSpec.config: false` (TS) / `ModelSpec.Config *bool` (Go, `nil` = on)
  or the `--no-config` CLI flag. Disabled, the `Model` skips the config build
  entirely (no `.model-config/` auto-creation, no actions) and builds the
  model alone. Go's `Config` defaults to enabled via a `*bool` because the
  bool zero value is `false`; keep TS and Go defaults in step.
- **Watching polls modification times** (`go/watch.go`) rather than using
  chokidar.

Other notes:

- **Comments are `#` only.** The Go aontu parser accepts nothing else, and
  the npm engine's jsonic defaults for `//` and `/* */` are disabled in
  `ts/src/build.ts` (`makeBuild`) so both implementations reject the same
  sources. Locked down by `comment-hash-only` (`ts/test/extra.test.ts`) and
  `TestCommentHashOnly` (`go/extra_test.go`).
- **Unification** uses the real Go aontu engine
  (`github.com/aontu-lang/aontu/go`, on the same version series as the npm
  `aontu`). `AontuResolver` builds it with `aontu.NewWithBase(base)`, so
  `@"..."` imports resolve against the model base without touching the
  working directory. aontu/go records the files a build included
  (`Aontu.IncludeDeps`), but the `Resolver` seam returns only the model, so
  the watcher tracks `*.aontu` source (plus `*.jsonic` data) under the base
  directory rather than the import graph TypeScript watches.
- **Model JSON output is byte-for-byte identical** across the two
  implementations. Go's `encoding/json` sorts object keys lexically (UTF-8
  byte order), so the TypeScript model producer imposes the same order during
  serialization (`ts/src/producer/model.ts: jsonify`). `JSON.stringify`
  cannot: JS objects iterate integer-like keys ("9", "10") numerically ahead
  of the rest, and the default JS string sort compares UTF-16 code units,
  which disagrees with byte order for astral-plane keys. Both
  use a two-space indent and emit HTML characters (`<`, `>`, `&`) literally
  (Go disables `encoding/json`'s HTML escaping in `go/producer.go:
  marshalModel`), and both escape U+2028/U+2029 in strings (Go's
  `encoding/json` always does; the TS serializer matches it). Arrays keep
  their order. The byte parity is locked down by
  the shared specs in `test/spec/*.tsv`, which `ts/test/parity.test.ts` and
  `go/parity_test.go` both run — add rows there rather than inline
  expectations, so both languages are covered by one fixture.
- **The model file is written last, and serialized before the `post`
  actions.** The
  `Model` pipeline is `msg_producer`, `snapshot_producer`, `local_producer`,
  `model_producer` in both ports (`ts/src/model.ts`, `go/model.go`), so a
  failed action stops the build before the model file is written, and the
  previous model file stays beside the outputs of the last build that
  succeeded. Keep that order. The snapshot is what keeps the file's content:
  an action is handed the model object and changes it (sdkgen adds derived
  names, facts and `key$` marks, and removes keys), so serializing after the
  actions wrote all of that into every project's `sdk.json`, which 12.1.0
  did. The snapshot is kept off `ctx.state`, which an action is handed: a
  `WeakMap` keyed by the run's context in TypeScript, an unexported field of
  `BuildContext` in Go. Two changes still reach the file, as they did before
  12.1.0: a `pre` action's, and one an action made in an earlier run of a
  build whose model was not resolved again (`resolveModel` reuses the object
  while no source file changes). A change to this pipeline is checked by
  regenerating a real SDK project and comparing its model file byte for byte.
- **Message declarations are checked, not transformed.** `main.msg` accepts
  two shapes: the legacy chain (pattern pairs nested down to the definition)
  and the declared shape, a **LIST** of definitions each holding a `pat` list
  of single-pair maps. A LIST, not a map keyed by message name: a gateway
  proxy and the message it forwards to necessarily share their last pattern
  pair (`aim:web,on:todo,save:item` proxies `aim:todo,save:item`), so any key
  derived from that pair collides and the two could not both be declared.
  `msg_producer` (`ts/src/producer/msg.ts`, `go/msg.go`) validates the list in
  **both** phases, first in the pipeline - so a failure lands before
  `model_producer` writes anything. The post-phase check is load-bearing, not
  belt-and-braces: a `pre` action returning `reload: true` makes the build
  re-resolve the model *after* the pre phase, so a pre-only check would
  validate a model that no longer exists and let the regenerated one be
  written unchecked. Pattern identity is keyed on a quoted encoding of the
  pairs, not on the `key:value,...` rendering the error shows, so a value
  containing a delimiter cannot collide with a genuinely different pattern. A
  definition found among chain nodes is REPORTED, not walked: the nested walk
  reads two levels at a time and would take its metadata keys for pattern
  pairs. It never rewrites the model, so both shapes serialize exactly as
  written. Problems come out in list order (chain problems sort by key, since
  Go map iteration is otherwise random), and the message strings are
  identical; keep them so, and see `docs/reference.md` for the checks. One
  asymmetry is deliberate: the TS producer pushes its errors onto
  `build.errs` itself, because `BuildImpl.run` collects only the errors a
  producer *throws*, while Go's `runProducer` already merges a failed
  producer's `Errs`.
- **`const VERSION`** lives in `go/model.go`. `make bump-go V=x.y.z` rewrites
  it and stops; the tag `go/vx.y.z` is written by `publish.yml`, never
  locally. See [Release and publish](#release-and-publish).
- The Go port depends on **`aontu/go` only**; it does not use `util/go` (the
  TypeScript `@voxgig/util` dependency is for pino logging, replaced here by a
  minimal `Log` interface).


## Maintaining parity

TypeScript is canonical. When changing behavior:

1. Change TypeScript first, with a test (`ts/test/*.test.ts`). If the
   behavior is expressible as aontu source → `model.json` bytes, add a row to
   the shared `test/spec/*.tsv` fixtures instead — both suites run every row,
   so one fixture covers both languages.
2. Apply the equivalent change to Go, with a test (`go/*_test.go`).
3. Rebuild TypeScript and commit the regenerated `ts/dist/`.
4. Run both suites (`make test`); keep `gofmt`/`go vet` clean.
5. Update `docs/` if the API changed.


## Writing tests

**Shared specs (`test/spec/*.tsv`):** each row is
`name <TAB> args <TAB> expected`, with `args` and `expected` JSON-encoded;
line 0 is the header and `#` lines are comments. For the model specs `args`
is `[aontuSrc]` and `expected` is the exact `model.json` bytes the build must
write. Both parity runners (`ts/test/parity.test.ts`, `go/parity_test.go`)
auto-discover every `.tsv` in the directory. A file that is not a model spec
names its own function in both runners (`RUNNERS`, `specRunners`):
`migrate.tsv` rows are a legacy `model-config.aon` source in and the
`model-config.aontu` source out, run through `rewriteAonIncludes`
(`ts/src/config.ts`, `go/config.go`). Generate `expected` from the
TypeScript implementation (canonical) and confirm the row passes the Go suite
too — a row only belongs here if the two implementations agree on it. Rows
assert successful builds; error behavior, and values only producer mutation
can introduce (`undefined`, `toJSON`), are locked by per-language tests
instead.

Both runners wire the pipeline as the `Model` does, less the actions —
`msg_producer`, `snapshot_producer`, then `model_producer` — so a row asserts
that its source passes the built-in checks as well as serializing to the
expected bytes. A row that is meant to
*fail* a check therefore does not belong here; put it in the per-language
suites (`ts/test/msg.test.ts`, `go/msg_test.go`), which mirror each other
case for case.

**TypeScript:** `node:test` (`describe`/`test`), import from `../dist/...`.
Runtime fixtures under `ts/test/_gen/<name>/`, created in the test. Watch tests
must `await model.stop()` in a `finally`. CLI tests spawn the built bin without
a shell.

**Go:** standard `testing` with `t.TempDir()` fixtures. Watch tests must
`defer m.Stop()`.


## Common tasks (playbooks)

### Add a build action (product-level generator)
User-space, not framework code. TypeScript: declare in
`.model-config/model-config.aontu`, implement under `build/`. Go: register an
`ActionDef` in `ModelSpec.Actions`. See
[docs/how-to.md](./docs/how-to.md#write-a-build-action).

### Add a built-in producer (framework-level)
TypeScript: add `ts/src/producer/<name>.ts`, wire it into `ts/src/model.ts`.
Go: add a `Producer` func in `go/producer.go`, wire it into `go/model.go`.
Rebuild and test both; commit `ts/dist/`.

### Change the model/build types
TypeScript: `ts/src/types.ts`. Go: `go/types.go`. Keep the two aligned.


## Prose follows STYLE-GUIDE.md

[`STYLE-GUIDE.md`](STYLE-GUIDE.md) is normative for the reader-facing pages:
the root `README.md`, every page under `docs/`, and `go/README.md` (which
pkg.go.dev shows). Two gates enforce it and both run in CI
(`.github/workflows/docs.yml`) and under `make test`:

| Gate | Checks |
|---|---|
| `vale --minAlertLevel=error $(python3 tools/check_prose.py --files)` | Google's rules plus the banned list, at the levels in `.vale.ini` |
| `python3 tools/check_prose.py` | the banned list across line wraps, em-dash spacing and ration, first person, no emoji, no citations of a working document, resolving relative links, a complete page set |

`make scan-prose` runs both (Vale where installed). The banned list is
`.vale/styles/config/vocabularies/Model/reject.txt`, read by both gates. The
page set is the configuration block at the top of `tools/check_prose.py`;
a new documentation page must be reachable from it or neither gate reads it.

Three things trip agents most often: a page must not name or link
`AGENTS.md` or `CLAUDE.md` (state the fact instead); the em dash is spaced
(` — `) and rationed to one aside per line; and a word Vale's dictionary
does not know goes into `accept.txt` one entry at a time, never as a suffix
pattern.

## Before you commit

- `make build` is clean and `make test` is green (both languages, and the
  prose gate over the documentation).
- Regenerated `ts/dist/` and `ts/dist-test/` are staged with the source.
- `gofmt -l go` prints nothing; `cd go && go vet ./...` is clean.
- No `ts/test/_gen/` artifacts are staged.
- This file and `docs/` reflect any behavior or convention change.


## Release and publish

**Every release is tagged, and both artifacts release together.** The full
write-up, including the guards and the recovery table, is
[docs/how-to/release-and-tag.md](./docs/how-to/release-and-tag.md). The
essentials:

| artifact | version lives in | released by | tag |
| --- | --- | --- | --- |
| npm `@voxgig/model` | `ts/package.json` `"version"` | publishing to the registry | `v<version>` |
| Go `github.com/voxgig/model/go` | `go/model.go` `const VERSION` | **the tag itself** | `go/v<VERSION>` |

A Go module has no upload step: `proxy.golang.org` serves whatever a tag
points at, so **pushing the tag is the release**, and the proxy caches it
permanently — a wrong `go/vX.Y.Z` is fixed by bumping the patch, never by
moving the tag.

The two version series are **deliberately different numbers** (npm 10.x, Go
0.x). Parity means released together and kept in architectural step; matching
the numbers would put the module at v10, which a Go module must then carry in
its path (`github.com/voxgig/model/go/v10`), rewriting every consumer's
imports.

### Releasing

Bump in a normal reviewed PR, merge to `main`, then dispatch:

```sh
make publish              # both halves, at the versions on main
make publish GO=false     # npm only
make publish NPM=false    # Go module only
```

`make bump-go V=x.y.z` edits `go/model.go` and stops — commit it in the PR.
Nothing local commits or tags any more.

`publish.yml` runs two jobs: **publish** (`id-token: write`, `contents: read`
— runs `npm i`, build, tests) and **tag** (`contents: write` — runs git and
nothing else). They cannot be merged, because `checkout` persists its token
for the whole job and would hand repository write to every dependency
`postinstall`; and they cannot be split across files, because npm allows
exactly one publishing workflow filename and a ref pushed with `GITHUB_TOKEN`
starts no further run. Publish happens before tagging, so a tag only ever
exists for a release that reached the registry.

### Irreversible, so check before you fire

- **npm never allows republishing a version.** If a publish half-fails, bump
  and release again.
- **A Go tag is permanent.**
- Never run `npm run repo-publish` locally: it publishes over a token and
  bypasses OIDC entirely.
- `v10.1.0` and 10.0.0–10.0.2 went out untagged, before the tag job existed;
  the last `v*` tag is `v9.4.1`. See the doc's "Known gaps" for why tagging
  those retroactively is awkward.


## More documentation

- [docs/tutorial.md](./docs/tutorial.md) — learn the tool by building a model.
- [docs/how-to.md](./docs/how-to.md) — task recipes.
- [docs/reference.md](./docs/reference.md) — CLI, API, config, language.
- [docs/explanation.md](./docs/explanation.md) — architecture and design
  rationale (read before structural changes).

## Source code comments

Follow [COMMENT-POLICY.md](COMMENT-POLICY.md): comments are sparse and terse,
only for intricate or surprising code. Names carry intent; documents carry
requirements. Run `make comments comments-test` after editing source.

Durable implementation rationale is in [COMMENT-NOTES.md](COMMENT-NOTES.md).
