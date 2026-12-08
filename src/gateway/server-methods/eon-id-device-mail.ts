// Owner-only bridge for the local browser's D-signed Discovery mailbox traffic.
import { isDeepStrictEqual } from "node:util";
import { ErrorCodes, errorShape } from "../../../packages/gateway-protocol/src/index.js";
import type { DeviceMailRequest } from "../../../packages/eon-id-protocol/src/index.js";
import {
  resolveEonIdClientChannel,
  resolveEonIdClientPeerKey,
} from "../eon-id/channel.js";
import { relayDeviceMail } from "../eon-id/device-mail-relay.js";
import type { EonIdService } from "../eon-id/service.js";
import type { GatewayRequestHandlerOptions } from "./types.js";

/** Relays only current owners; rechecks access after I/O before disclosing a mailbox response. */
export async function handleEonIdDeviceMail(
  opts: GatewayRequestHandlerOptions,
  service: EonIdService,
) {
  const deny = () =>
    opts.respond(
      false,
      undefined,
      errorShape(ErrorCodes.INVALID_REQUEST, "Only an active owner device can use device mail"),
    );
  const owner = await service.prepareOwnerClientCheck(
    resolveEonIdClientChannel(opts.client),
    resolveEonIdClientPeerKey(opts.client),
  );
  if (!owner()) {
    deny();
    return;
  }
  const request = opts.params;
  const link = await service.linkStatus();
  if (!owner() || !link.linked || !link.clawId) {
    deny();
    return;
  }
  if (request.operation === "context") {
    const binding = await service.ownerBinding();
    if (!owner()) {
      deny();
      return;
    }
    opts.respond(true, { link, binding });
    return;
  }
  const baseUrl = opts.context.getRuntimeConfig().gateway?.eonId?.discoveryUrl;
  if (!baseUrl) {
    deny();
    return;
  }
  // The caller and the exact certificate it signed with are still current.
  const stillAuthorized = async () => {
    if (!owner()) {
      return false;
    }
    const live = await service.linkStatus();
    return Boolean(
      owner() &&
      live.clawId === link.clawId &&
      live.ownerDevices?.some((device) => isDeepStrictEqual(device.cert, request.certificate)),
    );
  };
  try {
    const result = await relayDeviceMail({
      baseUrl,
      clawId: link.clawId,
      // SAFETY: relayDeviceMail validates the operation and every field before relaying.
      request: opts.params as DeviceMailRequest,
      activeCertificates: (link.ownerDevices ?? []).map((device) => device.cert),
      stillAuthorized,
      signal: opts.client?.connectionSignal,
    });
    // Recheck D as well as the transport: loopback stays privileged after its old D is revoked.
    if (!(await stillAuthorized()) || opts.client?.connectionSignal?.aborted) {
      deny();
      return;
    }
    opts.respond(true, result);
  } catch (error) {
    // Name and cause code only: the request carries the caller's ID token and signature.
    const cause = error instanceof Error ? error.cause : undefined;
    const code = cause instanceof Error && "code" in cause ? cause.code : undefined;
    opts.context.logGateway.warn(
      `openclaw-id: device mail ${String(request.operation)} failed: ${
        error instanceof Error ? `${error.name}: ${error.message}` : "unknown error"
      }${typeof code === "string" ? ` (${code})` : ""}`,
    );
    opts.respond(
      false,
      undefined,
      errorShape(ErrorCodes.UNAVAILABLE, "Owner-device mail could not be delivered", {
        retryable: true,
      }),
    );
  }
}
