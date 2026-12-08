import type { Insertable } from "kysely";
import type { DB as EonAgentKyselyDatabase } from "../state/eon-agent-db.generated.js";

export type MessageToolRunOutcomeInsert = Insertable<
  EonAgentKyselyDatabase["message_tool_run_outcomes"]
>;
