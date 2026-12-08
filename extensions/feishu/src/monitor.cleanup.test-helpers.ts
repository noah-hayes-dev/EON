import { closeEonStateDatabaseForTest } from "openclaw/plugin-sdk/channel-ingress-test-runtime";
import { closeEonStateDatabaseAsync } from "openclaw/plugin-sdk/sqlite-runtime-testing";
import { botOpenIds } from "./monitor.state.js";

export async function cleanupFeishuMonitorStateForTests(): Promise<void> {
  botOpenIds.clear();
  await closeEonStateDatabaseAsync();
  closeEonStateDatabaseForTest();
}
