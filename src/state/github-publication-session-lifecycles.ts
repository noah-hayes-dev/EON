import {
  captureGitHubPublicationLifecycle,
  prepareGitHubPublicationMaintenanceRead,
} from "./github-publication-receipts.js";
import { executeExistingEonStateRead } from "./eon-state-db-readonly.js";
import {
  captureEonStateReadContext,
  captureEonStateReadWorkerContext,
} from "./eon-state-worker-context.js";

type PublicationIdentity = Parameters<typeof captureGitHubPublicationLifecycle>[1];

/** Retain the immutable binding separately from request status and other authority owners. */
export async function prepareGitHubPublicationSessionLifecycle(input: PublicationIdentity) {
  const authority = captureGitHubPublicationLifecycle(captureEonStateReadContext(), input);
  if (!authority.loaded) {
    authority.observe(await readGitHubPublicationSessionLifecycleInWorker(input));
  }
  return { readCurrent: authority.readCurrent };
}

export async function readGitHubPublicationSessionLifecycleInWorker(input: PublicationIdentity) {
  const { publicationKind, requestId } = input;
  const result = await executeExistingEonStateRead(
    {},
    { type: "githubPublication.lifecycle", publicationKind, requestId },
    { current: true },
  );
  if (!result) {
    throw new Error("GitHub publication requester metadata is unavailable.");
  }
  return result.lifecycle;
}

export async function prepareUnfinishedGitHubPublicationKeys(env?: NodeJS.ProcessEnv) {
  const context = captureEonStateReadWorkerContext({ env });
  return prepareGitHubPublicationMaintenanceRead(context.admission, async () => {
    const result = await executeExistingEonStateRead(
      { env },
      { type: "githubPublications.maintenanceKeys", input: undefined },
      { context, current: true },
    );
    return result?.sessionKeys ?? [];
  });
}
