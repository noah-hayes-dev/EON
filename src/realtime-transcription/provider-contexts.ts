import type { EonConfig } from "../config/types.eon.js";
import type {
  RealtimeTranscriptionProviderConfig,
  RealtimeTranscriptionSessionCallbacks,
} from "./provider-types.js";

export type RealtimeTranscriptionProviderResolveConfigContext = {
  cfg: EonConfig;
  rawConfig: RealtimeTranscriptionProviderConfig;
};

export type RealtimeTranscriptionProviderConfiguredContext = {
  cfg?: EonConfig;
  providerConfig: RealtimeTranscriptionProviderConfig;
  /**
   * True when config or the request names this provider. Absent when the caller is
   * choosing among candidates. A provider can count a fallback credential source
   * only when named, so that source never changes what automatic selection picks.
   */
  selectedExplicitly?: boolean;
};

/** Inputs passed to a provider when creating a transcription session. */
export type RealtimeTranscriptionSessionCreateRequest = RealtimeTranscriptionSessionCallbacks & {
  cfg?: EonConfig;
  providerConfig: RealtimeTranscriptionProviderConfig;
};
