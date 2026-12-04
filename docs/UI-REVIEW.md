# Interface review (roadmap 0.8 milestone 22)

Written 2026-12-04 from the Linux GUI check: the bundled app on a private Xvfb display (1100×760
window), driven by accessible name (`.work/gui/tour.sh`), with the scripted mock model, a test
`DAD_HOME` and a test user home. The tour visits the startup state, a chat with the compact
activity view, the permission and model menus, the Activity panel, the folder menu, the Agents
overview, an agent's detail, the builder drawer, the Canvas list and a canvas document,
Settings (top, middle, bottom), About and the new-chat agent menu: 16 screens, each in light and
in dark. The screenshots are kept out of git (they are large and show local paths): before shots in
`.work/gui-m22/before/{light,dark}/`, after shots in `.work/gui-m22/after/<preset>-<theme>/` for
blue, graphite and rose in light and dark, plus keyboard-focus and restart shots in
`.work/gui-m22/after/`.

## Rules

1. One spacing scale (4 px steps), one type scale (11, 12, 13 px and the 18 px dialog title; regular
   and semibold).
2. Related controls grouped in sections with a heading; one primary action per view.
3. Aligned edges and consistent paddings in lists, cards, dialogs and the sidebar.
4. Every interactive element with hover, focus-visible, active and disabled states.
5. One icon size and stroke; icons with a text label or tooltip and an accessible name.
6. Empty, loading and error states with a sentence and the next action.
7. Long names, paths and model ids truncated with the full value on hover, never wrapping the
   layout; window widths from 900 px up.
8. Colours only from the tokens; native controls follow the theme.

## Findings

Each finding: id, rule, screen, must/should, what was seen (before shot), the fix and its pin
(after shot, test).

| Id | Rule | Screen | Level | Before | Fix | Pinned by | State |
|---|---|---|---|---|---|---|---|
| A1 | 8 | Agents, Canvas (dark) | must | The Folder select is a white box with grey text (`before/dark/07-agents-d.png`). | `color-scheme: light` / `dark` on the token sets, so native controls follow the theme. | `test/accent.test.ts` (color-scheme); `after/blue-dark/09-canvas-x.png` | closed |
| A2 | 7 | Agents with the builder drawer | must | The agent detail is squeezed to ~180 px, tool chips one per line (`before/light/08b-builder-l.png`). | With the drawer open in a pane narrower than 56rem the agent list steps aside. | `after/blue-light/08b-builder-bl.png` | closed |
| A3 | 6 | Agents, nothing chosen | should | A bare line of grey text, unlike every other empty screen (`before/light/07-agents-l.png`). | `EmptyState` with an icon and the title "No agent selected". | `after/blue-light/07-agents-bl.png` | closed |
| H1 | 7 | Chat header | must | With the Activity panel open the bar wraps into a second, ragged row; in the builder drawer into three (`before/light/05-activity-l.png`, `before/dark/08b-builder-d.png`). | Two fixed rows (title and state; model, permission, usage and actions); menu labels truncate; menus open to the right of their button; usage hidden below a 32rem-wide bar. | `test/components.test.tsx` (truncate, left-0); `after/blue-light/05-activity-bl.png` | closed |
| H2 | 1 | Chat header | should | The usage label is monospace with wide letter spacing, the only mono text in the bar. | Sans with tabular digits. | `after/blue-light/02-chat-bl.png` | closed |
| G1 | 2 | Settings | must | The dialog is titled "Providers" (and the gear's tooltip says so) though it also holds web search and instructions; no theme control although `settings.json` has `theme` (`before/light/11-settings-l.png`). | Visible title "Settings"; Appearance first; Providers, Web search and Instructions as `h3` sections with an icon. | `test/appearance.test.tsx`; `after/blue-light/11-settings-bl.png` | closed |
| G2 | 8 | Whole app | must | `theme` in `settings.json` was never applied: the app followed the system scheme once at start. | Theme and accent painted at start, on every change, on a system change and on another window's write. | `test/appearance.test.tsx`; GUI: 5 outside writes repainted (`dad.log` "appearance: … (changed in another window)"); restart shot | closed |
| S1 | 7 | Sidebar chat list | should | Titles and dates cut at ~110 px ("Mock title stage…", "12/4/202…") because the hidden row actions keep their space (`before/light/02-chat-l.png`). | The actions lie over the row's end and show on hover or keyboard focus. | `test/components.test.tsx`; `after/blue-light/02-chat-bl.png`, `after/focus-chat-icons.png` | closed |
| S2 | 5 | Sidebar search | should | "Messages" is a text button among icon toggles and reads as a label. | An icon toggle (text-search) with the same accessible name and tooltip. | `test/components.test.tsx` | closed |
| B1 | 7 | About | should | Paths break mid-word over two lines (`before/light/14-about-l.png`). | One line, truncated, full path on hover. | `after/blue-light/14-about-bl.png` | closed |
| O1 | 1 | OpenUI HorizontalBarChart | must | A chart with a few rows is a thin strip: 14-unit rows and 10-unit labels in a 600-unit picture (a known issue carried into this milestone). | Rows of at least 28 units, labels of 12, at least 120 units tall. | `test/charts-size.test.tsx` (failed at 52 before the fix) | closed |
| C1 | 8 | Inputs | must | Input borders at 1.4–1.6:1 against the background (the contrast test's first run). | `--input` retuned to 3:1 in light and dark. | `test/accent.test.ts` | closed |

Open "should" findings (not fixed in 0.8.0):

- In the builder drawer (about 360 px wide) the model and permission labels truncate to a few
  letters ("Def…", "As…"); the full value is in the tooltip and the menu.
- Each "New agent" click starts a new, empty builder chat; unsent ones stay in the chat list.
- Settings sections are long on one page; there is no section index.

## Accent presets

`blue` reproduces the look before 0.8 (same hues: accent 255°, neutrals 260°; only the input
borders changed, C1). Checked in the GUI in light and dark for blue, graphite and rose; the
contrast test covers all eight presets in both themes.
