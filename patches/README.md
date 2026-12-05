# Dependency patches

Bun applies each pinned patch during installation. Both matter only in a
compiled binary, which runs LemmaScript and tla-ts as its own `__lsc` and
`__tla-ts` commands.

- `lemmascript@0.6.18.patch` imports the CLI's package version as JSON.
  Upstream gap: `tools/dist/lsc.js` reads its version through
  `new URL("../../package.json", import.meta.url)`, a disk path outside Bun's
  embedded filesystem, so the compiled verifier's `info --typed` cannot read
  it. Extraction, configuration and verification remain owned by LemmaScript.
  Remove this patch when a LemmaScript release imports its version without
  that disk path.
- `tla-ts@0.0.11.patch` adds `./run` to the package's `exports`.
  Upstream gap: tla-ts ships its command runner as `dist/run.js` but doesn't
  export it, and `src/cli.ts` imports `tla-ts/run` so a binary can run tla-ts
  as `tesota __tla-ts`. Remove this patch when a tla-ts release exports its
  command runner.

Their MIT notices are retained in `NOTICE`.
