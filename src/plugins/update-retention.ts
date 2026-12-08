import type { PackageManifest } from "./manifest.js";
import { validateEonPackageInstallCompatibility } from "./package-compat.js";
import { hasRunnableInstalledNpmPayload } from "./update-config.js";

export async function canRetainInstalledNpmPayload(params: {
  currentHostVersion: string;
  pluginId: string;
  installPath: string;
  manifest: PackageManifest | undefined;
}): Promise<boolean> {
  // Existing installations may declare historical bare host floors.
  if (
    validateEonPackageInstallCompatibility({
      currentHostVersion: params.currentHostVersion,
      pluginId: params.pluginId,
      packageMetadata: params.manifest?.openclaw,
      allowLegacyBareSemver: true,
    }) !== null
  ) {
    return false;
  }
  try {
    return await hasRunnableInstalledNpmPayload(params);
  } catch {
    // Damaged or unreadable payloads do not qualify for retention.
    return false;
  }
}
