import { isRich, theme } from "../../packages/terminal-core/src/theme.js";
import { hasRootVersionAlias } from "./argv.js";

type BannerOptions = {
  env?: NodeJS.ProcessEnv;
  mode?: "random" | "default" | "off";
  argv?: string[];
  commit?: string | null;
  richTty?: boolean;
};

let bannerEmitted = false;

export function formatCliBannerLine(version: string, options: BannerOptions = {}): string {
  // Plain on purpose: the product name and the version, nothing after it, until he writes his own
  // tagline and picks a mark. No commit hash, no mascot, no joke.
  const rich = options.richTty ?? isRich();
  const title = "EON";
  return rich ? `${theme.heading(title)} ${theme.info(version)}` : `${title} ${version}`;
}

export function emitCliBanner(version: string, options: BannerOptions = {}) {
  if (bannerEmitted) {
    return;
  }
  const argv = options.argv ?? process.argv;
  if (!process.stdout.isTTY) {
    return;
  }
  if (argv.some((arg) => arg === "--json" || arg.startsWith("--json="))) {
    return;
  }
  if (argv.some((arg) => arg === "--version" || arg === "-V") || hasRootVersionAlias(argv)) {
    return;
  }
  const line = formatCliBannerLine(version, options);
  process.stdout.write(`\n${line}\n\n`);
  bannerEmitted = true;
}

export function hasEmittedCliBanner(): boolean {
  return bannerEmitted;
}
