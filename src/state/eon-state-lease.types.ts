export type EonStateLeaseIdentity = { scope: string; key: string; owner: string };
export type EonStateLeaseAcquisition =
  | { kind: "acquired"; expiresAt: number }
  | { kind: "held"; holder: { owner: string; epoch: number; expiresAt: number | null } };
