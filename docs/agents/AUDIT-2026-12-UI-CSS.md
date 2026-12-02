# Audit: UI accessibility, focus and dead CSS (P819)

Read-only audit of `src/ui/*.jsx`, `src/ui/panels/*.jsx`, `src/styles.css`, `src/Stage.jsx` and `src/App.jsx` at `e6ca8b8d`. No source file, test or changelog was changed.

Count: 0 High, 3 Medium, 7 Low. No finding is a crash or a data loss. Every finding below is a bug, an accessibility gap or confirmed dead CSS. None asks for a look change.

Method: a script scanned every class token in `src/styles.css` against all of `src/**/*.{js,jsx}` (literal and `is-${...}` template classes). A second script collected every literal `id`, `aria-controls`, `aria-labelledby` and `aria-describedby` in `src/**/*.jsx`. The rest was read from the code with grep and line reads. Nothing was run in a browser, so focus findings follow the code path and are not seen on screen. I did not read all 12,011 lines of CSS or every file in `src/ui/` line by line. The Escape, dialog, timer and `outline: none` sites were all checked.

## Checked and clean

- Timers: every `setTimeout`, `setInterval` and `requestAnimationFrame` in `src/ui`, `src/Stage.jsx` and `src/App.jsx` has a matching clear in the same effect or unmount path (counts match except where a file clears more than it sets).
- Duplicate ids: the scan flagged `hud-log-drawer`, `hud-dock-costs` and `mr-mcp-run-server`. All three are false alarms. The Hud pairs sit in the exclusive `!wide` and `wide` branches (`src/ui/Hud.jsx:1001`, `1167`), and the MCP pair is one `select` or `input` ternary (`src/ui/McpSettings.jsx:598`, `611`).
- Missing ARIA targets: every literal `aria-controls`, `aria-labelledby` and `aria-describedby` points at an id that exists.
- Hud help dialog, Launcher, SetupCard and the confirm cards use `useDialogFocus` and restore focus to the opener.

## Medium

### UI-1: ModelPicker never closes on an outside click or when focus leaves

File: `src/ui/ModelPicker.jsx:403` (trigger), `:416` (popover), `:377` (`onRootKey`).

What happens: the popover closes only on Escape, a pick, or a second click on the trigger. There is no pointer, focus-out or blur handler (grep for `pointerdown`, `mousedown`, `focusout` and `onBlur` in the file finds none). A user who clicks elsewhere or presses Tab out of the list leaves it open over the page. The inline form opens upward over the strip, so it can cover other controls.

Verification: grep above, plus reading the render. Not seen in a browser.

Fix brief: close on `focusout` when the new focus target is outside the picker root, and on a `pointerdown` outside it. Keep Escape as it is. Add one test in the picker's existing test file.

### UI-2: Sessions overlay is `aria-modal` but has no focus management

File: `src/ui/Hud.jsx:1278` to `1283` (overlay), `:231` (the only `useDialogFocus` call in this file, for help).

What happens: below the wide layout, the Sessions overlay is `role="dialog" aria-modal="true"`. Nothing moves focus into it, traps Tab, or returns focus to the opener on close. Tab walks into the room behind it, which a modal tells assistive tech is inert. Escape works, through the window handler at `:621`.

Fix brief: give the overlay a ref and call `useDialogFocus(!wide && sessionsOpen, { containerRef })` with the Sessions button as the opener. Test the opener restore the way the help dialog is tested.

### UI-4: Stacked dialogs fight over Tab

File: `src/ui/dialogFocus.js:56` to `:76`.

What happens: each open dialog adds its own `window` keydown listener. With two open at once, the outer one sees `document.activeElement` outside its container and calls `preventDefault()` then `list[0].focus()`, which pulls focus out of the inner dialog. Both listeners run on every Tab. Hooks that can hold two at once: `src/ui/EndpointsPanel.jsx:191` and `:192` (`quickConfirm` and `confirm`), `src/ui/McpSettings.jsx:223` and `:224`, `src/ui/OrchestratorChat.jsx:202` to `:204`, `src/ui/SearchSettings.jsx:87` and `:88`. Whether the UI can ever open two of a pair together is not proven. Each pair looks mutually exclusive by state, so this is a latent bug.

Verification: read `dialogFocus.js` only. Plausible, not reproduced.

Fix brief: keep a module-level stack of open containers in `dialogFocus.js` and let only the top entry handle Tab. Test with two containers mounted and Tab pressed in the inner one.

## Low

### UI-3: Review rows are clickable `div`s with no role or focus ring

File: `src/ui/panels/ReviewsPanel.jsx:748`.

What happens: `<div className="review-row" onClick={() => handleRowClick(review)}>` has no role, no `tabIndex` and no key handler. The expand button inside it (`:766`, `aria-expanded={isSelected}`) calls the same handler, so a keyboard user can still reach the diff. What is left is a pointer-only target that a screen reader reads as plain text. This is Low.

Verification: read `:748` to `:775`. Not run.

Fix brief: keep the row click as a pointer convenience and add a test that Enter on the expand button toggles the diff. Making the whole row a button changes markup, so ask first.

### UI-5: ModelPicker steals focus when the pins finish loading

File: `src/ui/ModelPicker.jsx:284` to `:300`.

What happens: the effect that focuses the search box lists `pinsReady` in its dependencies, and it sets `pinsReady` to true itself. After the pin list arrives, the effect runs again and calls `searchRef.current.focus()`. A user who already tabbed to the sort select or an option loses focus to the search box mid-use.

Fix brief: split the focus call into its own `[open]` effect and keep the pin read in the other.

### UI-6: Trigger says `listbox`, popover is a `dialog`, options hold buttons

File: `src/ui/ModelPicker.jsx:392` and `:400` (`aria-haspopup="listbox"`), `:416` (`role="dialog"`), `:445` and `:466` (`role="option"` around `button`s), `:484` (pin button inside the option).

What happens: the popup the trigger announces (`listbox`) is not the element it opens (`dialog`). The `listbox` inside it holds `role="option"` rows that contain two interactive buttons each, which is not valid ARIA, and the arrow-key highlight (`active`) is only a class, with no `aria-activedescendant`. Screen reader users get a mismatch and cannot follow the highlight.

Fix brief: set `aria-haspopup="dialog"` on both triggers, and set `aria-activedescendant` on the search input to the active row's id. Do not restructure the rows without the owner's word.

### UI-7: RepositoryPanel confirm has no focus move and no Escape

File: `src/ui/RepositoryPanel.jsx:350`.

What happens: the confirm is `role="dialog"` with no focus move, no Escape (the file has no `Escape` key handler), and no `useDialogFocus`. After pressing the action, focus stays on the button that opened it, and a screen reader is not told a confirm appeared. It is inline and not modal, so there is no trap. The form error at `:330` is a plain `<p>` with no `role="alert"`, so a failed submit is silent to assistive tech.

Fix brief: call `useDialogFocus(Boolean(confirm), { containerRef, trap: false })`, close on Escape when `busy === ''`, and add `role="alert"` to the error paragraph.

### UI-8: Notice maps Escape to a retry

File: `src/ui/Notice.jsx:28` to `:35`.

What happens: a window Escape listener calls `onLive ?? onConnect ?? onRetry`. When only `onRetry` exists, Escape reconnects. It also ignores `event.defaultPrevented` and the target, so Escape pressed in an input or a nested dialog on the same page runs it too.

Fix brief: call only `onLive` or `onConnect` on Escape (a leave, not a retry), and return when `event.defaultPrevented` is set. Add a test for the retry-only case.

### UI-9: Guide closes without restoring focus

File: `src/ui/Guide.jsx:152` (focus in), `:175` to `:200` (Escape and Tab), no opener restore.

What happens: the Guide moves focus to its action button, traps Tab among its buttons, and on close leaves focus on `body`. The same Escape also reaches the window handler at `src/ui/Hud.jsx:621`, which closes help, health, settings, menu and sessions at once, so one Escape can close the Guide and the panel under it.

Fix brief: record `document.activeElement` on mount and restore it in `finishClose`. In the Guide's Escape branch call `event.stopPropagation()` so the Hud handler does not also run.

### UI-10: Pin save failure keeps the local change

File: `src/ui/ModelPicker.jsx:344` to `:353`.

What happens: `setPins(next)` runs before `client.saveModelPins`. On failure the alert says "The pin could not be saved." but the star stays set, so the list shows a pin the bridge does not hold, until the picker reads pins again.

Fix brief: in the `catch`, call `setPins(previous)`. Add a test with a rejecting `saveModelPins`.

## Dead CSS

The scan found 49 class tokens in `styles.css` with no literal use in `src/`. Of those, 34 are `is-*` state classes built by templates such as `is-${tone}` (see `src/ui/Hud.jsx:116`, `src/engine/cards.js:679`, `src/engine/terminals.js:296`) and are not dead. The `hud-strip` base class is used. The rest, checked with a second grep, are:

| Selector | CSS line | Evidence | Verdict |
| ---- | ---- | ---- | ---- |
| `.hud-status-value` | `src/styles.css:1086` | No match in `src/`, `tests/`, or `index.html` | Dead. Remove the rule. |
| `.transport-lanes` | `:2566` | No match anywhere. `.transport-spend` in the same rule is a separate selector | Dead. Drop only `.transport-lanes` from the list. |
| `.endpoints-url` | `:10050` | No match anywhere. Its siblings in the list are used | Dead. Drop only `.endpoints-url` from the list. |
| `.mr-family-indent` | `:9809` | No match anywhere | Dead. Remove the rule. |
| `.mr-model-pop-head`, `.mr-model-search`, `.mr-model-group`, `.mr-model-choice`, `.mr-model-choice-name`, `.mr-model-choice-id` | `:10764` to `:10813` | No match in `src/` or `tests/`. `ModelPicker` uses `mr-picker-*` instead | Dead. Remove the six rules, including `.mr-model-search:focus` at `:10783`. |
| `.hud-strip-settings` | `:7669`, `:7681` | `tests/guide.test.js:271` asserts the name is absent from the Guide HTML | Dead. Remove both rules. |
| `.mr-ladder` as a scope for `.mr-ladder .mr-side-head` | `:10549` to `:10583` | No `mr-ladder` class in `src/`. Test hits are only temp-dir prefixes | Dead. Remove the rules scoped under it. |

Kept on purpose, not dead:

- `.mr-side-switch`, `.mr-side-switch-knob`, `.mr-family-vline` and `.mr-family-hline` are named in `tests/layout-css.test.js:344` to `:348` and `:429` to `:445`. The test treats them as decorative selectors that the CSS must keep. They have no `src/` user. That test and the CSS disagree with the code. Decide with the owner whether to delete the selectors and the test lines together.

Fix brief (dead CSS): delete the selectors in the first four rows and the model, strip and ladder rows in one change. Run `npx vitest related --run tests/layout-css.test.js tests/guide.test.js` and `npm run build`. Do not change any live rule.

## Outline notes (no change proposed)

Eleven rules set `outline: none`. Ten of them replace it with a `border-color` change on `:focus` (for example `src/styles.css:7396`, `:8682`, `:10783`, `:11557`) or with a rail-level `:has(:focus-visible)` rule (`:8501`). The exception is `.mr-assistant-input` (`:4812`, `:4825`), the terminal prompt, where the only cue is the caret. I did not call it a bug, because a caret is the normal cue for a prompt and changing it is a look change.

## Could not verify

- No browser run, so no finding was seen in a rendered page. UI-1, UI-2, UI-5 and UI-9 are the ones most worth a quick look by eye.
- UI-4 is not shown reachable.
- `src/Stage.jsx` and `src/App.jsx` were read only at their key handlers (`Stage.jsx:98` to `:125`) and timer pairs. Their Escape flow, `handleRoomKey`, returns early on any open dialog, which is correct.
- Dynamic class construction outside the `is-${...}` pattern (for example `classList.add` with a variable) was searched by grep only. The one `classList` use found, `src/engine/cards.js:1683`, uses `is-failed`.

## The orchestrator's corrections

Verified against `src/` and `src/styles.css` and accepted all items (keeping the intentionally retained decorative rules tested by `tests/layout-css.test.js`):

- UI-1, UI-2, UI-4, UI-5, UI-6, UI-7, UI-8, UI-9, UI-10 and the confirmed Dead CSS deletions are briefed together as **P824** on `claude3`.
- UI-3 (review row Enter test, without changing markup) and the decorative CSS test question are deferred.
