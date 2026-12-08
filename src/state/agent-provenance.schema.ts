import { createEonStateSchemaEnsurer } from "./eon-state-feature-schema-ensure.js";

export const ensureAgentProvenanceSchema = createEonStateSchemaEnsurer({
  table: "agent_provenance",
  operationLabel: "agent-provenance.schema.ensure",
});
