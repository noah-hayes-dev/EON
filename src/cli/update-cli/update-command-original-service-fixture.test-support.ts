import type { Mock } from "vitest";
import type { GatewayServiceState } from "../../daemon/service.js";
import type { EonTestState } from "../../test-utils/eon-test-state.js";
import type { PreManagedServiceStop } from "./update-command-service-context-types.js";

export type OriginalServiceFixture = {
  state: EonTestState;
  rootA: string;
  rootB: string;
  serviceNodeRunner: string;
  before: PreManagedServiceStop;
  serviceState: GatewayServiceState;
  mocks: {
    capability: Mock;
    nativeRestart: Mock;
    nativeInstall: Mock;
    restart: Mock;
    health: Mock;
    readiness: Mock;
  };
};
