---
name: skryba-visual-check
description: Look at Skryba's interface after a change by taking headless-browser screenshots of the demo build on desktop and phone sizes, in light and dark themes, and checking for horizontal overflow and console errors. Use after any change to views, layout, charts or styles, before reporting interface work as done. Not a replacement for the test suite or for trying the app on a real touch device.
---

# Seeing the interface before calling it done

Tests prove behaviour, not layout. After interface work, build the demo and look
at the changed views; most layout faults (clipped toggles, truncated labels,
overlapping chart labels, a header that no longer fits a phone) show only in a
rendered page.

## How

```
pnpm build:demo
PLAYWRIGHT_CORE=<dir of playwright-core> \
  node .agents/skills/skryba-visual-check/scripts/shoot.mjs <output dir> '<jobs JSON>'
```

The script serves `apps/web/dist-demo` under the demo base path, opens each job
in Chromium and writes `<name>.png`. It needs `playwright-core` with a Chromium
it has installed; the repository does not depend on it, so point
`PLAYWRIGHT_CORE` at a copy that exists on the machine. Write screenshots to a
temporary directory, not into the repository.

A job is `{ "name", "hash", "w", "h", "dark", "prefs", "steps" }`:

- `hash` is the route, for example `#/statystyki`, `#/ustawienia/pisanie`,
  `#/zebrane`, `#/z/<collection>`; routes are in `apps/web/src/lib/router.ts`.
- `w`/`h` default to 1440×900. Take a phone pass at 390×844 and, for crowded
  headers, 360×740.
- `prefs` presets device settings (palette, editor font and size).
- `steps` run in order: `{ "click": "accessible name", "role": "button" }`
  (toggle items are `radio`, tabs are `tab`), `{ "files": "css selector",
  "path": "file" }` for file inputs, `{ "hover": "css selector" }`,
  `{ "scroll": "css selector", "y": 800 }`, `{ "wait": 3000 }`.

Each line of output says whether the page overflows horizontally and whether
the console reported errors; the exit code is non-zero when either happened.
Then open the images and read them: the script cannot judge whether a label is
cut off or two elements collide.

## What to cover

- Every view the change touched, in light and dark, on desktop and phone.
- States, not only the default: an opened menu or dialog, a hovered chart
  column, the bottom of a long page, an empty collection.
- For charts: axis labels that fit, a legend for two or more series, readable
  tooltips. Series colours in `styles.css` were validated for colour-vision
  deficiency in both themes; re-validate when changing them.

## Limits to state in the report

The demo runs on invented data with a fake backend, so server behaviour, real
library sizes and touch interaction stay unverified. Name them as not checked
rather than implying the screenshots covered them.
