# Minesweeper hint

<p align="center">
  <img src="docs/popup.png" alt="Minesweeper hint popup" width="280">
</p>

A Chrome extension for [minesweeper.online](https://minesweeper.online/). It reads the board, solves what can be solved, and paints plain colored dots directly on the cells:

| Dot | Meaning |
| --- | --- |
| Magenta `#e01bff` | Safe to click (left-click) |
| Orange `#ff7a00` | Deduced mine — place a flag (right-click) |

Both colors sit outside the board's number palette (blue, green, red, dark blue, dark red, teal, black, gray) and the red flag, so they pop on the gray cells. Dots are solid circles in one color — no glow, no pulse, no animation. The solver never guesses; if nothing is forced, the board stays clean. It only hints; it never clicks for you.

## Install

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select this folder (`Minesweper`).
4. Open any game at `https://minesweeper.online/` — the dots appear on the board.

Works in Edge too (`edge://extensions` → Load unpacked).

## Using it

- **Click the toolbar icon** to open the extension popup. Nothing floats over the page — the board stays clean.
- **HINTS** — master switch for the dots.
- **SHOW SAFE** — show or hide the magenta safe dots.
- **SHOW MINE** — show or hide the orange mine dots. The two can be toggled independently, so you can watch only mines or only safe cells.
- **KEYBIND** — click the keybind button, then press a key combination to toggle hints from the page (e.g. `Ctrl+K`, `Alt+Shift+S`, or a bare `F2`). `Esc` cancels. A non-F-key combo needs at least one modifier (Ctrl/Alt/Shift/Meta). Default: `Alt+Shift+S`.
- All settings live in `chrome.storage.local` and apply instantly to every open game tab.
- The popup shows live status:
  - `2 mines · 3 safe` — reflects only the dot types currently enabled
  - `nothing forced` — no safe cell or mine is forced yet (no guess dots, by design)
  - `dots hidden` — both show toggles are off
  - `board finished`, `board cleared`, `waiting for a board`, `not on a minesweeper game`
  - `flag mismatch — check your flags` when your flags contradict the numbers
- Magenta-safe dots: open those cells. Orange-mine dots: flag those cells. Both can show at once, including multi-step chains.
