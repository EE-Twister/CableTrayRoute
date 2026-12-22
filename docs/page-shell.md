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

## The page list: names, menu and search

`src/components/navRoutes.js` is the one list of pages. Each entry holds the page's file, name (`label`), menu section and group, icon, and search words (`keywords`).

- **Name.** The menu, breadcrumbs, tool search, dashboard and study lists show `label`. The page's `<h1>` and `<title>` must match it: `<title>Name — CableTrayRoute</title>`. Put a longer description in a `<p class="page-subtitle">` under the heading. When you rename a page, add the old name to `formerly`, so that it can still be found. File names stay as they are.
- **Menu.** `src/components/navMenu.js` builds the menus. A section with groups opens across the header with one block per group. Tab and Enter work as on any link, the arrow keys move through the links, and Escape closes the menu and returns to its button. At 960 px and narrower, the side menu shows the same groups in one column.
- **Search.** `src/components/commandPalette.js` (Ctrl+K, or **Search tools**) searches every page in the list and a few commands. `src/components/toolSearch.js` ranks them: names first, then old names and keywords, then likely misspellings, which appear only when nothing fits clearly. With no match, it offers the closest pages and the full list.

A new page needs one entry in `navRoutes.js`. Give it the words an engineer would type, such as synonyms, abbreviations and standard numbers. `tests/pageNames.test.mjs` fails when a page is missing from the list or its names differ, and `tests/toolSearch.test.mjs` checks what common searches find.
