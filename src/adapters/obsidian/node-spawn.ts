import type { ChildLike, SpawnLike } from "../../features/agents/managed-runner";

/** Shape of the subset of `child_process` we use. */
export interface ChildProcessModule {
  spawn(cmd: string, args: readonly string[], opts: { shell: false; stdio: "pipe"; windowsHide: true }): ChildLike;
}

/** Resolves Node's child_process lazily at call time (Obsidian desktop exposes `require`). */
function defaultLoader(): ChildProcessModule {
  const req = (globalThis as { require?: (id: string) => unknown }).require;
  if (typeof req !== "function") throw new Error("Local CLI providers need Obsidian desktop");
  return req("child_process") as ChildProcessModule;
}

/**
 * The only place child_process is touched. argv-only: never `shell: true`.
 * The module is loaded on first spawn, so nothing is loaded before the user consents.
 */
export function createNodeSpawn(load: () => ChildProcessModule = defaultLoader): SpawnLike {
  let cp: ChildProcessModule | null = null;
  return (cmd, args) => {
    cp ??= load();
    return cp.spawn(cmd, [...args], { shell: false, stdio: "pipe", windowsHide: true });
  };
}
