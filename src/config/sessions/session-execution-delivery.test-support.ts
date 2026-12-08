import type {
  AgentDatabaseExecutionScope,
  EonAgentDatabaseExecution,
} from "../../state/eon-agent-execution-contract.js";

type ExecutionModule = typeof import("../../state/eon-agent-execution.js");

/** Keep native execution real while each fixture owns its delivery hooks. */
export function decorateSessionExecutionCaptures(
  actual: ExecutionModule,
  decorateWorker: (worker: AgentDatabaseExecutionScope) => AgentDatabaseExecutionScope,
  release?: (owner: EonAgentDatabaseExecution) => Promise<void>,
): Pick<
  ExecutionModule,
  "captureEonAgentDatabaseExecution" | "captureEonAgentDatabaseExecutionAsync"
> {
  const decorate = <Execution extends EonAgentDatabaseExecution>(
    owner: Execution,
  ): Execution => ({
    ...owner,
    get fileIdentity() {
      return owner.fileIdentity;
    },
    runExisting: (source, operation, options) =>
      owner.runExisting(source, (worker) => operation(decorateWorker(worker)), options),
    ...(release ? { release: () => release(owner) } : {}),
  });
  return {
    captureEonAgentDatabaseExecution: (
      ...args: Parameters<typeof actual.captureEonAgentDatabaseExecution>
    ) => decorate(actual.captureEonAgentDatabaseExecution(...args)),
    captureEonAgentDatabaseExecutionAsync: async (
      ...args: Parameters<typeof actual.captureEonAgentDatabaseExecutionAsync>
    ) => decorate(await actual.captureEonAgentDatabaseExecutionAsync(...args)),
  };
}
