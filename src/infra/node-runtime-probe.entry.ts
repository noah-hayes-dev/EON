import process from "node:process";
import { isSupportedEonNodeVersion } from "../../node-version.mjs";

const requiredFlag = process.argv[2];
process.stdout.write(
  !process.versions.bun &&
    isSupportedEonNodeVersion(process.versions.node) &&
    (!requiredFlag || process.allowedNodeEnvironmentFlags.has(requiredFlag))
    ? process.execPath
    : "",
);
