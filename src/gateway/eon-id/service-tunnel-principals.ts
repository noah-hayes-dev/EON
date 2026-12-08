import { isIrohEndpointKey } from "../../../packages/eon-id-protocol/src/index.js";
import type { EonIdAuthority } from "./authority.js";
import {
  clawOriginOfRecord,
  setEonIdClawOriginResolver,
  setEonIdLinkOriginResolver,
} from "./claw-origin.js";
import { setEonIdOwnerAccountResolver } from "./owner-account.js";
import type { PublishOutcome } from "./publisher.js";
import type { EonIdStatus } from "./service-status.js";
import {
  setEonIdTunnelPrincipalLookup,
  setEonIdMemberAccountLookup,
  setEonIdNodeDescriptionLookup,
  setEonIdTunnelActivityRecorder,
  setEonIdTunnelPrincipalResolver,
} from "./tunnel-principal.js";

const LINK_REFUSALS = new Set(["binding_superseded", "keys_missing", "key_mismatch"]);

/** Publishes local device authority independently of relay or Discovery availability. */
export function createTunnelPrincipalPublisher(params: {
  authority: () => Promise<EonIdAuthority>;
  current: () => EonIdAuthority | undefined;
  enabled: () => boolean;
  /** The service's current status; links need remote access on. */
  status: () => EonIdStatus;
  warn: (message: string) => void;
}) {
  // Known from Discovery or the key file: stays until a publication succeeds again.
  let linkRefused = false;
  const serving = () => {
    const status = params.status();
    return (
      !linkRefused &&
      status.state === "on" &&
      status.tunnel.state !== "stopped" &&
      status.tunnel.state !== "unavailable"
    );
  };
  return {
    /**
     * Records a publication outcome for the link origin and returns it. A superseded binding or
     * a refused Gateway key withholds the claw origin until a later publication succeeds; other
     * failures leave the last known state.
     */
    observePublication(outcome: PublishOutcome): PublishOutcome {
      if (outcome.state === "published") {
        linkRefused = false;
      } else if (outcome.state === "failed" && LINK_REFUSALS.has(outcome.code)) {
        linkRefused = true;
      }
      return outcome;
    },
    publish(): void {
      if (!params.enabled()) {
        return;
      }
      setEonIdMemberAccountLookup(
        (accountId) =>
          params.enabled() &&
          Object.hasOwn(params.current()?.current()?.authority?.members ?? {}, accountId),
      );
      setEonIdTunnelPrincipalResolver(async (peerKey) => {
        const owner = await params.authority();
        if (!params.enabled()) {
          return undefined;
        }
        const principal = await owner.resolvePeer(peerKey);
        if (principal) {
          void owner
            .recordSeen(peerKey)
            .catch((error: unknown) =>
              params.warn(`openclaw-id: could not record device activity: ${String(error)}`),
            );
        }
        return principal;
      });
      setEonIdTunnelPrincipalLookup(
        (peerKey) => (params.enabled() ? params.current()?.currentPeer(peerKey) : undefined),
        async () => {
          if (params.enabled()) {
            await params.authority();
          }
        },
      );
      setEonIdNodeDescriptionLookup((peerKey) =>
        params.enabled() && isIrohEndpointKey(peerKey)
          ? params.current()?.current()?.authority?.nodes[peerKey]?.description
          : undefined,
      );
      setEonIdTunnelActivityRecorder((peerKey) => {
        if (params.enabled()) {
          void params
            .current()
            ?.recordSeen(peerKey)
            .catch((error: unknown) =>
              params.warn(`openclaw-id: could not record device activity: ${String(error)}`),
            );
        }
      });
      setEonIdClawOriginResolver(() =>
        params.enabled() ? clawOriginOfRecord(params.current()?.current()) : undefined,
      );
      // Links need Discovery to hold the current binding: until then the loader still resolves
      // the claw's name to its previous endpoint, or to nothing.
      setEonIdLinkOriginResolver(() => {
        const record = params.current()?.current();
        return params.enabled() &&
          serving() &&
          record?.binding &&
          record.discovery.published_binding_seq >= record.binding.body.binding_seq
          ? clawOriginOfRecord(record)
          : undefined;
      });
      setEonIdOwnerAccountResolver(() =>
        params.enabled()
          ? (params.current()?.current()?.discovery.owner_account_id ?? undefined)
          : undefined,
      );
    },
    stop(): void {
      setEonIdMemberAccountLookup(undefined);
      setEonIdNodeDescriptionLookup(undefined);
      setEonIdTunnelActivityRecorder(undefined);
      setEonIdTunnelPrincipalResolver(undefined);
      setEonIdTunnelPrincipalLookup(undefined);
      setEonIdClawOriginResolver(undefined);
      setEonIdLinkOriginResolver(undefined);
      setEonIdOwnerAccountResolver(undefined);
    },
  };
}
