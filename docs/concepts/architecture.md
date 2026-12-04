# Architecture

Tesota is one command, `tesota verify`, that any agent, script or CI job
can run. It reads a Git checkout, runs the checks that apply to what
differs from a base commit, and writes a receipt. It doesn't run an agent
or call a model, and it holds no sign-in. The only files it writes in
your checkout are the Dafny proofs LemmaScript regenerates beside their
sources.

## Parts

| Part | Source | Responsibility |
| --- | --- | --- |
| Command | `src/cli.ts`, `src/verify.ts` | Arguments, exit codes, the Markdown receipt or the in-toto Statement |
| Settling | `src/settle.ts` | Reads the change, runs each check once in order, and builds the receipt; a stop interrupts the running check and records what the checkout holds |
| Checks | `src/test-rung.ts`, `src/proof-*.ts`, `src/model-check.ts`, `src/verification-changes.ts` | Project commands and test exercise, proofs and contract strength, design models, weakening flags |
| Receipt | `src/receipt.ts`, `src/pull-request-receipt.ts` | Standing, findings and the text a reviewer reads |
| Proved rules | `src/verification/*-rule.ts` | The pure decisions above, proved with Dafny ([Proved rules](../reference/proved-rules.md)) |

```mermaid
flowchart LR
  caller["Your agent, a script or CI"] -- "tesota verify --base <rev>" --> settle
  subgraph tesota["tesota"]
    settle["Settling"] --> proofs["Proofs: LemmaScript, Dafny"]
    settle --> tests["Tests: your project's commands"]
    settle --> models["Design models: TLC"]
    settle --> receipt["Receipt"]
  end
  receipt -- "Markdown or in-toto Statement, and an exit code" --> caller
```

## Verifiers are called, not copied

LemmaScript and [tla-ts](https://github.com/aidenybai/tla-ts) are pinned
dependencies, embedded in the binary and run as its own `__lsc` and
`__tla-ts` commands. Dafny, Quint and Java are found on the machine;
without one, its checks are reported as not run. Tests run with your
project's own tools. Tesota owns which checks apply to a change, the
weakening checks and the receipt.

## Processes

Every check runs in a process of its own. A stop, or a time limit,
stops the process and every process it started, and waits for them
before the receipt is written, so no check runs after Tesota reports.
`src/process.ts` owns that, written with [Effect](https://effect.website).

See [How verification works](verification.md) for the checks and standing,
and [Development](../development.md) for the source layout.
