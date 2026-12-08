/**
 * The lines this installer owns inside a shell profile, and the names it used to write them under.
 *
 * Why this is its own module: the binary was renamed, so the marker line and the completion cache
 * file name both changed. An install that already has the old block in `.zshrc` or `.bashrc` must
 * have that block replaced, not joined by a second one. The rules for recognizing our own lines
 * therefore have to know the old names as well as the current ones, and they are kept here, free of
 * imports, so they can be run and tested without the installer's dependency tree.
 *
 * Ownership stays narrow: a line is ours only when it is exactly the marker, or exactly one of the
 * source forms we write, pointing at a completion cache in a `completions` directory under one of
 * our binary names. A compound user command that happens to mention completion is never ours.
 */
import path from "node:path";

/** Marker written by the current release. */
export const COMPLETION_MARKER = "# EON Completion";

/** Markers written by earlier releases, newest first. */
export const LEGACY_COMPLETION_MARKERS = ["# EON Completion"] as const;

/** Every marker line this installer recognizes, current first. */
export const COMPLETION_MARKERS = [COMPLETION_MARKER, ...LEGACY_COMPLETION_MARKERS] as const;

/** Binary names earlier releases registered completion under. */
export const LEGACY_COMPLETION_BIN_NAMES = ["openclaw"] as const;

/** True when the whole line is one of our marker comments. */
export function isCompletionMarkerLine(line: string): boolean {
  const trimmed = line.trim();
  return COMPLETION_MARKERS.some((marker) => trimmed === marker);
}

/** Cache paths an earlier release would have written beside the current one. */
export function legacyCompletionCachePaths(cachePath: string): string[] {
  const dir = path.dirname(cachePath);
  const ext = path.extname(cachePath);
  return LEGACY_COMPLETION_BIN_NAMES.map((name) => path.join(dir, `${name}${ext}`));
}

/**
 * Every source line this installer has written for a cache path, in the shells it supports.
 *
 * The first two forms are what older releases wrote without escaping shell expansion characters;
 * they stay listed so a profile written by one of those releases is still recognized as ours.
 */
export function completionSourceLines(cachePath: string): string[] {
  return [
    `source "${cachePath}"`,
    `[ -f "${cachePath}" ] && source "${cachePath}"`,
    `test -f "${cachePath}"; and source "${cachePath}"`,
    `[ -f '${cachePath}' ] && source '${cachePath}'`,
    `test -f '${cachePath}'; and source '${cachePath}'`,
    `. '${cachePath}'`,
  ];
}

/** Every source line we own for the current cache path or an earlier release's cache path. */
export function ownedCompletionSourceLines(cachePath: string): string[] {
  return [cachePath, ...legacyCompletionCachePaths(cachePath)].flatMap(completionSourceLines);
}

/** True when the whole line is one of our source lines, current or from an earlier release. */
export function isOwnedCompletionSourceLine(line: string, cachePath: string): boolean {
  return ownedCompletionSourceLines(cachePath).includes(line.trim());
}
