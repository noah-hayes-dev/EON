import { createSqliteWorkerWriteAdmission } from "../../infra/sqlite-worker-store.js";
import type { EonStateWorkerContext } from "../../state/eon-state-worker-context.types.js";

export function secretStoreWriteAdmission(
  context: EonStateWorkerContext,
  assertCallerCurrent?: () => void,
) {
  const assertCurrent = () => {
    context.admission.assertCurrent();
    assertCallerCurrent?.();
  };
  return {
    assertCurrent,
    createAdmission: createSqliteWorkerWriteAdmission(assertCurrent, [
      context.admission.databasePath,
    ]),
  };
}
