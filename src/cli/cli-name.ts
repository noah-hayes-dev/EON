/**
 * The binary name this product installs, and the one thing the help text, completion registration
 * and process titles are derived from.
 *
 * The previous name stays available as a hidden launcher alias, so `openclaw` still starts the same
 * program. Anything that has to recognize an older install - shell completion written under the old
 * name, a process started before the rename, a service unit created by an older release - must
 * therefore keep accepting both names rather than only this one.
 */
export const CLI_NAME = "eon";

/** Names earlier releases installed under, newest first. */
export const LEGACY_CLI_NAMES = ["openclaw"] as const;
