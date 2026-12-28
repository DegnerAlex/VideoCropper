# Video Cropper

A desktop tool for trimming and cropping videos: pick an in/out range on the
timeline with frame-accurate handles, draw the crop area right on the preview
and export the result as an H.264 MP4.


<img width="800" alt="image" src="https://github.com/user-attachments/assets/36ee0439-5800-451d-840a-6571c11db0cc" />


## Features

### Preview

- The preview is rendered on the GPU with **pixi.js** and shows frames
  extracted with **FFmpeg** (a bundled sidecar binary), so playback works for
  any codec — no system player codecs are required.
- The preview follows the timeline: scrubbing the playhead, dragging a trim
  handle or stepping frames immediately shows the corresponding frame.
- When a selected handle is active, the preview tracks that handle; when the
  selection is dropped, it returns to the playhead position.
- Resolution-aware rendering with letterboxing; the crop size badge shows
  the exact pixel dimensions of the selection.
- Loading is debounced, so fast scrubbing does not spawn a burst of FFmpeg
  processes.

### Timeline and trimming

- An **audio waveform** (RMS envelope, normalized and sqrt-scaled) is drawn
  behind the selection when the video contains an audio track; files without
  audio simply show the bare timeline.
- Select the in/out range by dragging the **start/end handles**, or move the
  whole selection as a block (the drag threshold distinguishes a click-to-seek
  from a move).
- The **playhead** is draggable by its head; the head enlarges while dragged
  and stays attached to the pointer at the grab point.
- The status row shows the in/out timecodes with **frame numbers** (derived
  from the file's real frame rate) and the length of the selection in frames.
- Keyboard editing of the selected handle: all movement shortcuts apply to
  the active handle — press `Escape` or click elsewhere to deselect.
- Both selection edges are pushed away from the window-edge resize zones, so
  they stay grabbable even at the very edges of the screen.

### Cropping

- Draw the crop area on the preview with the mouse; click outside the
  selection clears it, double click opens a file dialog.
- Move the selection by dragging inside it; resize it from 8 handles.
- **Aspect lock** — pick a common ratio (16:9, 9:16, 4:3, 3:4, 1:1, 21:9) and
  the frame is maximized inside the video; further drawing and resizing keeps
  the proportion (corner-anchored, or symmetric from the center for edge
  handles and `Shift`).
- `Shift` constrains movement to horizontal/vertical and `Shift` + resize
  keeps proportions growing from the center.
- Crop dimensions are always rounded to even numbers, as encoders require.

### Keyboard control

- `←/→` step one frame, `Alt+←/→` jump 5 frames, `Ctrl+←/→` half a second,
  `Shift+←/→` one second.
- `I`/`O` set the in/out points at the playhead.
- Shortcuts apply to the selected timeline handle when one is active.

### Command line

- Pass a video file path as the first argument to open it on launch:
  `videocropper /path/to/video.mp4`. The path is resolved relative to the
  working directory and must exist.

### Export

- Applies the range and crop selections via FFmpeg: fast seek + H.264
  (libx264, CRF 18) + AAC, `+faststart` for the MP4 family.
- A save dialog suggests a file name that already contains the applied
  selections (trim range and crop rectangle) and opens in the folder of the
  source video.
- Live progress (percentage) is streamed from FFmpeg to the button; success
  and failure are reported as notifications.

### Session persistence

- The opened video, trim range, playhead position, crop, aspect lock and both
  "remember" toggles are saved to local storage and restored on the next
  launch — the last video is reopened automatically if the file is still
  available.

### File handling

- **Drag and drop** — drop a video file anywhere in the window to open it.
- The file chooser opens in the folder of the currently processed video.
- Any codec works: metadata, preview frames and export all go through the
  bundled FFmpeg.
- When opening a new video, the current selections can be carried over
  (toggled by the "Remember selections" switch).

## Similar projects

Other open-source tools you might want to check out if VideoCropper does not
fit your workflow:

- [LosslessCut](https://github.com/mifi/lossless-cut) — cross-platform
  trimming and cutting without re-encoding, which makes it fast and
  lossless; also supports merging, extracting tracks and taking snapshots.
- [VidCutter](https://github.com/ozmartian/vidcutter) — Qt-based trimmer and
  joiner with a simple cut/reorder workflow, built on Python and FFmpeg.
- [Trimm](https://github.com/fera77/Trimm) — desktop video trimmer with a
  timeline and crop support, powered by FFmpeg.
- [Avidemux](https://avidemux.sourceforge.net) — a classic lightweight
  editor for cutting, filtering and encoding tasks with a scriptable
  interface.
- [Videomass](https://github.com/jeanslack/Videomass) — a PyQt FFmpeg
  front-end with a GUI for trimming, converting, cropping and downloading
  videos.

## Development

```bash
docker compose up   # dev container: cargo tauri dev starts vite and the app
```

Build the release packages with `make build` (AppImage, deb, rpm, pacman) or
run `make help` for individual bundle targets (`build-appimage`, `build-deb`,
`build-rpm`, `build-pacman`).

## Download

Grab the latest release from the
[releases page](https://github.com/DegnerAlex/VideoCropper/releases/latest):
a portable **AppImage** or packages for Debian/Ubuntu (`.deb`),
Fedora/openSUSE (`.rpm`) and Arch (`.tar.gz` referenced by the bundled
PKGBUILD) — all bundle FFmpeg, so no installation beyond the package itself
is needed.

## Libraries

### Frontend

- [Preact](https://preactjs.com) + `preact/compat` — class-based UI
  components (React-compatible API, ~4 kB runtime)
- [Bulma](https://bulma.io) via
  [react-bulma-components](https://github.com/couds/react-bulma-components) —
  styled with the KDE Plasma "Breeze" palette (compiled from Sass)
- [react-icons](https://react-icons.github.io/react-icons/) — Feather icons
- [@tauri-apps/api](https://v2.tauri.app/reference/javascript/api/) — IPC
  commands, events, webview drag & drop, asset protocol for frame images
- [@tauri-apps/plugin-dialog](https://v2.tauri.app/plugin/dialog/) — open and
  save file dialogs
- [pixi.js](https://pixijs.com) 8 — GPU rendering of the preview: frame
  sprite, crop overlay (dimming, rule-of-thirds grid, handles, size badge);
  the renderer lives in `src/components/PreviewRenderer/`

### Dev

- [Vite](https://vite.dev) 8 — dev server and bundler
- [TypeScript](https://www.typescriptlang.org) 6 — static typing, checked by
  `tsc` on every build
- [sass-embedded](https://github.com/sass/dart-sass) — compiles the Breeze
  palette into the Bulma stylesheet
- [pnpm](https://pnpm.io) — package manager

### Backend

- [Tauri 2](https://tauri.app) — desktop shell; plugins: dialog (file
  dialogs) and shell (sidecar processes)
- [serde](https://serde.rs) + [serde_json](https://github.com/serde-rs/json) —
  command payloads and ffprobe output parsing
- [FFmpeg](https://ffmpeg.org) / FFprobe — bundled sidecar binaries for frame
  extraction, metadata probing, export and audio waveform extraction
- [wry](https://github.com/tauri-apps/wry) 0.57 — locally patched under
  `src-tauri/patches/wry` to fix Linux drag & drop delivery

## License

Copyright 2026 Alex Degner (alex@ergofox.me)

Licensed under the Apache License, Version 2.0 (see
[LICENSE](LICENSE)). Source files carry the same notice in their headers.
The bundled FFmpeg/FFprobe sidecar binaries are GPL builds from
[BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds) and are governed
by their own license.
