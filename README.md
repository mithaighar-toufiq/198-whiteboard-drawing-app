# #198 Whiteboard Drawing App — Advanced

Part of the TOUSI 280 plan (Advanced 48, #153-200).

Built by MITHAIGHAR TOUFIQ

## What it does
- 1600x1000 canvas whiteboard, works offline from `file://`, zero external assets.
- Tools: pen, brush (adjustable opacity), eraser, line, rectangle, circle,
  arrow (with live preview while dragging), text placement, flood fill, pan.
- 10-colour palette plus custom colour picker, stroke size 1-40px,
  optional filled shapes, text size options.
- Undo/redo (buttons and Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y), clear board.
- Zoom in/out/fit; pan tool drags the view when zoomed.
- Save named boards to a gallery in `localStorage` (JPEG snapshots to save
  space), load or delete them, and export the current board as a PNG download.
- Storage failures (quota/full) are reported honestly instead of failing silently.

## Honest limits
- Saved boards live only in this browser's localStorage; clearing site data
  deletes them. Browser storage quotas mean only a limited number of boards fit.
- Gallery saves are JPEG (slight quality loss); the Export PNG button gives a
  full-quality PNG of the current board.
- The eraser paints white (the board background), it does not make pixels
  transparent. Single-user only — no live collaboration.

## Files
- `index.html` — layout and toolbar
- `style.css` — teal/amber theme, responsive
- `script.js` — drawing engine, history, fill, gallery (exposes `window.WB`)
