/** Type-only runtime bridge for original TypeScript compiled into the standalone image. */
export function createStandaloneSourceGlobals() {
  return `import type { Dirent, PathLike, Stats } from "node:fs";
import type { createRequire } from "node:module";

type StandaloneImageScope = {
  rootDir: string;
  relativePath: string;
  rootRealPath?: string;
};
type StandaloneImageEntry = {
  ok: true;
  path: string;
  rootRealPath: string;
  exists: true;
};
type StandaloneImageFile = {
  ok: true;
  path: string;
  rootRealPath: string;
  contents: Buffer;
  hash: string;
  signature: { size: number; mtimeMs: number; ctimeMs: number };
};
type StandaloneFileScope = {
  rootPath: string;
  rootRealPath?: string;
} & ({ filePath: string; absolutePath?: string } | { absolutePath: string; filePath?: string });
type StandaloneOperationArtifact = {
  rootDir: string;
  hasSource(source: string): boolean;
  resolve(source: string, rejectHardlinks?: boolean): string;
  prepareModule(filename: string): string[];
  linkHost(hostRoot: string): void;
  dispose(): void;
  disposeAsync(): Promise<void>;
};
type StandaloneNativeRequire = {
  (parent: string, specifier: string): unknown;
  resolve(parent: string, ...args: Parameters<NodeJS.RequireResolve>): string;
};

declare global {
  var __eonStandaloneRootUrl: string;
  var __eonStandaloneUnrenderedModuleUrl: (marker: string) => string;
  var __eonStandaloneExternalModulePath: (pathname: string) => string | undefined;
  var __eonStandaloneExternalModuleResolution: (pathname: string) => { path: string; namespace: string };
  var __eonStandaloneEmbeddedPath: (pathname: string) => string | undefined;
  var __eonStandaloneOriginalPath: (filename: string) => string;
  var __eonStandaloneResolve: (parent: string, specifier: string, from?: string) => string;
  var __eonStandaloneImport: <T>(
    parent: string,
    specifier: string,
    options: ImportCallOptions | undefined,
    original: () => Promise<T>,
  ) => Promise<T>;
  var __eonStandaloneCreateRequire: (
    create: typeof createRequire,
    ...args: Parameters<typeof createRequire>
  ) => ReturnType<typeof createRequire>;
  var __eonStandaloneNativePath: (relative: string) => string;
  var __eonStandaloneNativeResolve: (parent: string, specifier: unknown) => string | undefined;
  var __eonStandaloneNativeResolvePaths: (parent: string, specifier: unknown) => string[] | undefined;
  var __eonStandaloneNativeRequire: StandaloneNativeRequire;

  var __eonStandaloneImageStat: (filename: PathLike, lstat?: boolean) => Stats | undefined;
  var __eonStandaloneImageLstat: (filename: PathLike) => Stats | undefined;
  var __eonStandaloneImageExists: (filename: PathLike) => boolean | undefined;
  var __eonStandaloneImageRealpath: (filename: PathLike) => string | undefined;
  var __eonStandaloneImageDirectory: (directory: string, read: () => Dirent[]) => Dirent[];
  var __eonStandaloneImageCheck: <T extends StandaloneImageScope>(params: T) => StandaloneImageEntry | undefined;
  var __eonStandaloneImageRead: <T extends StandaloneImageScope>(params: T) => StandaloneImageFile | undefined;
  var __eonStandaloneModuleOpen: <T extends StandaloneFileScope>(params: T) => StandaloneImageEntry | undefined;
  var __eonStandaloneHookEntry: <T extends { rootPath: string; absolutePath: string; source: string }>(params: T) => { ok: true; path: string } | undefined;
  var __eonStandaloneSqliteWorkerModule: (sourceUrl: URL) => { modulePath: string; moduleUrl: string } | undefined;
  var __eonStandaloneDoctorHash: (filename: string) => string | undefined;

  var __eonStandaloneLoadPluginModule: (target: string) => { moduleExport: unknown } | undefined;
  var __eonStandaloneCaptureOperationArtifact: (
    capture: (rootDir: string, selected?: string | readonly string[]) => StandaloneOperationArtifact,
    rootDir: string,
    selected?: string | readonly string[],
  ) => StandaloneOperationArtifact;
  var __eonStandaloneFingerprintArtifact: <T extends { origin: string; rootDir: string; source?: string; sourcePreferred?: boolean }>(record: T) => string | undefined;
}
`;
}
