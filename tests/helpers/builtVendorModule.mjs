/**
 * projectStorage.js loads the build's copy of fast-json-patch from the page's own address. A test page
 * has an https address and no build, so the installed package stands in. Import this before the app.
 */
import { registerHooks } from 'node:module';

registerHooks({
  resolve: (specifier, context, next) => (/^https:.*\/fast-json-patch\.mjs$/.test(specifier)
    ? next('fast-json-patch/index.mjs', { ...context, parentURL: import.meta.url })
    : next(specifier, context))
});
