import type { EonPluginApi } from "./plugin-api.types.js";
import type { EonPluginConfigSchema } from "./plugin-config-schema.types.js";
import type { PluginKind } from "./plugin-kind.types.js";
import type {
  EonPluginReloadRegistration,
  EonPluginSecurityAuditCollector,
} from "./plugin-registration.types.js";
import type { EonPluginNodeHostCommand } from "./types.node-host.js";

/** Module-level plugin definition loaded from a native plugin entry file. */
export type EonPluginDefinition = {
  id?: string;
  name?: string;
  description?: string;
  version?: string;
  /**
   * @deprecated Declare exclusive plugin kind in `eon.plugin.json` via
   * manifest `kind`. Runtime-exported `kind` is kept as a compatibility
   * fallback for older plugins and may require loading plugin runtime on
   * metadata-only command paths.
   */
  kind?: PluginKind | PluginKind[];
  configSchema?: EonPluginConfigSchema;
  reload?: EonPluginReloadRegistration;
  nodeHostCommands?: EonPluginNodeHostCommand[];
  securityAuditCollectors?: EonPluginSecurityAuditCollector[];
  register?: (api: EonPluginApi) => void;
};

export type EonPluginModule = EonPluginDefinition | ((api: EonPluginApi) => void);
