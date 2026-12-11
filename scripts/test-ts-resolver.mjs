// Node 24 adapter for tests and local helpers using the edge bundler's TS imports.
import { registerHooks } from "node:module";
registerHooks({ resolve(specifier, context, next) {
  try { return next(specifier, context); }
  catch (error) {
    if (error.code !== "ERR_MODULE_NOT_FOUND" || !specifier.startsWith(".")) throw error;
    // api/ imports name ".js" files (Vercel's Node runtime needs extensions); the source is ".ts".
    if (specifier.endsWith(".js")) return next(`${specifier.slice(0, -3)}.ts`, context);
    if (!/\.[a-z]+$/i.test(specifier)) return next(`${specifier}.ts`, context);
    throw error;
  }
} });
