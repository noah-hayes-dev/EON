#!/usr/bin/env -S node --import tsx
import { pathToFileURL } from "node:url";
import {
  buildEonReleaseClawHubPlan,
  parseEonReleaseClawHubPlanArgs,
} from "./lib/eon-release-clawhub-plan.ts";

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = parseEonReleaseClawHubPlanArgs(process.argv.slice(2));
  const plan = await buildEonReleaseClawHubPlan(args);
  console.log(JSON.stringify(plan, null, 2));
}
