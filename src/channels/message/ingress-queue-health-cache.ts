import { resolveGlobalMap } from "../../shared/global-singleton.js";
import {
  registerEonStateDatabaseAsyncResource,
  registerEonStatePathCacheInvalidation,
} from "../../state/eon-state-db-cache.js";
import type { EonStateWorkerContext } from "../../state/eon-state-worker-context.types.js";
import type {
  ChannelIngressFailedHealth,
  ChannelIngressPressureSnapshot,
} from "./ingress-queue-read-contract.js";

type HealthCache = {
  path: string;
  failed?: ChannelIngressFailedHealth[];
  pressure?: ChannelIngressPressureSnapshot & { readAtMs: number };
};

const caches = resolveGlobalMap<string, HealthCache>(
  Symbol.for("openclaw.channelIngressHealth"),
  "close-and-restart",
);

registerEonStateDatabaseAsyncResource({
  async close() {
    caches.clear();
  },
});

registerEonStatePathCacheInvalidation(caches);

export function channelIngressHealthCache(context: EonStateWorkerContext): HealthCache {
  const { coordinationKey, identity } = context.admission;
  let cache = caches.get(coordinationKey);
  if (!cache) {
    cache = { path: identity.canonicalPath };
    caches.set(coordinationKey, cache);
  }
  return cache;
}

/** A settling queue mutation retires even a snapshot whose read is still in flight. */
export function invalidateChannelIngressHealth(context: EonStateWorkerContext): void {
  caches.delete(context.admission.coordinationKey);
}
