# PaintApp

A Paint-style image editor for Windows (Electron + React + TypeScript). Everything you draw stays an editable object: strokes, lines, arrows, shapes, text and images can be selected, moved, resized, rotated, recoloured and reordered at any time. Pixel operations (region selection, eraser, fill) work like Paint and only turn the touched parts into image pieces.

```bash
npm install
npm run dev        # development with hot reload
npm run build && npm start   # production build
npm run test:all   # typecheck + unit tests + Playwright e2e tests
```

![PaintApp](docs/screenshots/overview.png)

## Quick guide

### Tools (left strip)

| Key | Tool | Notes |
| --- | --- | --- |
| V | Select | Click an object, drag to move, handles resize (Shift keeps the aspect, Alt from the centre), the top handle rotates (Shift snaps to 15°). Shift+click adds to the selection, dragging on empty space marquee-selects, Alt+drag moves a copy, arrow keys nudge. Double-click text to edit it. |
| M | Rectangle select | Paint-style: drag an area. Objects fully inside are selected as they are; objects cut by the edge are split into an inside and an outside image piece. Drag the selection to move it, Delete removes it, Crop crops the canvas to it. |
| Q | Free-form select | Same with a lasso. |
| B | Brush | Pen, Marker (translucent, multiplies), Calligraphy (angled nib), Spray. Shift draws a straight line. |
| Y | Highlighter | The brush with its own options: starts as a wide (24 px) yellow marker. Its colour, width, opacity, brush kind and line style are kept apart from the other tools and restored on the next start. |
| E | Eraser | Pixels: erases through everything it touches (touched vectors become images with a hole). Objects: removes whole objects. |
| G | Fill | Flood-fills the area under the cursor (tolerance in the options bar). On a shape, line or text it recolours the object (Shift forces that). Right-click fills with Colour 2. |
| I | Colour picker | Left-click picks Colour 1, right-click Colour 2; returns to the previous tool. |
| T | Text | Click to place text, type, Ctrl+Enter or click outside to finish. Font, size, bold/italic/underline/strike, alignment and background in the options bar. |
| L / A | Line / Arrow | Shift snaps to 45°. A selected line has endpoint handles and a middle handle that bends it into a curve. Arrow heads at both ends: arrow, triangle, diamond, circle, bar. |
| U | Shape | 20 shapes (rectangles, ellipse, triangles, diamond, polygons, stars, block arrows, heart, lightning, cross, callouts). Outline / Fill / Both, line style, corner radius. |
| P | Polygon | Click the corners, double-click or Enter to finish, click the first point to close. Vertices stay draggable when the polygon is selected. |
| Z / H | Zoom / Hand | Ctrl+wheel zooms at the cursor, Space+drag or the middle button pans, Ctrl+0 fits, Ctrl+1 is 100%. |

### Colours

Colour 1 (outline / text / pen) and Colour 2 (fill / right-click) with a palette, recent colours and a popover picker (HSV square, hue and opacity sliders, hex and RGB fields). X swaps the two. With a selection, changing any option in the options bar applies it to the selected objects.

### Side panel

**Layers** lists every object (top first) with a thumbnail: click to select, drag to reorder, eye to hide, lock to protect, double-click to rename. **Properties** edits position, size, angle, opacity, colours, line width, fonts, alignment to the canvas or to each other, and the canvas itself (size, background colour or transparent). **History** lists every step; click one to go back or forward.

### Screenshots

**Screenshot ▾** in the toolbar (or Ctrl+Shift+R / W / F): a region drawn on a frozen copy of the screen, a window from a list with thumbnails, or a whole screen; optional delay and hiding of PaintApp. The capture lands on the current canvas (which grows to fit) or in a new tab.

The region overlay can always be left: **Esc** (from any window, it is a global shortcut while the overlay is up), a **right-click**, the **Cancel** button in the hint, or Esc in the PaintApp window. If nothing happens, the overlay closes itself after 60 s (`PA_OVERLAY_TIMEOUT_MS` changes that) and the PaintApp window comes back; starting PaintApp a second time while the overlay is up also ends it.

### Copy text from a picture (Windows)

**Text** in the toolbar (or **Ctrl+Shift+T**, or *Recognize text* in the right-click menu) reads the text of the picture, or of the region selected with Rectangle / Free-form select. The picture dims and every recognized word gets a frame, like the text actions of the Snipping Tool:

- drag across words to select them (Shift+click extends), double-click selects a line, **Ctrl+A** selects everything;
- **Ctrl+C** copies the selected words, or all the text when nothing is selected; the panel has *Copy all* and *Show text* (the whole text in a box);
- the wheel, the middle button and Space+drag still zoom and pan; **Esc** clears the selection, a second Esc (or Text again, or ×) closes the text.

**Screenshot ▾ → Region to text…** takes a region of the screen into a new tab and reads its text right away.

The recognition runs on the computer, nothing is sent anywhere. It uses the engine of the Windows **Snipping Tool** when the Snipping Tool is installed (`oneocr.dll`: very accurate on screen text, recognizes the languages by itself, Russian and English mixed included); Windows does not let other programs load it from the Snipping Tool's folder, so PaintApp copies its three files (~110 MB) into `%APPDATA%\PaintApp\native\oneocr-…` once per Snipping Tool version. This engine is not a documented or supported Windows API: it is unofficial, PaintApp does not ship it, and a Snipping Tool update may change or break it. If it is missing or fails, PaintApp falls back to the documented **Windows OCR** (`Windows.Media.Ocr`, with the OCR languages installed in Windows; weaker on small or mixed-language text). The panel says which engine read the text. Both run in a small helper (`src/main/native/paintocr.cs`) compiled on first use like the capture helper. `PA_OCR_ENGINE=windows` (or `snipping`) forces one engine.

### How the region capture is fast (Windows)

The region overlays are created hidden at start-up and reused, and the screens are copied by a tiny native helper (`src/main/native/paintcapture.cs`, compiled once on first start with the C# compiler that ships with Windows, cached in the profile folder). On the hotkey the overlay appears at once over the live screen (~30-60 ms; it is excluded from screen capture), the copy runs at the same moment (~0.3 s for a 4K screen) and replaces the live view when it is in; the crop always comes from that copy, at full resolution. Without the helper (other systems, or the first second after start-up) the slower Chromium capture is used.

### Global screenshot hotkey

**Ctrl+PrintScreen** works everywhere, also while PaintApp is in the background or hidden in the tray: the screen freezes as it is, you drag a region, and it goes into a new PaintApp tab and onto the clipboard, ready to paste into a chat or a document. PaintApp stays where it was (in the tray, or behind your other windows; the program you work in keeps the keyboard). A notification from the PaintApp tray icon says the screenshot is taken, with its size and a thumbnail; click it to open PaintApp on that screenshot. Esc (or right-click, or Cancel) on the overlay cancels.

When the window comes back from the tray, PaintApp checks the real screen a moment later. Now and then Windows/Chromium shows it as an empty frame (title bar only) that no repaint, resize or minimize brings back; if the toolbar strip is still empty a second later, PaintApp saves the session and opens a new window in its place, with every tab and its history. Each case is written to `%APPDATA%\PaintApp\paintapp.log`.

Change it in **Settings** (Ctrl+,) → *Screenshot hotkey* → **Change…** and press the keys (physical keys, so any keyboard layout works; Esc cancels), or **Turn off**. Settings tells you when another program already holds the combination. The tray menu shows the hotkey next to *Screenshot: region*.

### Startup and system tray

**Settings** (Ctrl+,) → *Startup and system tray*:

- **Start PaintApp when I sign in to Windows** adds PaintApp to the startup list (Settings › Apps › Startup in Windows).
- **Start hidden in the system tray** makes that start go straight to the tray.
- **Closing the window keeps PaintApp running in the tray**: the close button hides the window, open images stay as they are.

Click the tray icon to open PaintApp; right-click it for screenshots (region, window, full screen), a new image from the clipboard, both options as check boxes, and **Quit**. Quit asks nothing: open images come back on the next start (see hot exit below). Starting PaintApp again while it sits in the tray brings the window back.

From a development checkout the startup entry runs `electron.exe` with this folder, so it starts the last `npm run build`.

### Closing keeps everything (hot exit)

The first start opens no image: the *No image open* screen offers New, Open, From clipboard and Screenshot (it also shows after the last tab is closed).

Closing PaintApp never asks about unsaved images. Every open tab (its objects and pictures, the undo / redo history, zoom and position, the unsaved marker, the file it belongs to) is kept in the session folder and comes back as it was on the next start; the active tab too. The session is also written a moment after every change, so a crash or a forced reboot loses at most the last second or two. Closing a single tab with unsaved changes still asks, since that throws the work away.

The session lives in `%APPDATA%\PaintApp\session` (`session.json` plus one PNG per picture).

### Old tabs close by themselves

**Settings** (Ctrl+,) → *Tabs* → **Close tabs not changed for 7 days** (on by default; any number of days from 1 to 365). A tab counts as changed when its picture is edited or saved, or when it was opened; just looking at it does not count. PaintApp checks at start-up and every hour, and the tab on screen stays open while the window is open. Unsaved pictures (hotkey screenshots, for example) are never thrown away: each is written as a PNG file to the *Closed tabs* folder first (`%APPDATA%\PaintApp\Closed tabs`, the link in Settings opens it); saved pictures just close, their file is on disk.

### Closing tabs

Right-click a tab for **Close**, **Close others**, **Close tabs to the right** and **Close all** (also in the File menu; Close all is Ctrl+Alt+W). Tabs without changes close at once; the unsaved ones get one question that lists them all: **Save all** (an untitled image asks for a file name; cancelling that stops there and the question stays for the rest), **Don't save any**, or **Cancel**.

### Files

Open: PNG, JPEG, GIF, WebP, BMP, ICO, SVG, AVIF and `.paint` projects. Save: PNG, JPEG, WebP, GIF, BMP, TIFF, ICO, SVG (real vectors), PDF and `.paint` (keeps every object editable). Export… renders at 0.5×–3×. Paste images or text from the clipboard, drop image files on the canvas, Insert image… adds a file as an object.

### Canvas size by dragging

As in Win 98 Paint, the canvas has three small handles: on the right edge, the bottom edge and the bottom-right corner. Drag one to make the canvas wider, taller or both; a dotted outline and the new size show while you drag. The picture stays at the top-left of the canvas, the zoom stays, and the canvas is centred again when you let go, Shift on the corner keeps the proportions, Esc cancels, Ctrl+Z undoes. The handles work with every tool.

### Image menu

Crop to selection, **Crop to content** (Ctrl+Alt+X: cuts away every edge that is only background, the canvas colour, transparency or a uniform border; greyed out on an empty canvas), Resize (percent or pixels, whole image or selection; line widths and text scale along), Canvas size with an anchor, rotate 90°/180°, flip, rasterize, flatten. Rotate / Flip act on the selection, or on the whole canvas when nothing is selected.

Press F1 for every shortcut, Ctrl+Shift+P for the command palette.

## Layout

```
src/main        Electron main process: window, menu, files, clipboard, screenshot overlays
src/preload     the window.api bridge (and the overlay's)
src/renderer    React UI
  model/        document types, geometry, rendering, raster operations, formats and encoders
  store/        the editor state (tabs, history, selection, tool options)
  tools/        the controller: pointer handling for every tool, canvas painting
  components/   toolbar, options bar, tool strip, canvas, side panel, dialogs, palette
tests/          Playwright end-to-end tests (launch the built app)
```

## License

[MIT](LICENSE)
