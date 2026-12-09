/**
 * DATA-03 workspace health report. Strictly read-only: it lists maps, broken note references,
 * backup inventory and maps that look like VAM maps but fail validation. It never writes,
 * deletes, renames or repairs anything; broken references are reported, not fixed.
 */
import { readLegacyMap } from "../adapters/legacy-map";
import type { CommandHost } from "../features/canvas/command-host";
import { compatibilityText } from "../features/i18n/compatibility";
import { backupTimestamp, type BackupEntry } from "./backup-browser";
import { listBackups } from "./backup";
import { reportBackups, suggestPrunable, type BackupReport } from "./backup-retention";
import { discoverMaps, type DiscoveredMap } from "./map-discovery";
import { isBackupPath } from "./rename-repair";

export interface WorkspaceFile { readonly path: string; read(): Promise<string>; }

export interface WorkspaceReport {
  maps: DiscoveredMap[];
  brokenRefs: { mapPath: string; nodeId: string; path: string }[];
  /** One entry per discovered map (maps without backups have count 0). */
  backups: BackupReport[];
  /** Older valid backups a user could remove by hand (suggestion only; never acted on). */
  prunable: string[];
  invalidMaps: { path: string; reason: string }[];
  /** Files that could not be read; reported so the report is never silently incomplete. */
  unreadable: string[];
}

const MAP_BLOCK = /^```agent-map[ \t]*\r?$/m;

export async function buildWorkspaceReport(files: readonly WorkspaceFile[], exists: (p: string) => boolean, keep = 5): Promise<WorkspaceReport> {
  const report: WorkspaceReport = { maps: [], brokenRefs: [], backups: [], prunable: [], invalidMaps: [], unreadable: [] };
  const byPath = new Map<string, WorkspaceFile>();
  for (const f of files) if (!byPath.has(f.path)) byPath.set(f.path, f);
  const allPaths = [...byPath.keys()].sort();
  const texts = new Map<string, string>();
  for (const path of allPaths) {
    if (isBackupPath(path) || !/\.md$/i.test(path)) continue;
    let text: string;
    try { text = await byPath.get(path)!.read(); } catch { report.unreadable.push(path); continue; }
    try {
      const { map } = readLegacyMap(text);
      texts.set(path, text);
      for (const node of map.nodes) {
        let ok = false;
        try { ok = exists(node.path); } catch { ok = false; }
        if (!ok) report.brokenRefs.push({ mapPath: path, nodeId: node.id, path: node.path });
      }
    } catch (error) {
      if (MAP_BLOCK.test(text)) report.invalidMaps.push({ path, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  report.maps = discoverMaps([...texts].map(([path, text]) => ({ path, text })));
  for (const map of report.maps) {
    const entries: (BackupEntry & { bytes?: number })[] = [];
    for (const path of listBackups(map.path, allPaths)) {
      const ts = backupTimestamp(path);
      if (!ts) continue;
      try {
        const text = await byPath.get(path)!.read();
        const doc = readLegacyMap(text);
        entries.push({ path, takenAt: ts.takenAt, sequence: ts.sequence, valid: true, nodeCount: doc.map.nodes.length, bytes: text.length });
      } catch (error) {
        entries.push({ path, takenAt: ts.takenAt, sequence: ts.sequence, valid: false, error: error instanceof Error ? error.message : String(error) });
      }
    }
    const backup = reportBackups(map.path, entries);
    report.backups.push(backup);
    report.prunable.push(...suggestPrunable(backup, entries, keep));
  }
  return report;
}

export const WORKSPACE_REPORT_COMMAND_ID = "workspace-report";

export interface WorkspaceReportDeps {
  files(): readonly WorkspaceFile[];
  exists(p: string): boolean;
  notify(m: string): void;
  locale?(): string;
}

/** Registers the read-only "workspace report" command. Failures are reported, never thrown. */
export function registerWorkspaceReport(host: CommandHost, deps: WorkspaceReportDeps, open: (r: WorkspaceReport) => void): void {
  const t = (key: string) => compatibilityText(deps.locale?.() ?? "en", key);
  host.addCommand({
    id: WORKSPACE_REPORT_COMMAND_ID,
    name: t("compatibility.report.command"),
    callback: () => {
      void (async () => {
        try {
          const report = await buildWorkspaceReport(deps.files(), deps.exists);
          if (report.maps.length === 0 && report.invalidMaps.length === 0) deps.notify(t("compatibility.map.none"));
          else open(report);
        } catch {
          deps.notify(t("compatibility.report.failed"));
        }
      })();
    },
  });
}
