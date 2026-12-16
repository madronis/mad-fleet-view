import type { SessionLaunch } from "@agent-workbench/protocol";
import { stat } from "node:fs/promises";
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { sanitizedChildEnv, stripWorkbenchToken } from "@agent-workbench/core";

const daemonStarts = new Map<string, Promise<void>>();
const historyCompatibility = new Map<string, Promise<boolean>>();

function needsHistoryCompatibility(): Promise<boolean> {
  const command = process.env.CODEX_CLI_COMMAND ?? "codex";
  let result = historyCompatibility.get(command);
  if (!result) {
    result = promisify(execFile)(command, ["--version"], { env: sanitizedChildEnv(), timeout: 5000, maxBuffer: 4096 })
      .then(({ stdout }) => /^codex-cli 0\.174\.0\s*$/m.test(stdout), () => false);
    historyCompatibility.set(command, result);
  }
  return result;
}

async function hasSocket(path: string): Promise<boolean> {
  try { return (await stat(path)).isSocket(); } catch { return false; }
}

export async function codexResumeArgs(cwd: string, sessionId: string, codexHome = process.env.CODEX_HOME || join(homedir(), ".codex"),
  uiSocket?: (upstream: string) => Promise<string>, options?: { launch: SessionLaunch; env: NodeJS.ProcessEnv }): Promise<string[]> {
  const launch = options?.launch;
  const resume = ["resume"];
  const session = [...(launch?.model ? ["--model", launch.model] : []), "--cd", cwd, sessionId];
  const ui = ["-c", "tui.fullscreen_transcript=true", "-c", "tui.collapse_turn_details=true", "-c", 'tui.alternate_screen="always"'];
  // A running shared daemon cannot inherit this client's explicit proxy choice.
  if (launch && launch.network !== "auto") return ["--no-daemon", ...resume, ...ui, ...session];
  const socket = join(codexHome, "app-server-control", "app-server-control.sock");
  if (!await hasSocket(socket)) {
    // Start the normal shared service before applying client-only preferences.
    // Otherwise -c can make Codex start a private backend competing for a thread.
    const command = process.env.CODEX_CLI_COMMAND ?? "codex";
    const key = `${command}\0${codexHome}`;
    let pending = daemonStarts.get(key);
    if (!pending) {
      const childEnv = options?.env ? stripWorkbenchToken(options.env) : sanitizedChildEnv();
      pending = promisify(execFile)(command, ["app-server", "daemon", "start"], {
        timeout: 15_000, maxBuffer: 1024 * 1024, env: { ...childEnv, CODEX_HOME: codexHome },
      }).then(() => undefined, () => undefined).finally(() => {
        if (daemonStarts.get(key) === pending) daemonStarts.delete(key);
      });
      daemonStarts.set(key, pending);
    }
    await pending;
  }
  if (await hasSocket(socket)) {
    const remote = uiSocket && await needsHistoryCompatibility() ? await uiSocket(socket) : socket;
    return ["--remote", `unix://${remote}`, ...resume, ...ui, ...session];
  }
  // Older CLIs without a managed daemon retain their own UI defaults. Never
  // disable the alternate screen: Codex needs it for native history disclosure.
  return [...resume, ...session];
}
