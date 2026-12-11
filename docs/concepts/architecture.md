# Architecture

Tesota is one command, `tesota verify`. It reads what differs between the
checkout and a base commit, runs the checks that apply to the change, and
writes a receipt. It doesn't write code, call a model or hold sign-ins:
the agent or person who made the change stays outside it, and every
verdict comes from a test, a proof or a model checker.

## Parts

| Module | Source | Responsibility |
| --- | --- | --- |
| Command | `src/cli.ts` | The `tesota` command: `verify`, `hook`, the version and help |
| Hooks | `src/hooks/` | The Claude Code hook that runs `tesota verify` when the agent stops |
| Verify | `src/verify/` | `tesota verify`'s options and exit codes, and settlement, which runs every check in order into one receipt |
| Receipt | `src/receipt/` | The receipt's records and standing, as Markdown or an in-toto Statement |
| Checks | `src/checks/` | `suites`: project checks and exercise; `proofs`: LemmaScript, contract strength and coverage; `models`: TLC; `weakening`: weakening flags |
| Change | `src/change/` | What changed: the diff, its lines, its files and their language |
| Evidence | `src/evidence/` | The record each verifier run leaves, and how a proof ended |
| Library | `src/lib/` | Processes, JSON, operations and whether Tesota runs as a binary |

Each module imports only from the modules below it in this table, and a
check may import another check. Each proved rule lives in the module that
uses it. `bun run lint` fails on an import that goes up.

```mermaid
flowchart LR
  change["Checkout against --base"] --> settle["Settlement"]
  subgraph checks["Checks, in order"]
    proofs["Proofs: LemmaScript, Dafny"] --> tests["Tests: your project's commands"] --> strength["Contract strength"] --> models["Design models: TLC"]
  end
  settle --> checks
  checks --> receipt["Receipt"]
  receipt --> markdown["Markdown"]
  receipt --> statement["in-toto Statement"]
```

Tesota runs on [Bun](https://bun.sh) and ships as one binary per platform
that embeds LemmaScript, tla-ts, the TypeScript parser and tree-sitter.
Dafny, Quint and Java come from the machine; your tests run with your
project's own tools. Tesota provides no sandbox: project commands run with
your permissions.

## Integration

An agent or a CI job calls `tesota verify` and reads its exit code and
receipt. The receipt's format is [Receipt v4](../receipt-v4.md); the files
Tesota reads are in [Configuration](../reference/configuration.md), and
the source layout is in [Development](../development.md).
