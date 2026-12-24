# CSS Architecture and Visual Regression

## Cascade layers

`style.css` declares one canonical cascade order:

`tokens -> base -> layout -> components -> pages -> utilities -> look -> hidden -> overrides`

`look` holds the new look of the pages with `<body class="sleek">` ([ui-look.md](ui-look.md)). `hidden` holds one rule, which keeps the `hidden` attribute working whatever a class says. `overrides` holds the print rules.

Every imported file under `src/styles/` must name its layer. Shared colors, spacing, controls, panel geometry, focus treatment, and motion values belong in `src/styles/tokens.css`. Page-specific selectors remain in the `pages` layer; print rules use `overrides`.

How to use the buttons, tables, charts, messages and help that every page shares is in [ui-look.md](ui-look.md).

Run `npm run lint:css` to enforce the layer contract, required shared tokens, defined custom properties, and ratcheted size ceilings for the three largest stylesheets and `tokens.css`. The check is included in `npm run lint`.

## Theme tokens

The app has four themes: light (`:root`), dark (the `prefers-color-scheme: dark` media query and `body.dark-mode`), `body.theme-light`, and `body.theme-high-contrast`. High contrast starts from the light palette, then overrides it. Only the base tokens in `tokens.css` change per theme. Components must reach colour through those tokens, never through a hard-coded fallback.

- **Every `var(--name)` must have a definition.** `npm run lint:css` scans `style.css`, `src/styles/*.css` and the `<style>` blocks and inline `style` attributes of the root HTML pages. It fails on any referenced name that none of them declares. An undefined name silently uses its fallback, and a light fallback such as `var(--surface-2, #f5f5f5)` paints a light panel under dark mode's light text (review finding U1).
- **Add a new or legacy name as an alias, once, in the alias block at the end of `tokens.css`.** Point it at the closest themed token, for example `--surface-2: var(--color-surface);`. Group it by role: text, raised surfaces, subtle surfaces, page background, tinted surfaces, status colours, borders or focus. The block is declared on `:root, body`. A `var()` alias resolves where it is declared, so an alias declared only on `:root` would keep the OS-scheme colour after a `body` theme class changes the base tokens.
- **Two allowlists in `scripts/checkCssArchitecture.mjs` cover the exceptions:**
  - `JS_SET_CUSTOM_PROPERTIES` lists names that only JavaScript writes, such as bar widths and panel geometry. Each entry records its writer.
  - `CONFLICTING_CUSTOM_PROPERTIES` lists names whose consumers need colours no single alias can satisfy. It is empty now.

  The check also fails on allowlist entries that are no longer used, or that a stylesheet now defines.
- **Page code gains no fixed colours.** `scripts/checkThemeColors.mjs`, part of `npm run lint:css`, counts hard-coded text, background and fill colours in stylesheets, pages and scripts. A file may hold no more than `scripts/themeColorAllowances.json` allows, and each entry there gives a reason. Fallbacks inside `var()` and print rules do not count.
- **Contrast is checked from the tokens.** `tests/themeContrast.test.mjs` works out WCAG ratios for the light, dark and high-contrast themes (`scripts/cssContrast.mjs`). It fails on token pairs, and on any rule that sets both a text and a background colour, below 4.5:1, and on control edges and focus outlines below 3:1. It reads rules, not pages, so text whose background comes from another element still needs the axe pass.
  - Edges of inputs, selects and textareas use `--color-control-border`. `--border-color` is for dividers and cards, and is too faint for a control.
  - White text goes on `--button-bg`, not on `--primary-color` or `--color-primary`, which are lighter in the dark theme.
  - Text on a tint of the primary colour uses `--color-accent-strong`. Status text on a status background uses `--success-text`, `--warning-text` or `--error-text`.
  - A focus style may add to the shared `:focus-visible` outline in `base.css` but not remove it.
- **Issued-document previews are paper, not app chrome.** The Project Report preview and the drawings on white sheets have the class `paper-sheet`, which keeps the light palette for everything inside it (`tokens.css`). A sheet looks the same in every app theme and matches print and export output.

`playwright-tests/a11y.spec.ts` runs axe on each audited page twice, once with the light colour scheme and once with the dark one. In the dark pass it waits for `body.dark-mode` before scanning. On the Project Report it generates the preview first, so the paper surface and the builder controls are both checked.

## Desktop screenshot contract

`playwright-tests/visual-regression.spec.js` protects four representative desktop states:

- Homepage command center;
- populated Cable Schedule;
- Ductbank engineering workspace; and
- Panel Schedule workspace.

The suite fixes the viewport, light theme, font family, reduced-motion preference, animations, and volatile status UI. Baselines live in `playwright-tests/visual-baselines/` and are enforced in a Windows Edge CI lane after critical E2E, matching the platform used to approve the reference images.

Run `npm run visual:regression` to compare the application against the committed baselines. Only use `npm run visual:regression:update` after intentionally reviewing the changed screenshots; an updated image is a product decision, not an automatic test repair.
