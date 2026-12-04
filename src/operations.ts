/**
 * Verification's operations: each proof, project command, test run on the
 * base, mutation, comparison, model run and receipt assembly, recorded by the
 * code that runs it as it starts and as it ends. Nothing is inferred from
 * timings or output. Operations describe what ran; they never decide a verdict.
 */
export type OperationMethod = "proof" | "command" | "base_command" | "exercise" | "source_exercise" | "base_control" | "mutation" | "model_main"
  | "model_fault" | "model_replay" | "receipt";

/**
 * How an operation ended. A verifier's outcome is its own; `done` ends work
 * that gives an opinion or an assembly, never a verdict; `interrupted` is an
 * end nothing reported; `not_started` was planned and never began.
 */
export type OperationResult = "passed" | "failed" | "vacuous" | "timed_out" | "cancelled" | "not_started" | "done" | "interrupted";

/** What one operation is, before it runs. */
export interface OperationSpec {
  readonly method: OperationMethod;
  /** The repository folder it runs in, `""` for the folder Tesota runs in. */
  readonly unit: string;
  /** The exact command launched or the exact file, contract or model it works on. */
  readonly target: string;
  /** The operation it belongs to, such as the model run a planted fault follows. */
  readonly parent?: string;
}

export interface Operation extends OperationSpec {
  readonly id: string;
  readonly state: "planned" | "running" | "ended";
  /** Milliseconds on the monotonic clock; absent until it starts. */
  readonly startedAt?: number;
  readonly endedAt?: number;
  readonly durationMs?: number;
  readonly result?: OperationResult;
}

/** What a runner reports to: a tracker, or nothing. */
export interface OperationSink {
  /** Announces work that is to run, so a stop can mark it as not started. Returns its id. */
  plan(spec: OperationSpec): string;
  /** Runs `work` between a start and an end; `resultOf` gives the end from the work's value. A throw ends it as interrupted. */
  run<T>(spec: OperationSpec, work: () => Promise<T>, resultOf: (value: T) => OperationResult, planned?: string): Promise<T>;
  /** The same sink for work in another repository folder. */
  forUnit(unit: string): OperationSink;
}

/** The sink for code that runs with no one watching, such as a tool call. */
export const noOperations: OperationSink = {
  plan: () => "",
  run: (_spec, work) => work(),
  forUnit: () => noOperations,
};

/** What each method ran, as a stopped receipt names it. */
const ran: Readonly<Record<OperationMethod, string>> = {
  proof: "Proof", command: "Project check", base_command: "Project check on the base", exercise: "Base run with the test", base_control: "Base run without the test",
  source_exercise: "Source counterfactual", mutation: "Contract strength", model_main: "Model", model_fault: "Model with planted fault",
  model_replay: "Model replay", receipt: "Receipt",
};

/** Elapsed milliseconds as `m:ss`. */
export function clock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * The operations of one verification, in the order they were planned or
 * started, so a stop can name what it cut short.
 */
export class Operations implements OperationSink {
  readonly #now: () => number;
  #sequence = 0;
  #all: Operation[] = [];

  constructor(now: () => number = () => performance.now()) { this.#now = now; }

  operations(): readonly Operation[] { return this.#all; }

  /**
   * What a stop cut short, named as the receipt names it: work that began
   * and ended with no result of its own, and work planned that never began.
   */
  unfinished(): { readonly interrupted: readonly string[]; readonly notStarted: readonly string[] } {
    const name = (op: Operation): string => `${ran[op.method].toLowerCase()} ${op.unit === "" ? "" : `${op.unit}: `}${op.target}`;
    return { interrupted: this.#all.filter((op) => op.state === "running" || op.result === "cancelled" || op.result === "interrupted").map(name),
      notStarted: this.#all.filter((op) => op.state === "planned").map(name) };
  }

  plan(spec: OperationSpec): string {
    const id = String(this.#sequence += 1);
    this.#all.push({ ...spec, id, state: "planned" });
    return id;
  }

  /** Begins `spec`, or the operation planned as `planned`; returns its id. */
  start(spec: OperationSpec, planned?: string): string {
    const id = planned ?? this.plan(spec);
    const at = this.#now();
    this.#all = this.#all.map((op) => op.id === id ? { ...op, state: "running", startedAt: at } : op);
    return id;
  }

  end(id: string, result: OperationResult): void {
    const at = this.#now();
    this.#all = this.#all.map((op) => op.id === id && op.state === "running"
      ? { ...op, state: "ended", endedAt: at, durationMs: at - (op.startedAt ?? at), result } : op);
  }

  async run<T>(spec: OperationSpec, work: () => Promise<T>, resultOf: (value: T) => OperationResult, planned?: string): Promise<T> {
    const id = this.start(spec, planned);
    try {
      const value = await work();
      this.end(id, resultOf(value));
      return value;
    } catch (error) {
      this.end(id, "interrupted");
      throw error;
    }
  }

  forUnit(unit: string): OperationSink {
    return {
      plan: (spec) => this.plan({ ...spec, unit }),
      run: (spec, work, resultOf, planned) => this.run({ ...spec, unit }, work, resultOf, planned),
      forUnit: (other) => this.forUnit(other),
    };
  }
}
