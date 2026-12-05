# Video — SevynOS first-party React Native video component (v1)

Plays local files, progressive network video, and HLS on SevynOS, with
the API shape of **expo-video 56.1.2** (types read from Kevon's expo
fork: `packages/expo-video/src/VideoPlayer.types.ts`,
`VideoView.types.ts`, `VideoPlayerEvents.types.ts`).

It is **not** expo-video: there is no ExoPlayer / AVPlayer here. The
native side is **videod** (`v2/video` in the sevynos repo) — ffmpeg
decode into a per-video SHM framebuffer, audio through audiod's
live-input ring — reached through the `Sevyn.video*` host functions,
and the view paints videod's SHM frames through the painter's
live-video surface. See `Video/DEMO.md` for the Photos showcase.

## Usage

```tsx
import { useVideoPlayer, VideoView } from "./Video";

export function Clip({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (player) => {
    player.loop = true;
  });

  return (
    <VideoView
      player={player}
      contentFit="contain"
      style={{ width: 640, height: 360 }}
      onFirstFrameRender={() => console.log("first frame")}
    />
  );
}
```

Play / pause / seek from your own controls — v1 ships no built-in
controls:

```tsx
player.play();
player.pause();
player.currentTime = 42; // exact seek
player.seekBy(-10); // relative seek
player.replay(); // back to the start
player.replace("https://cdn.example.com/next.mp4");
await player.replaceAsync("file:///home/user/Videos/clip.mp4");
```

Listen to the player the expo-video way:

```tsx
const sub = player.addListener("statusChange", ({ status, error }) => {
  if (status === "error") console.warn(error?.message);
});
player.addListener("playToEnd", () => console.log("ended"));
player.addListener("timeUpdate", ({ currentTime }) => {
  console.log(currentTime);
});
sub.remove();
```

`useVideoPlayer(source, setup?)` creates the player, runs `setup`
once at creation, replaces the source when `source` changes, and
releases the player on unmount. `createVideoPlayer(source)` creates
one that does not release automatically — call `player.release()`
yourself.

## API

### `useVideoPlayer(source, setup?)`

- `source: VideoSource` — `string | number | null | VideoSourceObject`
  (see below).
- `setup?: (player) => void` — runs once, after the player is created.
- Returns the `VideoPlayer`. When `source` changes, the **same**
  player replaces its source (listeners / volume / loop survive) — a
  deliberate difference from expo-video, where the hook creates a new
  player per source. Identity stability is what a `VideoView` holding
  the player wants.

### `VideoPlayer`

| Member                    | Type                            | Notes                                                                    |
| ------------------------- | ------------------------------- | ------------------------------------------------------------------------ |
| `playing`                 | `boolean` (readonly)            | From the daemon.                                                         |
| `status`                  | `VideoPlayerStatus` (readonly)  | `idle` \| `loading` \| `readyToPlay` \| `error`.                         |
| `currentTime`             | `number`                        | Get: last daemon-reported time. Set: exact seek.                         |
| `duration`                | `number` (readonly)             | Seconds; 0 until loaded.                                                 |
| `loop`                    | `boolean`                       | Default `false`. Replay from 0 at the end.                               |
| `muted`                   | `boolean`                       | Default `false`. JS-side only in v1 (see below).                         |
| `volume`                  | `number` 0..1                   | Default `1.0`. JS-side only in v1.                                       |
| `playbackRate`            | `number` 0..16                  | Default `1.0`. JS-side only in v1.                                       |
| `timeUpdateEventInterval` | `number`                        | Seconds; `0` (default) disables `timeUpdate`.                            |
| `bufferedPosition`        | `number` (readonly)             | Always `-1` in v1.                                                       |
| `isLive`                  | `boolean` (readonly)            | Always `false` in v1.                                                    |
| `currentLiveTimestamp`    | `number \| null` (readonly)     | Always `null` in v1.                                                     |
| `currentOffsetFromLive`   | `number \| null` (readonly)     | Always `null` in v1.                                                     |
| `videoTrack`              | `VideoTrack \| null` (readonly) | The single opened track.                                                 |
| `availableVideoTracks`    | `VideoTrack[]` (readonly)       | The single track, or `[]` before load.                                   |
| `availableAudioTracks`    | `AudioTrack[]` (readonly)       | Always `[]` in v1.                                                       |
| `availableSubtitleTracks` | `SubtitleTrack[]` (readonly)    | Always `[]` in v1.                                                       |
| `play()` / `pause()`      | `void`                          | No-op when there is nothing loaded. `play()` during load plays on ready. |
| `replace(source)`         | `void`                          | Async load; reports via events.                                          |
| `replaceAsync(source)`    | `Promise<void>`                 | Resolves on load, rejects with `VideoError` on failure.                  |
| `seekBy(seconds)`         | `void`                          | Relative seek.                                                           |
| `replay()`                | `void`                          | Seek to 0 and play.                                                      |
| `release()`               | `void`                          | Stops the daemon video, drops listeners.                                 |
| `addListener(event, fn)`  | `VideoPlayerSubscription`       | `sub.remove()` unsubscribes.                                             |
| `sevynVideoId`            | `number \| null`                | SevynOS-internal: the videod id. Not expo-video.                         |

`play()` after the end restarts from 0 (videod's rule). A seek while
paused decodes and publishes the target frame immediately, so
scrubbing shows the frame without playing.

### `VideoSource`

```ts
type VideoSource = string | number | null | VideoSourceObject;

type VideoSourceObject = {
  uri?: string; // file://, http(s):// — passed to videod unchanged
  assetId?: number; // not resolvable in v1 (see below)
  drm?: DRMOptions; // rejected in v1
  metadata?: VideoMetadata; // accepted, ignored in v1
  headers?: Record<string, string>; // accepted, ignored in v1
  useCaching?: boolean; // accepted, ignored in v1
  contentType?: "auto" | "progressive" | "hls" | "dash" | "smoothStreaming";
};
```

- A plain string is a URI. `file://` for local files, `http(s)://`
  for progressive or HLS.
- `contentType: "hls"` (or a `.m3u8` URI) is v1. `"dash"` /
  `"smoothStreaming"` (or a `.mpd` URI) reject with `VideoError`
  code `unsupported-content-type`.
- A number source, or an object with only `assetId`, rejects with
  `VideoError` code `unsupported-source`: there is no asset resolver
  in the RN repo yet to turn a `require(...)` id into a URI.
- A source carrying `drm` rejects with `VideoError` code
  `drm-unsupported`.

### Events (`player.addListener`)

The expo-video 56.1.2 event map. These fire in v1: `statusChange`,
`playingChange`, `playbackRateChange`, `volumeChange`, `mutedChange`,
`playToEnd`, `timeUpdate`, `sourceChange`, `videoTrackChange`,
`sourceLoad`. These never fire in v1: `availableSubtitleTracksChange`,
`subtitleTrackChange`, `availableAudioTracksChange`,
`audioTrackChange`, `isExternalPlaybackActiveChange` (no track
selection, no external playback).

- `statusChange { status, oldStatus, error? }` — `error.message`
  carries the failure reason on `error`.
- `sourceLoad { videoSource, duration, availableVideoTracks,
availableSubtitleTracks: [], availableAudioTracks: [] }`.
- `timeUpdate { currentTime, currentLiveTimestamp: null,
currentOffsetFromLive: null, bufferedPosition: -1 }` — only when
  `timeUpdateEventInterval > 0`.
- `playToEnd` fires once per end (not on every status poll while the
  video sits at the end).

### `VideoError`

A rejected call carries a stable `code` — switch on it:

| Code                       | Meaning                                                                                   |
| -------------------------- | ----------------------------------------------------------------------------------------- |
| `video-unavailable`        | Host has no `Sevyn.video*` (old host) or the daemon reply was bad / the transport failed. |
| `bad-argument`             | Empty URI, or a source with neither `uri` nor `assetId`.                                  |
| `open-failed`              | videod could not demux / open the URI.                                                    |
| `no-video-stream`          | The file has no video stream.                                                             |
| `unsupported-codec`        | Codec not in the v1 decode list (H.264 / VP8 / VP9 + AAC / Opus / Vorbis / MP3).          |
| `too-many-videos`          | 4 videos are already open (videod's max).                                                 |
| `no-such-video`            | The daemon dropped the id (daemon restarted, or the video was stopped elsewhere).         |
| `drm-unsupported`          | The source carries DRM.                                                                   |
| `unsupported-source`       | Bundled-asset (`require(...)` / `assetId`) source.                                        |
| `unsupported-content-type` | DASH / SmoothStreaming.                                                                   |
| `decode-error`             | Fallback when the daemon reports a failure without a code.                                |

Load failures surface as status `error` (plus `statusChange` with
the message); `replaceAsync` additionally rejects with the
`VideoError`. Control-call failures (play / pause / seek) only flip
the player to `error` when the id is gone (`no-such-video`); anything
else warns and lets the status poll resync.

### `<VideoView player contentFit nativeControls={false} />`

```tsx
<VideoView
  player={player}
  contentFit="contain" // 'contain' | 'cover' | 'fill'; default 'contain'
  nativeControls={false}
  style={{ width: 640, height: 360 }}
  onFirstFrameRender={() => {}}
  onFullscreenEnter={() => {}} // never fires in v1
  onFullscreenExit={() => {}} // never fires in v1
  fullscreenOptions={{ enable: true }} // accepted, ignored in v1
/>
```

- Renders the player's live SHM surface as an `<Image
source={`video:live:<id>`} resizeMode={contentFit} />` — the
  renderer turns that into the painter's `liveVideoImage` op, with the
  same cover-fit discipline as the Camera's `camera:live`.
  `contentFit="fill"` maps to Image `resizeMode="stretch"`.
- Before the player loads (or with no player) the view is black.
- Give the view a definite size (explicit width/height, or flex inside
  a sized parent). The inner Image fills it with `width/height:
"100%"` — the legacy renderer measures an Image as 0x0 unless it
  carries a size in style.
- `onFirstFrameRender` fires when videod reports its first decoded
  frame for the current source (and once, immediately, if the view
  mounts after the first frame). Use it to hide a cover image.
- Children render on top of the video (overlay your own controls).

## Fullscreen

There is **no fullscreen presentation** in v1. The `VideoView`
never enters fullscreen on its own, `fullscreenOptions` is accepted
and ignored, and `onFullscreenEnter` / `onFullscreenExit` never fire.

Fullscreen is the **Genesis window-fullscreen path**: the app's
window goes fullscreen through the compositor (the existing
fullscreen capability — the same path any window uses), and the
`VideoView` inside it fills the window. Concretely: the app requests
window fullscreen for its own window (whatever the shell exposes for
that — the compositor already supports a window going fullscreen),
sizes the `VideoView` to the window (e.g. `Sevyn.width` /
`Sevyn.height` or the Files `useSyncExternalStore` surface-size
pattern the Camera uses), and exits the same way. No
`presentFullscreenPlayer()` / `enterFullscreen()` method exists on
the v1 view or player — that is the follow-up, when the host wires a
player-level presentation.

## How it works

1. `new VideoPlayer(source)` / `replace(source)` resolves the source
   to a URI and calls `Sevyn.videoOpen(uri)` (async — a socket
   roundtrip off the JS thread). videod replies `{ok, id, width,
height, duration, ...}`; the player keeps the id and reports
   `readyToPlay` + `sourceLoad`.
2. `play()` / `pause()` / `seekTo` call `Sevyn.videoPlay(id)` /
   `videoPause(id)` / `videoSeek(id, seconds)`. Control calls are
   serialized per player so a pause can never overtake a seek it was
   issued after.
3. While a source is loaded, the player polls `Sevyn.videoStatus(id)`
   every 250 ms. The daemon is authoritative for `currentTime`,
   `duration`, and playing state — this file keeps no clock. The poll
   also detects end-of-video (`playToEnd` + loop), the first decoded
   frame (`onFirstFrameRender`), and a lost id (`no-such-video` →
   status `error`).
4. `VideoView` renders `<Image source={`video:live:${id}`}
resizeMode={contentFit} />`. The renderer emits the painter's
   `liveVideoImage` op on `/sevyn-video-<id>`; the painter repaints
   on every new frame, like the camera preview. Buffering (an HLS
   stall) holds the last frame; there is no expo-video event for it
   in the 56.1.2 event map, so none is emitted.
5. `release()` (or unmount via the hook) calls `Sevyn.videoStop(id)`,
   stops the poll, and drops listeners. At most 4 videos may be open
   at once (videod's max); a leaked id blocks a slot, so always
   release players you create directly.

## DIFFERENCES vs expo-video 56.1.2

What v1 leaves out, and why. Anything not listed here is intended to
behave as expo-video defines it.

- **No `drm`.** The `drm` field is typed on `VideoSourceObject`, but
  any source carrying it rejects (`drm-unsupported`). There is no CDM,
  and DRM is never in v1 scope (a future decision if Tokrah needs it).
- **No `textTracks` / subtitles.** No subtitle-track properties,
  events, or rendering. `availableSubtitleTracks` is always `[]`;
  `subtitleTrackChange` / `availableSubtitleTracksChange` never fire.
  (expo-video 56.1.2 has no `textTracks` prop on the view either —
  subtitle selection is via `player.subtitleTrack`, which v1 omits
  entirely.)
- **No `pictureInPicture`.** No `allowsPictureInPicture`,
  `startsPictureInPictureAutomatically`, `onPictureInPictureStart/
Stop`, `startPictureInPicture()` / `stopPictureInPicture()`, or
  `isPictureInPictureSupported()`. PiP needs compositor support — a
  Genesis follow-up.
- **No fullscreen presentation.** See "Fullscreen" above. No
  `enterFullscreen()` / `exitFullscreen()` on the view, no
  `presentFullscreenPlayer()` on the player, `fullscreenOptions`
  accepted-and-ignored, `onFullscreenEnter/Exit` never fire.
- **`nativeControls` accepted-and-ignored.** There are no built-in
  controls in v1 at all — apps build their own play / pause / seek UI
  over the view (the Camera app already does this pattern with its
  own buttons over the stream). Passing `nativeControls` changes
  nothing.
- **No DASH.** `contentType: "dash"` / `.mpd` URIs reject
  (`unsupported-content-type`). HLS is the v1 streaming format.
- **No AV1 / HEVC in v1.** The v1 ffmpeg build decodes H.264, VP8,
  VP9 (video) and AAC, Opus, Vorbis, MP3 (audio). AV1 (dav1d) and
  HEVC are follow-ups; an AV1/HEVC file fails to open with
  `unsupported-codec`.
- **No `generateThumbnailsAsync`.** No host verb for thumbnails yet.
- **No track selection.** No `audioTrack` / `subtitleTrack` setters,
  no `availableAudioTracks` beyond `[]`, no `seekTolerance` /
  `scrubbingModeOptions` / `bufferOptions`. videod opens one video +
  one audio track.
- **No background / now-playing / external-playback surface.** No
  `staysActiveInBackground`, `showNowPlayingNotification`,
  `allowsExternalPlayback`, `audioMixingMode`,
  `keepScreenOnWhilePlaying`, `isExternalPlaybackActive`. `metadata`
  / `headers` / `useCaching` are accepted and ignored.
- **No `seekTo()` method, no `rate` property.** expo-video 56.1.2
  has neither: seeking is `player.currentTime = t` (exact) or
  `player.seekBy(seconds)` (relative), and speed is
  `player.playbackRate`. This component mirrors the types exactly —
  if you are porting code that calls `seekTo` / `rate`, rename to
  `currentTime =` / `playbackRate`.
- **`volume` / `muted` / `playbackRate` are JS-side only in v1.**
  They store, clamp (volume 0..1, rate 0..16), and fire their change
  events exactly as expo-video defines — but there is no host verb to
  apply them yet: the hardware Master is the volume, and videod plays
  at 1x. A `videoSetMuted` / rate verb in the host is the follow-up.
  `bufferedPosition` is always `-1` (videod reports no buffered
  position), `isLive` is always `false`, and the live-timestamp
  properties are always `null`.
- **`useVideoPlayer` replaces instead of recreating.** On a source
  change expo-video creates a new player; this hook keeps the same
  player and calls `replace()` on it (listeners / volume / loop
  survive, `setup` runs once at creation).
- **No `useSynchronousReplace` / `playerBuilderOptions`.** The
  constructor is `new VideoPlayer(source)`; there is no native player
  builder on SevynOS. `createVideoPlayer(source)` mirrors expo-video's
  direct constructor.
- **Not a `SharedObject`.** expo-video's player extends
  expo-modules-core's `SharedObject`; that package is not vendored in
  the RN repo yet. This class implements the same listener contract
  (`addListener` → `{ remove() }`) with a local emitter, plus an
  explicit `release()`. `sevynVideoId` and `onFirstFrame()` are
  SevynOS-internal additions, not expo-video API.
- **Status is polled, not pushed.** The host surface is one-shot
  calls, so the player polls `videoStatus` every 250 ms while a
  source is loaded. A push-based status channel is a follow-up.
- **Bundled assets (`require(...)` / `assetId`) do not resolve yet.**
  There is no asset resolver in the RN repo; those sources reject
  with `unsupported-source`.
- **Legacy renderer only in v1.** A Fabric implementation is a
  follow-up tied to the B-chain; the JS API must not change when it
  lands.
