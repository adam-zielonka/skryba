---
name: skryba-visual-check
description: Look at Skryba's interface after a change by taking headless-browser screenshots of the demo build on desktop and phone sizes, in light and dark themes, and checking for horizontal overflow and console errors; or measure every reachable view at phone size (does it fit, is anything cut, covered, too small to tap, under the notch or the home indicator). Use after any change to views, layout, charts, styles or shared interface components, before reporting interface work as done, and when asked whether the app fits a phone. Not a replacement for the test suite or for trying the app on a real touch device.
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

A job is `{ "name", "hash", "w", "h", "dark", "prefs", "dataSaver", "steps" }`:

- `hash` is the route, for example `#/statystyki`, `#/ustawienia/pisanie`,
  `#/zebrane`, `#/z/<collection>`; routes are in `apps/web/src/lib/router.ts`.
- `w`/`h` default to 1440×900. Take a phone pass at 390×844 and, for crowded
  headers, 360×740.
- `prefs` presets device settings (palette, editor font and size).
- `steps` run in order: `{ "click": "accessible name", "role": "button" }`
  (toggle items are `radio`, tabs are `tab`), `{ "tap": "css selector",
  "nth": 1 }` to click an element without a stable name (a row of the history
  list), `{ "fill": "css selector", "text": "5" }` (types into a field and
  leaves it, because settings fields save on leaving),
  `{ "press": "Control+Enter" }` (a key, sent to the field filled last),
  `{ "files": "css selector", "path": "file" }` for file inputs,
  `{ "hover": "css selector" }`, `{ "scroll": "css selector", "y": 800 }`,
  `{ "into": "css selector" }` (scrolls that element to the middle of the
  screen, whatever container holds it: the settings and statistics windows
  have two scrolling areas, so a container selector easily picks the wrong
  one), `{ "go": "#/statystyki" }` (moves to another route without reloading:
  the demo keeps its state in memory, so what earlier steps changed stays and
  a reload starts over), `{ "offline": true }` to cut the network and `false`
  to bring it back, `{ "wait": 3000 }`. A step may carry its own `"wait"`
  (milliseconds after it), for an answer that takes a moment.
- `dataSaver` makes the browser report the data-saver setting: the app then
  keeps the list of a text's versions on the device but not their texts, which
  is how to see a history with versions missing.

States without network work in the demo because its fake server follows the
browser: with the network cut, sending and reading history fail as they would
against a real server. The history of a text reaches the device a second and
a half after the text is opened online, so wait about three seconds before
cutting the network.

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

## The phone pass

Screenshots of a few views do not answer "does everything fit on a phone": the
faults sit in opened menus, in forms nobody photographed, at the end of a long
list. `scripts/phone/` walks the demo instead and measures each state.

```
pnpm build:demo
export PLAYWRIGHT_CORE=<dir of playwright-core>
node .agents/skills/skryba-visual-check/scripts/phone/crawl.mjs <out>/crawl     # about 20 minutes on 2 CPUs
node .agents/skills/skryba-visual-check/scripts/phone/scenes.mjs <out>/scenes   # about 4 minutes
pnpm build && node .agents/skills/skryba-visual-check/scripts/phone/empty.mjs <out>/empty   # about a minute
node .agents/skills/skryba-visual-check/scripts/phone/report.mjs <out>/crawl --skip='cel-ponizej|skrocony|pasek-przewijany|natywna-kontrolka'
node .agents/skills/skryba-visual-check/scripts/phone/sheet.mjs <out>/scenes <out>/sheet.png 0059,0060,0072k --cols=3
```

- `crawl.mjs` opens every start address in a fresh browser context, taps each
  control that was not there before the previous tap (so it goes into menus,
  dialogs and lists, three taps deep) and records every distinct state.
- `scenes.mjs` holds the states a robot cannot reach: text typed into fields,
  photos and a recording picked from files, tool answers, long titles and
  names, the longest notices, the smallest and largest editor font. Add a scene
  when a new form or state appears; the scenes rely on the demo library. The
  exit code is non-zero when a scene could not be played, which usually means
  an interface text it taps has changed: fix the scene, do not skip it. A
  notice shown while a dialog or the search window is open lies outside that
  layer, so Radix hides it from the accessibility tree: `getByRole` does not
  find its buttons there. Locate them with `[data-notice] button` instead.
  Dragging with a finger is a scene too (`fingerToBottom`): Playwright's `tap`
  cannot hold and move, so the touch goes through CDP. Those scenes fail when
  the row in hand lengthens the page, which is how a list runs away from under
  the finger; a screenshot taken after the drop does not show it.
- `empty.mjs` covers what the demo cannot show, because the demo is never
  empty and always has Claude: empty views, a first collection and a first
  text, tools and captures without Claude or dictation, work without network
  and with the server gone (including the disk-space group in settings and the
  history of a text with a version still waiting to be sent). In its
  no-network step the browser fails new requests but keeps the live channel
  open, so the app still believes it is connected; the states of a closed
  channel are in the scenes and in the live check. It starts the built server
  itself on a free local port with an empty temporary library, sign-in off and
  no keys, and stops it and deletes that library when done. It never touches
  an existing library.
- `report.mjs` groups what was measured by kind and element. Read the kinds
  that mean "does not fit" first: `strona-szersza-niz-ekran`,
  `przewija-sie-w-poziomie-niechcacy`, `tekst-uciety-*`, `element-uciety`,
  `podpowiedz-nie-miesci-sie`, `podpowiedz-ucieta-na-iphonie`,
  `pole-z-pismem-ponizej-16`, `pole-daty-z-natywnym-wygladem`,
  `pod-wycieciem-ekranu`, `w-pasie-wskaznika-u-dolu`, `warstwa-poza-ekranem`,
  `napis-w-dwoch-wierszach-ciasno`. `zasloniety` is usually a notice, a sticky
  toolbar or a sticky month header doing its job: look at the screenshot.
- `sheet.mjs` puts chosen screenshots side by side, so a dozen states can be
  read in one image. Instead of a state number it takes a file name in the
  directory, so it also works on what `shoot.mjs` wrote.

A clean report still lists three things, left as they are on purpose: centred
dialogs that end a few pixels inside the home-indicator band but above the
indicator itself (`warstwa-w-pasie-wskaznika`), the "Wyjdź ze skupienia" button
over text scrolled beneath it (`teksty-nachodza-na-siebie`; the button has a
background on narrow screens), and the strips that scroll sideways by design
(`pasek-przewijany-w-poziomie`: editor tools, search filters, the statistics
header and table).

Profiles (`--profile`): `pwa` is the installed app on an iPhone mini (375×762
under the status bar, 34 px of home indicator at the bottom); `safari` the same
page in a Safari tab (375×629); `landscape` the phone turned (812×375, 50 px of
notch on each side, and at that width the app shows its desktop layout with the
sidebar); `keyboard` and `small` are a short and a narrow viewport. The safe
areas are set through CDP (`Emulation.setSafeAreaInsetsOverride`), so
`env(safe-area-inset-*)` in the stylesheet has real values.

Measure after a rebuild, not before: the run serves `apps/web/dist-demo` as it
is, and a rebuild in the middle of a run mixes two versions. When `main` moved
since the branch started, rebase first; a pass on the old base says nothing
about what arrived meanwhile.

What the pass cannot see, because Chromium is not Safari: the look and size of
native iOS controls (date and time fields, `<audio controls>`, pickers), the
zoom iOS applies when a field with text under 16 px gets focus, and the
on-screen keyboard. Those are modelled from WebKit's rules in
`scripts/phone/inpage.js`, not observed. Rules that came out of it are in
`AGENTS.md` (the "Telefon" entry) and `apps/web/test/phone.test.tsx`.

## Limits to state in the report

The demo runs on invented data with a fake backend, so server behaviour, real
library sizes and touch interaction stay unverified, and so does everything iOS
draws itself. Name them as not checked rather than implying the screenshots
covered them.
