import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  formatIrohEndpointKey,
  randomBytes,
} from "../../../packages/eon-id-protocol/src/index.js";
import {
  clearRuntimeConfigSnapshot,
  setRuntimeConfigSnapshot,
} from "../../config/runtime-snapshot.js";
import type { GatewayOperatorRoleDefinition } from "../../config/types.gateway.js";
import { authorizeWsControlUiGatewayConnect, authorizeHttpGatewayConnect } from "../auth.js";
import type { GatewayIngressAttribution } from "../ingress-attribution.js";
import { createEonIdAuthority } from "./authority.js";
import { MEMBER_ROLE_PRESETS } from "./member-role-presets.test-support.js";
import { linkedClaw } from "./eon-id.test-support.js";
import { eonIdRecoveryPrincipalSchema } from "./tunnel-principal-schema.js";
import {
  isEonIdTunnelPrincipalCurrent,
  prepareEonIdTunnelPrincipal,
  resolveEonIdTunnelPrincipal,
  setEonIdTunnelPrincipalLookup,
  eonIdTunnelRolePolicy,
  eonIdTunnelUser,
  setEonIdTunnelPrincipalResolver,
} from "./tunnel-principal.js";

beforeEach(() =>
  setRuntimeConfigSnapshot({ gateway: { roles: { definitions: MEMBER_ROLE_PRESETS } } }),
);

afterEach(() => {
  clearRuntimeConfigSnapshot();
  setEonIdTunnelPrincipalResolver(undefined);
  setEonIdTunnelPrincipalLookup(undefined);
});

function tunnelAttribution(peerKey: string): GatewayIngressAttribution {
  return {
    kind: "openclaw-id-tunnel",
    peerKey,
    clientIp: "fd7a:115c:a1e0::1",
    rateLimit: { subject: { key: `openclaw-id:${peerKey}` }, resetOnSuccess: true },
  };
}

describe("OpenClaw ID tunnel principals", () => {
  it("resolves owner devices, members with their role, and nothing else", async () => {
    const claw = await linkedClaw();
    const op = formatIrohEndpointKey(randomBytes(32));
    const viewer = formatIrohEndpointKey(randomBytes(32));
    for (const [account, role, key] of [
      ["acct-op", "operator", op],
      ["acct-view", "viewer", viewer],
    ] as const) {
      const add = await claw.sign({
        op: "add",
        account_id: account,
        role,
        peer_keys: [key],
        invite_id: null,
      });
      expect(await claw.authority.submit(add, "tunnel")).toMatchObject({ ok: true });
    }
    expect(await claw.authority.resolvePeer(claw.w1)).toMatchObject({
      kind: "owner",
      peerKey: claw.w1,
    });
    expect(await claw.authority.resolvePeer(op)).toMatchObject({
      kind: "member",
      peerKey: op,
      accountId: "acct-op",
      role: "operator",
    });
    expect(await claw.authority.resolvePeer(viewer)).toMatchObject({ role: "viewer" });

    // A role change reconnects the member so the new ceiling applies at once.
    const change = await claw.sign({ op: "set_role", account_id: "acct-view", role: "operator" });
    expect(await claw.authority.submit(change, "tunnel")).toMatchObject({
      ok: true,
      events: expect.arrayContaining([{ type: "disconnect", peer_keys: [viewer] }]),
    });
    expect(await claw.authority.resolvePeer(viewer)).toMatchObject({ role: "operator" });
    expect(
      await claw.authority.resolvePeer(formatIrohEndpointKey(randomBytes(32))),
    ).toBeUndefined();
    expect(await claw.authority.resolvePeer("not-a-key")).toBeUndefined();

    const remove = await claw.sign({ op: "remove", account_id: "acct-op" });
    expect(await claw.authority.submit(remove, "tunnel")).toMatchObject({ ok: true });
    expect(await claw.authority.resolvePeer(op)).toBeUndefined();
  });

  it("leaves member policy to profiles and owner devices uncapped", () => {
    const owner = { kind: "owner" as const, peerKey: "iroh:a" };
    const operator = {
      kind: "member" as const,
      peerKey: "iroh:b",
      accountId: "acct-op",
      role: "operator" as const,
    };
    const viewer = { ...operator, role: "viewer" as const };
    expect(eonIdTunnelRolePolicy(owner)).toBeUndefined();
    expect(eonIdTunnelUser(owner)).toBeUndefined();
    expect(eonIdTunnelUser(operator)).toBe("openclaw-id:acct-op");
    expect(eonIdTunnelRolePolicy(operator)).toBeUndefined();
    expect(eonIdTunnelRolePolicy(viewer)).toBeUndefined();
  });

  it("authenticates listed members independently of their role label", async () => {
    const principal = {
      kind: "member" as const,
      peerKey: `iroh:${"ab".repeat(32)}`,
      accountId: "acct-guest",
      role: "unconfigured-role",
      authority: { clawId: "claw", rootPub: "root", listedSeq: 1 },
    };
    setEonIdTunnelPrincipalResolver(async () => principal);
    setEonIdTunnelPrincipalLookup(() => principal);
    expect(eonIdTunnelRolePolicy(principal)).toBeUndefined();
    expect(await resolveEonIdTunnelPrincipal(principal.peerKey)).toEqual(principal);
    for (const authorize of [authorizeWsControlUiGatewayConnect, authorizeHttpGatewayConnect]) {
      expect(
        await authorize({
          auth: { mode: "token", token: "secret", allowTailscale: false },
          connectAuth: { token: "secret" },
          ingressAttribution: tunnelAttribution(principal.peerKey),
        }),
      ).toMatchObject({ ok: true });
    }
    expect(isEonIdTunnelPrincipalCurrent(principal)).toBe(true);
    await expect(prepareEonIdTunnelPrincipal(principal)).resolves.toBeUndefined();
  });

  it("retains opaque role labels in admitted device recovery records", async () => {
    const principal = {
      kind: "member",
      peerKey: `iroh:${"ab".repeat(32)}`,
      accountId: "acct-guest",
      role: "unconfigured-role",
      authority: { clawId: "claw", rootPub: "root", listedSeq: 1 },
    };
    expect(eonIdRecoveryPrincipalSchema.parse(principal)).toEqual(principal);
    for (const role of ["", "Guest", "2guest", "a".repeat(65), "guest\n"]) {
      expect(eonIdRecoveryPrincipalSchema.safeParse({ ...principal, role }).success).toBe(
        false,
      );
    }
    const claw = await linkedClaw();
    const peer = formatIrohEndpointKey(randomBytes(32));
    expect(
      await claw.authority.submit(
        await claw.sign({
          op: "add",
          account_id: "acct-guest",
          role: "unconfigured-role",
          peer_keys: [peer],
          invite_id: null,
        }),
        "tunnel",
      ),
    ).toMatchObject({ ok: true });
    const reloaded = createEonIdAuthority(claw.store);
    await reloaded.load();
    setEonIdTunnelPrincipalResolver((key) => reloaded.resolvePeer(key));
    setEonIdTunnelPrincipalLookup((key) => reloaded.currentPeer(key));
    expect(reloaded.currentPeer(peer)).toMatchObject({ kind: "member", role: "unconfigured-role" });
    expect(await resolveEonIdTunnelPrincipal(peer)).toMatchObject({ kind: "member" });
    const stored = eonIdRecoveryPrincipalSchema.parse(reloaded.currentPeer(peer));
    expect(isEonIdTunnelPrincipalCurrent(stored)).toBe(true);
    await expect(prepareEonIdTunnelPrincipal(stored)).resolves.toBeUndefined();
  });

  it("authenticates admitted tunnel peers as trusted-proxy principals in token mode", async () => {
    const auth = { mode: "token" as const, token: "secret", allowTailscale: false };
    const owner = `iroh:${"1a".repeat(32)}`;
    const member = `iroh:${"1b".repeat(32)}`;
    // A tunnel whose authority is unavailable must not fall through to another door.
    expect(
      await authorizeHttpGatewayConnect({ auth, ingressAttribution: tunnelAttribution(owner) }),
    ).toMatchObject({ ok: false, reason: "eon_id_not_admitted" });

    setEonIdTunnelPrincipalResolver(async (peerKey) =>
      peerKey === owner
        ? { kind: "owner", peerKey }
        : peerKey === member
          ? { kind: "member", peerKey, accountId: "acct-m", role: "viewer" }
          : undefined,
    );
    expect(
      await authorizeHttpGatewayConnect({ auth, ingressAttribution: tunnelAttribution(owner) }),
    ).toEqual({ ok: true, method: "trusted-proxy", eonId: { kind: "owner", peerKey: owner } });
    expect(
      await authorizeHttpGatewayConnect({ auth, ingressAttribution: tunnelAttribution(member) }),
    ).toMatchObject({ ok: true, method: "trusted-proxy", user: "openclaw-id:acct-m" });
    expect(
      await authorizeHttpGatewayConnect({
        auth,
        connectAuth: { token: "secret" },
        ingressAttribution: tunnelAttribution(`iroh:${"1c".repeat(32)}`),
      }),
    ).toEqual({ ok: false, reason: "eon_id_not_admitted" });
    // Loopback token auth is untouched by the resolver.
    expect(
      await authorizeHttpGatewayConnect({
        auth,
        connectAuth: { token: "secret" },
        ingressAttribution: {
          kind: "direct-local",
          clientIp: "127.0.0.1",
          rateLimit: { subject: { key: "127.0.0.1" }, resetOnSuccess: true },
        },
      }),
    ).toEqual({ ok: true, method: "token" });
  });
});

it("retains the original signed listing across authority reload, not a later approval of the same peer", async () => {
  const claw = await linkedClaw();
  const peer = formatIrohEndpointKey(randomBytes(32));
  const add = () =>
    claw.sign({
      op: "add",
      account_id: "acct-durable",
      role: "operator",
      peer_keys: [peer],
      invite_id: null,
    });
  expect(await claw.authority.submit(await add(), "tunnel")).toMatchObject({ ok: true });
  const admitted = eonIdRecoveryPrincipalSchema.parse(await claw.authority.resolvePeer(peer));
  const owner = eonIdRecoveryPrincipalSchema.parse(await claw.authority.resolvePeer(claw.w1));
  const reloaded = createEonIdAuthority(claw.store);
  await reloaded.load();
  setEonIdTunnelPrincipalLookup((key) => reloaded.currentPeer(key));
  const serialized = JSON.stringify(admitted);
  expect(isEonIdTunnelPrincipalCurrent(JSON.parse(serialized))).toBe(true);
  expect(isEonIdTunnelPrincipalCurrent(owner)).toBe(true);
  const remove = await claw.sign({ op: "remove", account_id: "acct-durable" });
  expect(await claw.authority.submit(remove, "tunnel")).toMatchObject({ ok: true });
  expect(await claw.authority.submit(await add(), "tunnel")).toMatchObject({ ok: true });
  setEonIdTunnelPrincipalLookup((key) => claw.authority.currentPeer(key));
  expect(isEonIdTunnelPrincipalCurrent(admitted)).toBe(false);
  expect(isEonIdTunnelPrincipalCurrent(owner)).toBe(true);
});

it("does not use edited or deleted role labels as device authority", async () => {
  const principal = {
    kind: "member" as const,
    peerKey: "iroh:custom",
    accountId: "custom",
    role: "guest",
  };
  setEonIdTunnelPrincipalResolver(async () => principal);
  setEonIdTunnelPrincipalLookup(() => principal);
  const policy: GatewayOperatorRoleDefinition = {
    sessions: { others: "none" as const },
    agents: ["research"],
    scopes: ["operator.admin"],
  };
  setRuntimeConfigSnapshot({
    gateway: { roles: { definitions: { guest: policy, operator: policy } } },
  });
  expect(await resolveEonIdTunnelPrincipal(principal.peerKey)).toEqual(principal);
  expect(eonIdTunnelRolePolicy(principal)).toBeUndefined();
  expect(eonIdTunnelRolePolicy({ ...principal, role: "operator" })).toBeUndefined();
  expect(isEonIdTunnelPrincipalCurrent(principal)).toBe(true);
  setRuntimeConfigSnapshot({ gateway: { roles: { definitions: { operator: policy } } } });
  expect(await resolveEonIdTunnelPrincipal(principal.peerKey)).toEqual(principal);
  expect(isEonIdTunnelPrincipalCurrent(principal)).toBe(true);
});
