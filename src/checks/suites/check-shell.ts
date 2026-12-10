import { existsSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";

/** The program `name` in a folder on the PATH: `name.exe` on Windows; none when no folder holds it. */
function onPath(name: string): string | undefined {
  const file = process.platform === "win32" ? `${name}.exe` : name;
  return (process.env["PATH"] ?? "").split(delimiter).filter((folder) => folder !== "").map((folder) => join(folder, file)).find(existsSync);
}

/**
 * Git for Windows' bash, in the installation of the `git` on the PATH,
 * which may be `…\Git\cmd\git.exe`, or `…\Git\mingw64\bin\git.exe`
 * from Git's own bash: never a `bash` found on the PATH alone, which on
 * Windows may be WSL's.
 */
function gitBash(): string | undefined {
  const git = onPath("git");
  if (git === undefined) return undefined;
  const installs = [dirname(dirname(git)), dirname(dirname(dirname(git)))];
  return installs.flatMap((install) => [join(install, "bin", "bash.exe"), join(install, "usr", "bin", "bash.exe")]).find(existsSync);
}

/**
 * The shell project checks run in, and the arguments before the command.
 * Checks are written for a POSIX shell (`inFolder`), so on Windows they run
 * in Git's bash; without it, in PowerShell 7 when installed, otherwise
 * Windows PowerShell. Elsewhere bash, or POSIX sh where there is no bash.
 */
export function checkShell(): { shell: string; args: string[] } {
  if (process.platform !== "win32") return { shell: onPath("bash") ?? onPath("sh") ?? "/bin/sh", args: ["-c"] };
  const bash = gitBash();
  if (bash !== undefined) return { shell: bash, args: ["-c"] };
  const powershell = onPath("pwsh") ?? join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return { shell: powershell, args: ["-NoProfile", "-NonInteractive", "-Command"] };
}
