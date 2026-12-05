# DEMO — Photos plays a video file with the Video component

The v1 showcase: **Photos** (the existing file-browsing surface), not a
new Video app. Tapping a video file in Photos opens a viewer that
plays it with this component. This file is the integration snippet —
the Photos changes themselves live in the sevynos repo
(`v2/apps/src/`), not in this RN repo.

## Today (verified in sevynos main)

- `file-associations.ts` sends video to the Browser: `mp4` / `webm` /
  `mov` → `"browser"` (Chromium plays them from a `file://` URL).
  `.png` → `"photos"`.
- Files opens a file with `Sevyn.launchApp(appId, fullPath)`; the
  launched app reads the path once via `getOpenFile()` and subscribes
  for the already-running case via `subscribeOpenFile()` (both in
  `v2/apps/src/open-file.ts`).

## The integration (sevynos repo, three small changes)

**1. `file-associations.ts` — video goes to Photos, not the Browser:**

```ts
// Web pages, PDF -> Browser (Chromium renders and plays them).
html: "browser",
htm: "browser",
pdf: "browser",
// Video -> Photos (the Video component plays it; Chromium no longer
// owns video playback).
mp4: "photos",
webm: "photos",
mov: "photos",
```

**2. Photos — a video viewer screen.** When Photos is launched with
(or opened with) a video file, it shows this instead of the photo
grid. The file arrives the same way a photo does: `getOpenFile()` on
mount, `subscribeOpenFile()` while running.

```tsx
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useVideoPlayer, VideoView } from "../Video";
import { getOpenFile, subscribeOpenFile } from "./open-file";

function isVideoPath(path: string): boolean {
  return /\.(mp4|webm|mov)$/i.test(path);
}

export function PhotosVideoViewer({
  path,
  onClose,
}: {
  path: string;
  onClose: () => void;
}) {
  const player = useVideoPlayer(`file://${path}`, (player) => {
    player.timeUpdateEventInterval = 0.5;
  });
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    const subs = [
      player.addListener("playingChange", ({ isPlaying }) => setPlaying(isPlaying)),
      player.addListener("timeUpdate", ({ currentTime: t }) => setCurrentTime(t)),
      player.addListener("sourceLoad", ({ duration: d }) => setDuration(d)),
      player.addListener("statusChange", ({ status, error: e }) => {
        if (status === "error") setError(e?.message ?? "Could not play video.");
      }),
      player.addListener("playToEnd", () => setPlaying(false)),
    ];
    player.play();
    return () => subs.forEach((sub) => sub.remove());
  }, [player]);

  const seek = (t: number): void => {
    player.currentTime = t;
  };

  if (error !== "") {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: "#000000",
          justifyContent: "center",
          alignItems: "center",
        }}
      >
        <Text style={{ color: "#ffffff" }}>{error}</Text>
        <Pressable onPress={onClose}>
          <Text style={{ color: "#5b5bd6", marginTop: 16 }}>Back</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: "#000000" }}>
      <VideoView player={player} contentFit="contain" style={{ flex: 1 }} />
      <View style={{ flexDirection: "row", alignItems: "center", padding: 16 }}>
        <Pressable onPress={() => (playing ? player.pause() : player.play())}>
          <Text style={{ color: "#ffffff", fontSize: 16 }}>
            {playing ? "Pause" : "Play"}
          </Text>
        </Pressable>
        <Pressable onPress={() => seek(Math.max(0, currentTime - 10))}>
          <Text style={{ color: "#ffffff", marginLeft: 24 }}>−10s</Text>
        </Pressable>
        <Pressable onPress={() => seek(Math.min(duration, currentTime + 10))}>
          <Text style={{ color: "#ffffff", marginLeft: 16 }}>+10s</Text>
        </Pressable>
        <Text style={{ color: "#9ca3af", marginLeft: 24 }}>
          {Math.floor(currentTime)}s / {Math.floor(duration)}s
        </Text>
        <Pressable onPress={onClose}>
          <Text style={{ color: "#ffffff", marginLeft: 24 }}>Close</Text>
        </Pressable>
      </View>
    </View>
  );
}

// In Photos' root: a video path opens the viewer, anything else opens
// the photo grid as today.
export function Photos(): React.ReactElement {
  const [videoPath, setVideoPath] = useState<string | null>(() => {
    const open = getOpenFile();
    return open !== null && isVideoPath(open) ? open : null;
  });

  useEffect(
    () =>
      subscribeOpenFile((path) => {
        if (isVideoPath(path)) setVideoPath(path);
      }),
    [],
  );

  if (videoPath !== null) {
    return <PhotosVideoViewer path={videoPath} onClose={() => setVideoPath(null)} />;
  }
  return <PhotoGrid />;
}
```

Notes on the snippet:

- The viewer builds its own controls (play/pause, ±10s, time readout,
  close) — v1 has no built-in controls, by design. The seek buttons
  use `player.currentTime = t` (exact seek); a progress bar would set
  the same property from a drag.
- `timeUpdateEventInterval = 0.5` drives the time readout; without it
  `timeUpdate` never fires and the readout stays at 0.
- `player.play()` is called in the effect, not in `setup`: the hook's
  `setup` runs at creation (while the source is still loading) and
  `play()` during load already plays on ready — either works; the
  effect form keeps the autoplay visible next to the subscriptions.
- The grid itself needs no video change in v1: a video file shows its
  filename (there is no `generateThumbnailsAsync` in v1, so no poster
  frame). A film-badge on video rows is a one-line Files/Photos
  touch, not part of this component.
- `contentFit="contain"` letterboxes; `"cover"` fills the window and
  crops. The viewer above is full-window, so `contain` is the honest
  default for mixed-aspect clips.

**3. Nothing else changes.** No new app, no new manifest permission
(the host's `Sevyn.video*` calls need none — same as `Sevyn.audio*`),
no Files change: Files already resolves the extension and launches
the mapped app with the path.

## What to verify on the GF65 (not verifiable in the sandbox)

1. Copy an H.264 + AAC `.mp4` into Photos' library (or open one from
   Files), tap it: the viewer opens, the first frame appears, audio
   plays, and the time readout advances.
2. Pause: the frame holds, the readout stops. Seek ±10s while paused:
   the target frame appears without playing.
3. Play to the end: `playToEnd` fires, playback stops at the last
   frame. With `player.loop = true`, it restarts from 0.
4. Open a second video while the first is playing: the first stops
   (its videod id is freed) and the second plays — no leaked slot.
5. An unsupported file (e.g. AV1): the viewer shows the error text
   from the `statusChange` event (`unsupported-codec`), not a hang.
6. Rotate / resize the window: the video keeps its aspect
   (`contain`) and the controls stay pinned to the bottom.
