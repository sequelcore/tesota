import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "vitest";

/**
 * Remove a folder a test made, with everything in it.
 *
 * On Windows a delete fails while another process briefly holds a handle in
 * the folder, such as a stopped process whose termination has not completed,
 * or possibly a virus scanner or the search indexer reading a file the test
 * just wrote. `rm` from `node:fs/promises` retries EBUSY, EMFILE, ENFILE,
 * ENOTEMPTY and EPERM, waiting `retryDelay` longer on each try. `rmSync`
 * never retries the access denied such a handle causes, whatever
 * `maxRetries` says, so tests don't use it for folders. Ten retries wait up
 * to 5.5 s per entry, within the hook time limit in `vitest.config.ts`; a
 * folder still held after that fails the test, as a process the test left
 * running should.
 */
export async function removeFolder(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

/**
 * A new empty folder in the system's temporary folder, its name starting
 * with `prefix`, removed once the current test has finished: after every
 * `afterEach`, so a hook that stops what the test started runs first.
 */
export function temporaryFolder(prefix: string): string {
  const path = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => removeFolder(path));
  return path;
}
