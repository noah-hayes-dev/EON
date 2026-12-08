/** The plugin manifest filename, and the name an already-installed plugin may still use. */
import fs from "node:fs";
import path from "node:path";

/** Canonical plugin manifest filename inside plugin roots. */
export const PLUGIN_MANIFEST_FILENAME = "eon.plugin.json";

/**
 * The manifest filename this product used before the current one.
 *
 * A plugin installed or published under the old name is still loaded: the current name is probed
 * first, and the legacy name only when it is absent, so nothing is ever read from both.
 */
export const LEGACY_PLUGIN_MANIFEST_FILENAME = "openclaw.plugin.json";

/** Manifest filenames to probe inside a plugin root, current name first. */
export const PLUGIN_MANIFEST_FILENAMES = [
  PLUGIN_MANIFEST_FILENAME,
  LEGACY_PLUGIN_MANIFEST_FILENAME,
] as const;

/** Absolute path of the manifest inside `dir`, current name first, or null when neither exists. */
export function resolvePluginManifestPathSync(dir: string): string | null {
  for (const name of PLUGIN_MANIFEST_FILENAMES) {
    const candidate = path.join(dir, name);
    try {
      if (fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // Absent is the expected case for the legacy name.
    }
  }
  return null;
}

/** True when `dir` holds a plugin manifest under either name. */
export function hasPluginManifestFileSync(dir: string): boolean {
  return resolvePluginManifestPathSync(dir) !== null;
}
