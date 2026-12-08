import type { Selectable } from "kysely";
import type { DB as EonStateKyselyDatabase } from "../../../state/eon-state-db.generated.js";

export type SubagentRunSqliteRow = Selectable<EonStateKyselyDatabase["subagent_runs"]>;
