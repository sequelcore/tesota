# Architecture

Tesota is one command, `tesota verify`. It reads what differs between the
checkout and a base commit, runs the checks that apply to the change, and
writes a receipt. It doesn't write code, call a model or hold sign-ins:
the agent or person who made the change stays outside it, and every
verdict comes from a test, a proof or a model checker.

## Parts

| Part | Source | Responsibility |
| --- | --- | --- |
| Command | `src/cli.ts`, `src/verify.ts` | Options, exit codes, and the receipt as Markdown or an in-toto Statement |
| Settlement | `src/settle.ts` | Reads the change and runs every check in order into one receipt |
| Checks | `src/` | Proofs, project checks and exercise, contract strength, design models, weakening flags and coverage |
| Proved rules | `src/verification/` | The pure decisions verification relies on, proved with Dafny |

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
receipt. The receipt's format is [Receipt v3](../receipt-v3.md); the files
Tesota reads are in [Configuration](../reference/configuration.md), and
the source layout is in [Development](../development.md).
