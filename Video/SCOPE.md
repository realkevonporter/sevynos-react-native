# First-party React Native Video component for SevynOS — SCOPE

**Direction (Kevon, 2026-12-05 ~13:13 EST):** "We may have to build our own
react-native video component. Developers should be able to handle all kinds of
videos in react native."

**Status: SCOPED ONLY. No code, no PR, no build. Building needs Kevon's explicit
word.**

**Verified against:** SevynOS main `3a437f1d` (tarball, 2026-12-05). All file:line
references are to that tree unless stated otherwise.

## Status quo (verified in-tree)

- **No video-playback component exists.** No `VideoPlayer`, `VideoView`,
  `VideoSurface`, or `SevynVideo` anywhere in `v2/apps/src`, `v2/shell/src`,
  `v2/rn/host`, or `v2/rn/host-rs`. (The only `react-native-video` hit in the
  whole tree is `react-native-video-trim` in Tokrah's `metro.config.js` — a
  different library, in the Tokrah app, not a playback component.)
- **No video decoder in the image.** `v2/image/build-genesis-image.sh:517` and
  `:1786` state it plainly: "No Chromium, no ffmpeg — the daemon is the whole
  capture path." camd decodes MJPEG via libjpeg-turbo (YUYV fallback) and the
  shell renderer "decodes PNG only" (`v2/camera/camd.c:28`, `painter.cc`).
- **Audio precedent for vendoring a decoder:** `v2/audio/audio-decode.c`
  vendors `stb_vorbis` (public domain, single file) plus a WAV decoder. The
  repo's habit is to vendor small decoders, not to add distro packages.
- **The painting path exists and is proven by the Camera.** `Camera.tsx:662`
  renders `<Image source="camera:live" resizeMode="cover" />`; the renderer
  (`v2/rn/renderer/sevyn-renderer.js:671-690`) emits a `liveImage` op; the
  painter (`v2/rn/host/painter.cc:334-403`) opens camd's SHM framebuffer
  (`/sevyn-camera-frame`, `v2/camera/camera-frame.h`: 64-byte header + RGBA,
  seqlock, 1280x720 max, one writer, any number of readers) and paints the
  current frame at present time. Cover-fit is `resizeMode="cover"` in the
  renderer (`sevyn-renderer.js:668-670`): the host crops the source to the
  target aspect instead of stretching.
- **Host JS bridge is the `Sevyn.*` global**, injected via JSI
  (`v2/rn/host/sevyn-rn-host.cc:579` `installSevyn`; e.g. `Sevyn.audio*` talks
  to audiod over a socket via `audiod-client.cc`). There is no `videod` daemon
  (the `videod` grep hits are kernel modules `videodev`/`videobuf2` and
  `linux/videodev2.h` — false positives).
- **Audio playout for decoded audio is being built right now** by the
  native-media calls work (`~/workspace/sevynos-native-media-calls/DESIGN.md`
  §3): a `/sevyn-remote-audio` SHM ring with `LIVESTART`/`LIVESTOP` verbs in
  audiod; a live-playback thread writes PCM to a second ALSA handle on
  `"default"` (dmix mixes it with Music). The Video component reuses this
  instead of building its own audio path.
- **Image budget:** GitHub caps release assets at 2 GiB
  (`v2/image/make-disk-image.py:23`, `public-build.yml:256-264`); the partition
  layout floor is 2 GiB (1152+864=2016 MiB); the nightly `.img.gz` is ~995 MB
  (874 → ~995 MB with the NVIDIA firmware, 2026-12-04). A decoder in the
  12–30 MB range is ~1–3% of the gzipped asset and fits; the raw rootfs has
  headroom but the exact free space was not measured — the build must assert
  it, not assume it.
- **React Native core has never shipped a Video component.** Video on RN has
  always been a community library; `react-native-video` is the de-facto
  standard API. A first-party SevynOS `Video` therefore has to match the API
  developers already know, not invent a new one.

## 1. Decoder — recommendation: minimal vendored ffmpeg (decode-only)

| Option | What it is | Formats (decode) | Size (installed, estimate) | License | Verdict |
|---|---|---|---|---|---|
| **ffmpeg, minimal decode-only build (RECOMMENDED)** | libavcodec + libavformat + libavutil + libswscale + libswresample, `--disable-gpl --disable-encoders --disable-muxers --disable-programs` | H.264, VP8, VP9 native; AV1 via dav1d; AAC, Opus, Vorbis, MP3 native; containers mp4/mov/mkv/webm; HLS + DASH demuxers in libavformat; HTTPS via OpenSSL (already in the image) | ~12–18 MB (Debian's full libavcodec60 alone is ~10 MB; a stripped decode-only build is smaller). Sizes are estimates — apt lists were unavailable in the sandbox, so the build must measure, not trust this. | LGPL 2.1+ if built without GPL parts (native decoders only, no x264/x265 encoders). Compatible with a free OS. | **Recommended.** One library covers containers + codecs + HLS/DASH + network. Staged by `copy-closure` like camd's libjpeg/libpng, matching the repo's vendoring habit (RN 0.88 vendored, stb_vorbis vendored). |
| GStreamer (core + base + good + bad + ugly + libav + soup) | Plugin pipeline (playbin / decodebin) | Same breadth via plugins; HLS via adaptivedemux2 (bad) + souphttpsrc (good) | ~30–45 MB installed, plus a plugin registry | LGPL 2.1 | Not recommended. Heavier, more moving parts (bus, pipeline per video, plugin registry), and the pipeline model is a bigger integration than ffmpeg's simple demux → decode loop. Its strengths (camera/DRM pipelines) don't apply here. |
| Assemble-from-parts (libvpx + dav1d + OpenH264 + minimp4 + hand-rolled HLS) | Separate C libs, own container/network code | VP8/VP9 (libvpx), AV1 (dav1d), H.264 (OpenH264, BSD), mp4 only (minimp4) | ~6–10 MB | Mixed BSD/LGPL, clean | Not recommended for v1. Smallest, but no DASH/HLS without writing parsers, more integration surface, more maintenance. Fallback if ffmpeg is rejected on policy. |

Notes on the recommendation:
- **Patents, not a blocker:** H.264/HEVC are patent-encumbered formats; shipping
  their decoders is what every Linux distro does. Note it, don't let it decide
  the decoder. AV1/VP8/VP9 are royalty-free.
- **Hardware decode is v2, not v1.** The Intel iGPU could do VA-API (libva +
  iHD driver — not in the image today); nouveau has no video decode. v1 is
  software decode. 1080p H.264/VP9 in software is fine on the GF65's Intel CPU;
  4K AV1 in software is heavy — that is a stated v1 limit, not a surprise.
- **How it gets into the image:** a vendored minimal ffmpeg build (source in
  the repo or a pinned tarball with sha256, built in the image script) staged
  by `copy-closure`, the same mechanism that stages camd's libjpeg/libpng.
  Installing Ubuntu's `libavcodec-dev` etc. via apt in the workflow is the
  fallback; it is less controlled (distro version drift, full-size libs).

## 2. "All kinds of videos" — v1 vs follow-up

### Inputs (v1)
| Input | Mechanism | v1? |
|---|---|---|
| Local file (`file://`, app bundle, Files) | libavformat demux from path | **v1** |
| Network progressive (http/https mp4, webm, mov) | libavformat + OpenSSL (already in image) | **v1** |
| HLS (`m3u8`, incl. adaptive bitrate) | libavformat hls demuxer (built in) | **v1** |
| DASH (mpd) | libavformat dash demuxer (built in) | Follow-up — the demuxer exists, but it is untested on SevynOS and doubles the streaming test matrix; bound v1 to HLS |
| RTMP / RTSP live ingest | libavformat protocols | Follow-up |
| Camera / screen as a "video" | Already covered: Camera component (live) and screencopy (C1) | Out of scope — different components |

### Codecs (v1)
| Codec | Decoder | v1? |
|---|---|---|
| H.264 (AVC) | ffmpeg native | **v1** — the format most videos on earth are in |
| VP8 / VP9 | ffmpeg native | **v1** — web / YouTube content |
| AAC, Opus, Vorbis, MP3 (audio) | ffmpeg native | **v1** |
| AV1 | dav1d (~2 MB, one extra lib) | Follow-up — one lib away; include if the ffmpeg build takes dav1d trivially, otherwise the first follow-up |
| HEVC (H.265) | ffmpeg native | Follow-up — technical support exists; patent posture is the only question, and it is a decision, not a build |
| AV2 / VVC / other | — | Out of scope |

### Explicitly out of v1
DRM (Widevine — needs a CDM; never in v1 scope), 360°/VR, HDR
tone-mapping (touches the C17 color-management work — follow-up), subtitles /
text tracks, picture-in-picture (needs compositor support — follow-up, Genesis
piece), casting.

## 3. API shape (what developers use)

Model it on `react-native-video` — that is the API RN developers already know —
as a first-party `Video` component shipped with the SevynOS RN runtime. Where it
must differ, say so in the docs.

```jsx
<Video
  source={{ uri: "https://cdn.example.com/clip.mp4" }}   // or file://, or a bundled asset
  paused={false}
  muted={false}
  volume={1.0}
  rate={1.0}
  repeat={false}
  resizeMode="cover"        // cover | contain | stretch — cover is parity with
                            // the Camera component's resizeMode="cover"
  fullscreen={false}
  onLoad={(e) => {}}        // { duration, width, height, ... }
  onProgress={(e) => {}}    // { currentTime, playableDuration }
  onEnd={() => {}}
  onError={(e) => {}}
  onBuffer={(e) => {}}      // { isBuffering }
  onFullscreenChange={(f) => {}}
  ref={videoRef}            // videoRef.current.seek(t), .presentFullscreenPlayer()
/>
```

- **Controls:** v1 ships NO built-in controls. The app builds its own
  play/pause/seek UI from the props and events (the Camera app already does
  this pattern with its own buttons over the stream). Built-in controls are a
  follow-up, not a v1 requirement.
- **Fullscreen:** via the existing Genesis fullscreen path (a window going
  fullscreen is already a compositor capability), not an AVPlayer-style
  presentation. `presentFullscreenPlayer()` maps to it.
- **Differences from `react-native-video`, stated:** no `drm` prop (no CDM),
  no `textTracks` in v1, no `pictureInPicture`, no `source.uri` for raw frames
  (frames go through the calls SHM surface, §4 — not this component), and the
  `filter` / `adTagUrl` surface is not carried over.
- **Both renderers, eventually:** v1 targets the legacy renderer (the only one
  shipping). A Fabric implementation of the component is a follow-up tied to
  the B-chain (§5) — the JS API must not change when it lands.

## 4. Relationship to the calls remote-video surface — verdict: SEPARATE, shared primitive

**Verdict: they stay separate components, sharing one frame-painting
primitive. The general `Video` component does NOT subsume the calls surface.**

Why separate:
- **Different inputs.** `Video` takes a URI/file/stream and demuxes + decodes
  a container. The calls surface takes already-decoded RGBA frames pushed by
  commsd over SHM (`/sevyn-remote-video`, `SEVYNVID` magic — native-media
  DESIGN.md §5). There is no URI to hand a `Video` component for a live call.
- **Different lifecycles.** `Video` is app-driven: play/pause/seek/buffer/end.
  The calls surface is daemon-driven: always live while in a call, 1:1, no
  seeking, sub-100 ms latency budget.
- **A unified component would need a frames/buffer input mode** that no
  existing video API has and no consumer except calls would use — speculative
  API design that delays both pieces. The SHM surface is already designed and
  in build; folding it in now would stall it.

What is shared (the primitive, not the component):
- The painter's live-frame client. The native-media build is adding a SECOND
  live-frame client for `/sevyn-remote-video` because the painter is hardcoded
  to the camera (`painter.cc:334` `liveCameraOpen()` opens the canonical SHM
  name and ignores anything else). That client becomes the generic
  "live frame surface": `videod` writes decoded frames to a per-video SHM
  segment using the same `cam_frame_header` layout (64-byte header + RGBA,
  seqlock, own magic), and the painter paints it through the same op family
  (a new op kind, e.g. `liveVideoImage` — not a reused `liveImage` with a
  different asset, for the same reason the remote-video design needed a new
  op). If a frames-input mode for `Video` is ever wanted, it reuses this
  segment protocol as a follow-up — it is not designed now.

## 5. Dependencies — can it build now?

| Dependency | State (main 3a437f1d) | Blocks v1? |
|---|---|---|
| Legacy renderer path (`Sevyn.*` global + renderer ops + painter) | Exists and is proven by Camera (`liveImage` op, cover-fit) | **No — this is the v1 path** |
| Decoder (ffmpeg) staged in the image | Does not exist — new work, no dependency | No — it is part of the build, not a gate |
| `videod` daemon (decode loop, demux, SHM frames, control socket) | Does not exist — new, mirrors camd/audiod | No — it is part of the build |
| audiod live-input for decoded audio | Being built by the native-media calls work (DESIGN.md §3: `/sevyn-remote-audio` ring, `LIVESTART`/`LIVESTOP`) | **Ordering interaction, not a hard gate.** If calls lands first, `Video` reuses it. If `Video` builds first, it builds the live-input itself and calls reuses it. The two builds must not build it twice. |
| Painter live-frame client (second client, generic) | Being built by the native-media calls work (remote video) | Same ordering interaction as audio — whoever lands first builds the primitive, the other reuses it |
| B1/B2 chain (Fabric ImageManager B1d, frame clock B1e, TurboModule registry B2) | Not done. Fabric C++ host exists (`v2/rn/host/fabric/`); the TurboModule `.cpp` (`react_nativemodule_core`) is NOT in the vendor tree (`fabric/CMakeLists.txt:286`); `FBReactNativeSpecJSI.h` specs are extracted only. #256 (B1c) is in flight. | **Blocks only the Fabric implementation** of the component, not v1. v1 is legacy-renderer; Fabric support is a follow-up after the B-chain |
| Genesis / compositor | Nothing new needed for v1 — video paints inside the app's own surface like the camera preview; fullscreen uses the existing fullscreen path | No |
| Shell-fork (shell moves to Fabric) | Decided, off the critical path (after the B1/B2 chain + Tokrah-through-Fabric done-line) | No — the component's JS API is renderer-independent by design |

**Bottom line: v1 can build now.** Nothing it needs is gated on unfinished
work except the two ordering interactions with the native-media calls build
(audio live-input, painter live-frame client), which are coordination, not
gates.

## 6. Cost and files touched

Honest estimate, in agent-days (central, continuous agent time). The range
reflects integration and verification, not optimism.

| Piece | Days | Notes |
|---|---|---|
| Decoder staging (minimal ffmpeg build, image + `copy-closure`, size assert, license check) | 2–3 | Pinned source + sha256; `--disable-gpl`, decode-only |
| `videod` daemon (demux + decode loop, SHM frames, control socket/verbs, HLS fetching, A/V sync, tests) | 5–8 | Comparable to camd/audiod scale; HLS is the long pole |
| Host + renderer + painter (new op, video-surface client, cover-fit reuse, `Sevyn.video` control surface) | 3–5 | Reuses the live-frame primitive from the calls build |
| JS component + API (props/events, fullscreen, demo app, harness checks) | 3–4 | Includes a `video-check` harness in the m-check style |
| Audio (decode + feed the live-input ring, A/V sync) | 2–3 | Mostly integration if the live-input already exists |
| Image staging + CI + PR | 1–2 | |
| **Total** | **16–25** | Call it **~18–25 agent-days** with integration/verification |

Files / components touched:
- `v2/video/videod.c` (+ headers) — NEW daemon; `v2/video/test-videod.mjs`
- `v2/image/build-genesis-image.sh` (+ `build-m10/m11/m12/m13-image.sh`) —
  ffmpeg staging + `videod` install; `v2/image/copy-closure.py` (if the ffmpeg
  closure needs it)
- `v2/rn/host/painter.{cc,h}`, `v2/rn/host/sevyn-rn-host.cc`,
  `v2/rn/renderer/sevyn-renderer.js` — new op + video-surface client +
  `Sevyn.video` control surface
- `v2/apps/src/Video.tsx` — NEW first-party component (+ a demo/Photos
  integration to prove it in a real app)
- `v2/audio/audiod.c` — live-input verbs (shared with the native-media calls
  build; build once, reuse)
- `v2/image/video-check.*` + CI workflow wiring — new harness check in the
  m-check style
- `v2/rn/host/test-*` — host unit checks for the new op

## Open questions (for Kevon — not decided in this scope)

1. **AV1 in v1 or follow-up?** It is one extra lib (dav1d, ~2 MB). Including it
   makes "all kinds of videos" truer on day one; excluding it keeps v1 tighter.
2. **HEVC stance?** Technically free in ffmpeg; the only question is patent
   posture. Ship it or hold it?
3. **Built-in controls?** v1 says no (apps build their own). If the first
   showcase app needs them, that changes the JS scope.
4. **Does the first showcase go in Photos (play a video file) or a new Video
   app?** Photos already has the file-browsing surface; a dedicated app is a
   bigger statement.
5. **DRM — ever?** v1 says no. If Tokrah or a future app needs protected
   playback, that is a separate decision with a CDM, not a v1 item.

## Verification notes

- Facts checked against the SevynOS main `3a437f1d` tarball
  (codeload, downloaded 2026-12-05; `/tmp` is wiped between segments, so the
  tarball was re-downloaded for this scope).
- Decoder sizes are estimates (apt lists were unavailable in the sandbox) and
  are labeled as such — the build must measure the real installed size and
  assert it against the 2 GiB cap.
- No `git fetch` / `git clone` was run. No code was written. No PR was opened.

## Repo placement (Kevon, 2026-12-05 ~13:22 EST) — CORRECTS the file paths in this doc
- This component lives in a SEPARATE repo — the SevynOS React Native repo — NOT in sevynos `v2/`. The file paths named in this scope (`v2/video/videod.c`, `v2/apps/src/Video.tsx`, `painter.{cc,h}`, `sevyn-rn-host.cc`, image scripts) are sevynos-repo paths from the pre-decision scoping; they map to the RN repo's layout once that repo exists. No such repo exists yet (verified 2026-12-05: realkevonporter has sevyn-id, genesis, react-native-ar-effects, sevynos, expo, littlelemon) — it needs creating.
- Module strategy for that repo (Kevon): extend existing modules to support SevynOS; if a module isn't open source, build our own with an interface that makes ours a drop-in replacement. This Video component is the first case of the second branch only if no open-source video module can be extended — the extend-first check is part of the build, not the scope.
