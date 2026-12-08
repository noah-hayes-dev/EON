import { vi } from "vitest";
import * as existingWrites from "../../state/eon-state-db-existing-write.js";

export function beforeIntentWriteAdmission(operation: () => void) {
  const write = existingWrites.runExistingEonStateWriteTransaction;
  vi.spyOn(existingWrites, "runExistingEonStateWriteTransaction").mockImplementation(
    (mutate, options, contract) => {
      if (contract.operationLabel === "gateway.restart-intent.write") {
        operation();
      }
      return write(mutate, options, contract);
    },
  );
}
