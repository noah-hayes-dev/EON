import { z } from "zod";
import type { LegacySessionStoreTarget } from "../config/sessions/legacy-store-inspection.js";
import type { EonConfig } from "../config/types.eon.js";
import { MigrationArtifactSchema } from "./session-sqlite-migration-artifact.js";

export const DeferredPluginSessionImportSchema = z.object({
  databaseIdentity: z.string(),
  superseded: z.literal("different-database").optional(),
  pluginIds: z.array(z.string()),
  sources: z.array(
    z.object({ path: z.string(), identity: MigrationArtifactSchema.shape.identity }),
  ),
  settledSources: z
    .array(
      z.object({
        path: z.string(),
        identity: MigrationArtifactSchema.shape.identity,
        reason: z.string(),
      }),
    )
    .optional(),
});
export type DeferredPluginSessionImport = z.infer<typeof DeferredPluginSessionImportSchema>;

export type SessionImportSource = {
  cfg: EonConfig;
  target: LegacySessionStoreTarget;
  sqlitePath: string;
  env: NodeJS.ProcessEnv;
};
