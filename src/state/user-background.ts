import type {
  UsersBackgroundRemoveParams,
  UsersBackgroundResult,
  UsersBackgroundUploadParams,
} from "../../packages/gateway-protocol/src/schema/users-background.js";
import { createSqliteWorkerOperationAdmission } from "../infra/sqlite-worker-operation-admission.js";
import { executeExistingEonStateRead } from "./eon-state-db-readonly.js";
import type { EonStateDatabaseOptions } from "./eon-state-db.js";
import { captureEonStateWorkerContext } from "./eon-state-worker-context.js";
import type { EonStateWorkerContext } from "./eon-state-worker-context.types.js";
import { runEonStateWorkerOperation } from "./eon-state-worker-store.js";
import { normalizeUserBackgroundImage } from "./user-background-image.js";
import type {
  UserBackgroundReadCommand,
  UserBackgroundWriteInput,
} from "./user-background.types.js";
import {
  beginUserPreferenceMutation,
  captureUserPreferenceRead,
} from "./user-preferences-publication.js";

export type UserBackgroundOptions = EonStateDatabaseOptions & {
  assertCurrent?: () => void;
  signal?: AbortSignal;
};

async function readBackground<Command extends UserBackgroundReadCommand>(
  context: EonStateWorkerContext,
  command: Command,
  options: UserBackgroundOptions,
) {
  options.signal?.throwIfAborted();
  options.assertCurrent?.();
  const isCurrent = await captureUserPreferenceRead(context.admission);
  const reply = await executeExistingEonStateRead(
    { path: context.admission.databasePath, env: context.environment },
    command,
    { context, current: true, signal: options.signal },
  );
  options.signal?.throwIfAborted();
  options.assertCurrent?.();
  return { reply, isCurrent };
}

export async function getUserBackground(
  profileId: string,
  options: UserBackgroundOptions = {},
): Promise<UsersBackgroundResult> {
  const { reply } = await readBackground(
    captureEonStateWorkerContext(options),
    {
      type: "userBackground.snapshot",
      profileId,
    },
    options,
  );
  if (!reply) {
    return { status: "no_durable_identity" };
  }
  return reply.result;
}

export async function getUserBackgroundImage(
  profileId: string,
  assetId: string,
  options: UserBackgroundOptions & { includeBytes?: boolean } = {},
) {
  const { reply, isCurrent } = await readBackground(
    captureEonStateWorkerContext(options),
    {
      type: "userBackground.image",
      profileId,
      assetId,
      includeBytes: options.includeBytes ?? true,
    },
    options,
  );
  if (!reply) {
    return { image: undefined, byteLength: undefined, isCurrent };
  }
  return { image: reply.image, byteLength: reply.byteLength, isCurrent };
}

async function mutateBackground(
  profileId: string,
  input: UsersBackgroundRemoveParams,
  imageBase64: string | undefined,
  options: UserBackgroundOptions,
): Promise<UsersBackgroundResult> {
  const context = captureEonStateWorkerContext(options);
  const { reply } = await readBackground(
    context,
    { type: "userBackground.snapshot", profileId },
    options,
  );
  if (!reply) {
    return { status: "no_durable_identity" };
  }
  if (reply.result.status !== "ok") {
    return reply.result;
  }
  const image =
    imageBase64 === undefined
      ? undefined
      : await normalizeUserBackgroundImage(imageBase64, options.signal);
  context.admission.assertCurrent();
  options.signal?.throwIfAborted();
  options.assertCurrent?.();
  const finishMutation = beginUserPreferenceMutation(context.admission, {
    profileId,
    keys: ["ui.background"],
  });
  try {
    const mutation: UserBackgroundWriteInput = { profileId, expected: input, image };
    return await runEonStateWorkerOperation(
      context,
      (scope) => scope.execute({ type: "userBackground.write", input: mutation }),
      {
        assertCurrent: options.assertCurrent,
        signal: options.signal,
        createAdmission: () => {
          return {
            admission: createSqliteWorkerOperationAdmission((_request, grant) => {
              context.admission.assertCurrent();
              options.signal?.throwIfAborted();
              options.assertCurrent?.();
              grant();
            }),
            nativeLocations: [context.admission.databasePath],
          };
        },
      },
    );
  } finally {
    // The worker owner joins accepted native settlement before releasing this publication fence.
    finishMutation();
  }
}

export function uploadUserBackground(
  profileId: string,
  input: UsersBackgroundUploadParams,
  options: UserBackgroundOptions = {},
): Promise<UsersBackgroundResult> {
  return mutateBackground(
    profileId,
    {
      expectedAssetId: input.expectedAssetId,
      expectedPreference: input.expectedPreference,
    },
    input.imageBase64,
    options,
  );
}

export function removeUserBackground(
  profileId: string,
  input: UsersBackgroundRemoveParams,
  options: UserBackgroundOptions = {},
): Promise<UsersBackgroundResult> {
  return mutateBackground(profileId, input, undefined, options);
}
