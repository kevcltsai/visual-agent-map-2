import type { CommandHost } from "../canvas/command-host";
import type { ResearchDeps } from "./research-command";
import { createIssueTreeSession, issueTreeTranslate, type IssueLocale, type IssueTreeSession } from "./issue-tree";

export const ISSUE_TREE_COMMAND_ID = "build-issue-tree";

/** Registers "Build issue tree". Inert (notice only) without a map, a selected root or a provider. */
export function registerIssueTreeCommand(host: CommandHost, deps: ResearchDeps & { locale?: IssueLocale }, pickRoot: () => string | null,
  open: (s: IssueTreeSession) => void): void {
  host.addCommand({
    id: ISSUE_TREE_COMMAND_ID,
    name: issueTreeTranslate(deps.locale ?? "en")("commandName"),
    callback: () => {
      if (!deps.access.doc() || !deps.access.controller()) { deps.access.notify(deps.t("noMap")); return; }
      const rootId = pickRoot();
      if (!rootId) { deps.access.notify(deps.t("noSelection")); return; }
      if (!deps.provider()) { deps.access.notify(deps.t("noProvider")); return; }
      const session = createIssueTreeSession({ ...deps, rootId });
      open(session);
      void session.generate();
    },
  });
}
