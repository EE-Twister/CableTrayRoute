/**
 * projectStorage.js loads the build's copy of fast-json-patch from the page's own address. A test page
 * has an https address and no build, so the installed package stands in. Import this before the app.
 * The left rail loads dist/projectSteps.js the same way, and its source stands in.
 */
import { registerHooks } from 'node:module';

const STAND_INS = {
  '/dist/vendor/fast-json-patch.mjs': 'fast-json-patch/index.mjs',
  '/dist/projectSteps.js': '../../src/projectSteps.js'
};

registerHooks({
  resolve: (specifier, context, next) => {
    const stand = Object.entries(STAND_INS).find(([built]) => specifier.startsWith('https:') && specifier.endsWith(built));
    return stand ? next(stand[1], { ...context, parentURL: import.meta.url }) : next(specifier, context);
  }
});
