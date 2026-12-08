import { vi } from "vitest";
import * as stateWorker from "../../state/eon-state-worker-store.js";
import type { DomainScope } from "../../state/eon-state-worker-store.types.js";

type OperationOptions = Parameters<typeof stateWorker.runEonStateWorkerOperation>[2];

export function interceptWorktreeWorkerOperation(
  intercept: (execute: DomainScope["execute"]) => DomainScope["execute"],
  configure?: (options: OperationOptions) => OperationOptions,
) {
  const run = stateWorker.runEonStateWorkerOperation;
  return vi
    .spyOn(stateWorker, "runEonStateWorkerOperation")
    .mockImplementation((context, operation, options) =>
      run(
        context,
        (scope) => operation({ execute: intercept(scope.execute.bind(scope)) }),
        configure ? configure(options) : options,
      ),
    );
}
