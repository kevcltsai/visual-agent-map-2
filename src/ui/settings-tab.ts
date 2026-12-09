import { App, Notice, Plugin, PluginSettingTab, Setting } from "obsidian";
import { withProvider, type PluginSettings } from "../features/agents/plugin-settings";
import type { ProviderRegistry } from "../features/agents/provider-registry";
import type { CliProviderKind } from "../features/agents/settings";

export interface SettingsHost {
  settings(): PluginSettings;
  save(next: PluginSettings): Promise<void>;
  readonly registry: ProviderRegistry;
}

/** AI-01: local CLI provider settings. Consent defaults to off; no API keys are stored. */
export class VamSettingsTab extends PluginSettingTab {
  constructor(app: App, plugin: Plugin, private readonly host: SettingsHost) { super(app, plugin); }

  display(): void {
    const el = this.containerEl;
    el.empty();
    const p = this.host.settings().provider;
    const patch = async (next: Parameters<typeof withProvider>[1]) => { await this.host.save(withProvider(this.host.settings(), next)); };
    new Setting(el).setName("Allow local AI CLI")
      .setDesc("VAM may launch the configured CLI (argv only, no shell). Off by default. API keys are never stored by VAM.")
      .addToggle(tg => tg.setValue(p.consent).onChange(async v => { await patch({ consent: v }); }));
    new Setting(el).setName("Provider")
      .addDropdown(dd => dd.addOption("claude", "Claude Code").addOption("codex", "Codex").setValue(p.kind)
        .onChange(async v => { await patch({ kind: v as CliProviderKind }); }));
    new Setting(el).setName("Command").setDesc("Executable name or absolute path. Unsafe values are rejected.")
      .addText(tx => tx.setValue(p.command).onChange(async v => { await patch({ command: v.trim() }); }));
    new Setting(el).setName("Model").setDesc("Optional; blank uses the CLI default.")
      .addText(tx => tx.setValue(p.model ?? "").onChange(async v => { await patch({ model: v.trim() || undefined }); }));
    new Setting(el).setName("Check provider")
      .addButton(b => b.setButtonText("Run health check").onClick(async () => {
        b.setDisabled(true);
        try { const r = await this.host.registry.health(); new Notice((r.ok ? "Provider OK: " : "Provider unavailable: ") + r.detail, 8000); }
        finally { b.setDisabled(false); }
      }));
  }
}
