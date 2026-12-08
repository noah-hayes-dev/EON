import { normalizeLowercaseStringOrEmpty } from "@openclaw/normalization-core/string-coerce";
import {
  classifySilentReplyConversationType,
  resolveSilentReplyPolicyFromPolicies,
  type SilentReplyConversationType,
  type SilentReplyPolicy,
} from "../shared/silent-reply-policy.js";
import type { EonConfig } from "./types.eon.js";

/** Resolves the effective silent-reply settings for a routed conversation. */
export function resolveSilentReplySettings(params: {
  cfg?: EonConfig;
  sessionKey?: string;
  surface?: string;
  conversationType?: SilentReplyConversationType;
}): {
  policy: SilentReplyPolicy;
} {
  const conversationType = classifySilentReplyConversationType(params);
  const normalizedSurface = normalizeLowercaseStringOrEmpty(params.surface);
  // Surfaces are stored under normalized ids; keep explicit conversationType untouched.
  const surface = normalizedSurface ? params.cfg?.surfaces?.[normalizedSurface] : undefined;
  return {
    policy: resolveSilentReplyPolicyFromPolicies({
      conversationType,
      defaultPolicy: params.cfg?.agents?.defaults?.silentReply,
      surfacePolicy: surface?.silentReply,
    }),
  };
}
