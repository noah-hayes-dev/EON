import type { EonConfig } from "../../config/types.js";

export type DirectoryConfigParams = {
  cfg: EonConfig;
  accountId?: string | null;
  query?: string | null;
  limit?: number | null;
};
