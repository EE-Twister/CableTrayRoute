# Page shell

Every app page carries the same shell: the top navigation bar and the settings menu. It has one source, `src/pageShell/pageShellTemplate.mjs`, and `scripts/generatePageShell.mjs` writes it into each page.

## How a page uses it

The shell sits between two markers in the page's HTML:

```html
<!-- page-shell -->
...generated markup; do not edit by hand...
<!-- /page-shell -->
```

A page that offers fewer controls passes options as JSON on the opening marker:

```html
<!-- page-shell {"units": false, "project": "save-load"} -->
```

| Option | Default | Effect |
| --- | --- | --- |
| `navToggle` | `true` | The mobile navigation toggle button. |
| `navStyle` | none | An inline style on the nav bar (Field View's bare header). |
| `settings` | `true` | The settings button and menu. |
| `compact` | `true` | The Compact Mode toggle. |
| `units` | `true` | The Units select. |
| `help` | `true` | The Site Help button. |
| `project` | `"all"` | Project buttons: `"all"`, `"save-load"`, or `"none"`. |

Page-specific controls stay in the page, inside slots the generator keeps verbatim:

```html
<!-- page-shell -->
  <!-- page-shell:nav-extra -->
  <button id="sidebar-toggle">...</button>          <!-- start of the nav bar -->
  <!-- /page-shell:nav-extra -->
  <!-- page-shell:settings-extra -->
  <label><input type="checkbox" id="debug-toggle"> Debug Mode</label>   <!-- end of the settings menu -->
  <!-- /page-shell:settings-extra -->
...
<!-- /page-shell -->
```

## Changing the shell

1. Edit `src/pageShell/pageShellTemplate.mjs`.
2. Run `npm run build:page-shell` to rewrite every page.
3. `npm run lint` runs `npm run check:page-shell`, which fails when any page differs from the template. `tests/pageShell.test.mjs` also checks that every app page uses the shell, and that only the sign-in and offline pages go without it.

At runtime `src/components/navigation.js` builds the navigation links, brand, project actions and search, and `site.js` groups the settings controls into Project, Preferences, Tools and Account sections. The static markup only supplies the controls those scripts work with.
