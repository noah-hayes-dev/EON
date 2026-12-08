// Maps a relative "./x.js" specifier to "./x.ts" so type-stripped TypeScript modules that use
// NodeNext-style specifiers can be executed here without a build step.
export async function resolve(specifier, context, next) {
  if (specifier.startsWith(".") && specifier.endsWith(".js") && context.parentURL?.endsWith(".ts")) {
    try {
      return await next(specifier.slice(0, -3) + ".ts", context);
    } catch {
      // fall through to the original specifier
    }
  }
  return next(specifier, context);
}
