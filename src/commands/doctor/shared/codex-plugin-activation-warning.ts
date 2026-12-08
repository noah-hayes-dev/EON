import type { EonConfig } from "../../../config/types.eon.js";
import { isNativeSessionCatalogOptOutOnly } from "../../../plugins/native-session-catalog-config.js";

/** Historical auto-enable writes cannot be distinguished from explicit plugin selection. */
export function collectCodexPluginActivationWarnings(config: EonConfig): string[] {
  const entry = config.plugins?.entries?.codex;
  const allow = config.plugins?.allow;
  if (
    entry?.enabled !== true ||
    Object.keys(entry).length !== 2 ||
    !isNativeSessionCatalogOptOutOnly("codex", { config: entry.config }) ||
    (allow && allow.length > 0 && !allow.includes("codex"))
  ) {
    return [];
  }
  return [
    'plugins.entries.codex contains only enabled=true and the session catalog privacy opt-out. This may be left over from machine auto-enablement in EON 2026.9.3/2026.9.4; Doctor cannot determine whether you enabled it intentionally. If you did not enable Codex, set plugins.entries.codex.enabled=false and remove "codex" from plugins.allow if present. No automatic repair was applied to this selection.',
  ];
}
