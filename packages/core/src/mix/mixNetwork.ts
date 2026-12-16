import type { MixNetwork } from "@agent-workbench/protocol";

const proxyNames = ["http_proxy", "https_proxy", "all_proxy", "no_proxy"] as const;
export const mixProxyKeys = proxyNames.flatMap(key => [key, key.toUpperCase()]);

export function hasProxy(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.https_proxy || env.HTTPS_PROXY || env.all_proxy || env.ALL_PROXY || env.http_proxy || env.HTTP_PROXY);
}

const proxyNameSet = new Set<string>(proxyNames);

// Only the child receives the network settings. No proxy values go in room
// state, CLI arguments, prompts or diagnostics.
export function mixEnvironment(network: MixNetwork = "auto", saved?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    const lower = key.toLowerCase();
    if (lower === "agent_workbench_token" || lower === "codex_thread_id") {
      delete env[key];
    } else if (network === "direct" && proxyNameSet.has(lower)) {
      delete env[key];
    }
  }
  if (network === "direct") {
    return env;
  }
  for (const key of proxyNames) {
    const upper = key.toUpperCase();
    const value = saved?.[key] || saved?.[upper];
    if (value) env[key] = env[upper] = value;
  }
  const available = hasProxy(env);
  if (!available && network === "proxy") {
    throw new Error("No proxy is configured. Restart AW from a shell with a proxy or choose Auto or Direct.");
  }
  if (available) {
    const bypass = new Set((env.no_proxy || env.NO_PROXY || "").split(",").map(value => value.trim()).filter(Boolean));
    for (const local of ["localhost", "127.0.0.1", "::1"]) bypass.add(local);
    env.no_proxy = env.NO_PROXY = [...bypass].join(",");
  }
  return env;
}
