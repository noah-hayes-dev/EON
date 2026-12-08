import type { EonConfig } from "../../config/types.eon.js";
import type { OAuthRefreshCohort } from "./oauth-refresh-queue.js";
import type { PersonalAuthProfileStore } from "./personal-store.js";
import type { OAuthCredential } from "./types.js";

export type OAuthRefreshParams = {
  cohort: OAuthRefreshCohort;
  personalStore?: PersonalAuthProfileStore;
  profileId: string;
  provider: string;
  agentDir?: string;
  cfg?: EonConfig;
  signal?: AbortSignal;
  forceRefresh?: boolean;
  attemptedCredential: OAuthCredential;
  attemptedCredentials?: OAuthCredential[];
  bootstrapCredential?: OAuthCredential | null;
  bootstrapBaseCredential?: OAuthCredential;
  validateCredential?: (credential: OAuthCredential) => void;
  assertRefreshAdmission?: () => void;
};
