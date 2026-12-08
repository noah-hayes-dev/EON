export function enableEonCompileCache(params: {
  directory: string | undefined;
  env?: NodeJS.ProcessEnv;
  foregroundGateway?: boolean;
}): void;
export function scheduleEonCompileCacheFlush(): void;
export function resolveEonCompileCacheRespawnEnv(params: {
  directory: string | undefined;
  env?: NodeJS.ProcessEnv;
  foregroundGateway?: boolean;
}): NodeJS.ProcessEnv | undefined;
export function resolveEonCompileCacheDirectory(params: {
  installRoot: string;
  env?: NodeJS.ProcessEnv;
  foregroundGateway?: boolean;
  prewarm?: boolean;
}): string | undefined;
export function resolveSafeNodeCompileCacheDirectory(directory: string): string | undefined;
