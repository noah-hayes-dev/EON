import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDeferred } from "../../test/helpers/promise.js";
import { setRuntimeConfigSnapshot } from "../config/runtime-snapshot.js";
import { upsertSessionEntryCore } from "../config/sessions/session-accessor.js";
import type { EonConfig } from "../config/types.eon.js";
import type { BoundWebPushSubscription } from "../infra/push-web.js";
import { linkEonIdUserProfile } from "../state/user-profile-eon-id.worker.js";
import { setUserProfileRole } from "../state/user-profile-writes.worker.js";
import { ensureProfileForEmail } from "../state/user-profiles.js";
import { withEonTestState } from "../test-utils/eon-test-state.js";
import { createWebPushNotificationDestination } from "./event-web-push.js";
import { createNotificationDelivery } from "./notification-delivery.js";
import { eonIdAttentionIntent } from "./notification-intent.js";
import { setDeviceTokenBindingOwner } from "./eon-id/device-token-binding.js";
import {
  setEonIdMemberAccountLookup,
  setEonIdTunnelPrincipalLookup,
  type EonIdTunnelPrincipal,
} from "./eon-id/tunnel-principal.js";

const mocks = vi.hoisted(() => ({ subscriptions: vi.fn(), paired: vi.fn(), send: vi.fn() }));
let authorityCompleted = createDeferred();

// Membership, canonical profile roles and session visibility use their real owners.
// mock-isolation: Select synthetic paired subscriptions and capture provider delivery.
vi.mock("../infra/push-web.js", () => ({
  withBoundWebPushSubscriptions: (async (_stateDir, prepare) => {
    try {
      return (await prepare(mocks.subscriptions(), () => {}))?.start();
    } finally {
      authorityCompleted.resolve();
    }
  }) satisfies typeof import("../infra/push-web.js").withBoundWebPushSubscriptions,
  hasBoundWebPushSubscriptions: async () => true,
  prepareWebPushNotificationSender: async () => mocks.send,
}));
vi.mock("../infra/device-pairing-worker.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../infra/device-pairing-worker.js")>()),
  withCurrentDevicePairingSnapshot: (async (_stateDir, prepare, preparePublication) => {
    await preparePublication?.();
    return prepare(mocks.paired())?.start();
  }) satisfies typeof import("../infra/device-pairing-worker.js").withCurrentDevicePairingSnapshot,
}));

function makeSubscription(deviceId: string, userProfileId: string): BoundWebPushSubscription {
  return {
    subscriptionId: `subscription-${deviceId}`,
    endpoint: `https://push.example.test/${deviceId}`,
    keys: { p256dh: "synthetic-key", auth: "synthetic-auth" },
    createdAtMs: 1,
    updatedAtMs: 1,
    deviceId,
    userProfileId,
    devicePreferences: { enabled: true, label: "", categories: { scheduledTaskFailed: true } },
  };
}
function pairedOperator(deviceId: string, scopes: string[]) {
  return {
    deviceId,
    roles: ["operator"],
    approvedScopes: scopes,
    tokens: { operator: { role: "operator", scopes } },
  };
}
const setSubscriptions = (...subscriptions: BoundWebPushSubscription[]) =>
  mocks.subscriptions.mockReturnValue(subscriptions);
const setPaired = (...paired: ReturnType<typeof pairedOperator>[]) =>
  mocks.paired.mockReturnValue(paired);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.send.mockResolvedValue([]);
  authorityCompleted = createDeferred();
});
afterEach(() => {
  setDeviceTokenBindingOwner(undefined);
  setEonIdTunnelPrincipalLookup(undefined);
  setEonIdMemberAccountLookup(undefined);
});

describe("Web Push ID canonical profile policy", () => {
  it.each([
    "none",
    "view",
    "default view",
    "unknown role",
    "removed",
    "off",
    "scope removed",
    "definitions only",
    "owner",
  ] as const)(
    "uses canonical profile roles and current ID membership for completion delivery: %s",
    async (membership) => {
      await withEonTestState({ scenario: "minimal" }, async () => {
        const creator = ensureProfileForEmail("push-creator@example.test");
        const recipient = ensureProfileForEmail("push-recipient@example.test");
        linkEonIdUserProfile(
          { profileId: recipient.id, accountId: "account", email: null },
          {},
        );
        setEonIdMemberAccountLookup(
          (accountId) =>
            accountId === "account" &&
            membership !== "removed" &&
            membership !== "off" &&
            membership !== "owner",
        );
        setUserProfileRole(
          recipient.id,
          membership === "owner"
            ? "restricted"
            : membership === "removed" || membership === "off"
              ? "admin"
              : membership === "unknown role"
                ? "missing"
                : membership === "definitions only" || membership === "default view"
                  ? null
                  : "member",
        );
        const cfg: EonConfig = {
          gateway: {
            eonId: { enabled: membership !== "off" },
            roles: {
              ...(membership === "definitions only"
                ? {}
                : { default: membership === "default view" ? "member" : "restricted" }),
              definitions: {
                admin: { scopes: ["operator.admin"], sessions: { others: "write" }, agents: "*" },
                restricted: {
                  scopes: ["operator.read"],
                  sessions: { others: "none" },
                  agents: "*",
                },
                member: {
                  scopes: membership === "scope removed" ? [] : ["operator.read"],
                  sessions: {
                    others:
                      membership === "view" ||
                      membership === "default view" ||
                      membership === "scope removed"
                        ? "view"
                        : "none",
                  },
                  agents: "*",
                },
              },
            },
          },
        };
        setRuntimeConfigSnapshot(cfg);
        const sessionKey = "agent:main:foreign-push";
        await upsertSessionEntryCore(
          { agentId: "main", sessionKey },
          {
            sessionId: "foreign-push",
            updatedAt: 1,
            createdActor: { type: "human", source: "profile", id: creator.id },
          },
        );
        const idBrowser = makeSubscription("id-browser", recipient.id);
        const localBrowser = makeSubscription("local-browser", recipient.id);
        setSubscriptions(idBrowser, localBrowser);
        setPaired(
          pairedOperator("id-browser", ["operator.admin"]),
          pairedOperator("local-browser", ["operator.admin"]),
        );
        const peerKey = `iroh:${"a".repeat(64)}`;
        setDeviceTokenBindingOwner({
          lookup: (deviceId) => (deviceId === "id-browser" ? peerKey : undefined),
          record: async () => {},
          forget: async () => {},
          reportMismatch: () => {},
        });
        const principal: EonIdTunnelPrincipal =
          membership === "owner"
            ? { kind: "owner", peerKey }
            : {
                kind: "member",
                peerKey,
                accountId: "account",
                role: "admin",
              };
        setEonIdTunnelPrincipalLookup(
          membership === "off"
            ? undefined
            : () => (membership === "removed" ? undefined : principal),
        );
        // An untargeted session event: every current member who can read the session.
        createNotificationDelivery([createWebPushNotificationDestination(() => cfg)]).handleEvent(
          "cron",
          { action: "finished", status: "error", jobId: "membership-job" },
          { agentId: "main", sessionKeys: [sessionKey] },
        );
        await authorityCompleted.promise;
        const subscriptions =
          membership === "owner"
            ? [idBrowser]
            : membership === "view" || membership === "default view"
              ? [idBrowser, localBrowser]
              : membership === "removed" || membership === "off"
                ? [localBrowser]
                : [];
        if (subscriptions.length === 0) {
          expect(mocks.send).not.toHaveBeenCalled();
        } else {
          expect(mocks.send).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ subscriptions }),
          );
        }
      });
    },
  );
});

describe("Web Push OpenClaw ID owner alerts", () => {
  it("reaches only the claw's current owner devices", async () => {
    await withEonTestState({ scenario: "minimal" }, async () => {
      const owner = ensureProfileForEmail("push-owner@example.test");
      const cfg: EonConfig = { gateway: { eonId: { enabled: true } } };
      setRuntimeConfigSnapshot(cfg);
      // An agent filter does not apply to alerts about the claw itself.
      const ownerBrowser = {
        ...makeSubscription("owner-browser", owner.id),
        devicePreferences: { enabled: true, label: "", agentIds: ["research"] },
      };
      const memberBrowser = makeSubscription("member-browser", owner.id);
      const localBrowser = makeSubscription("local-browser", owner.id);
      setSubscriptions(ownerBrowser, memberBrowser, localBrowser);
      setPaired(
        pairedOperator("owner-browser", ["operator.admin"]),
        pairedOperator("member-browser", ["operator.admin"]),
        pairedOperator("local-browser", ["operator.admin"]),
      );
      const peers: Record<string, string> = {
        "owner-browser": `iroh:${"b".repeat(64)}`,
        "member-browser": `iroh:${"c".repeat(64)}`,
      };
      setDeviceTokenBindingOwner({
        lookup: (deviceId) => peers[deviceId],
        record: async () => {},
        forget: async () => {},
        reportMismatch: () => {},
      });
      setEonIdTunnelPrincipalLookup((peerKey) =>
        peerKey === peers["owner-browser"]
          ? { kind: "owner", peerKey }
          : { kind: "member", peerKey, accountId: "member", role: "admin" },
      );

      createNotificationDelivery([createWebPushNotificationDestination(() => cfg)]).deliver(
        eonIdAttentionIntent({
          item: { kind: "keys", id: "keys:claw:key_mismatch", reason: "key_mismatch" },
          ownerProfileId: owner.id,
          isOwnerCurrent: () => true,
          isCurrent: () => true,
        }),
      );
      await authorityCompleted.promise;

      expect(mocks.send).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          subscriptions: [ownerBrowser],
          payload: expect.objectContaining({
            title: "OpenClaw ID remote access needs attention",
            body: "OpenClaw ID needs your attention.",
            url: "?eonId=move-keys",
          }),
        }),
      );
    });
  });
});
