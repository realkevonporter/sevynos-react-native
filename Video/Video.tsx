// SevynOS first-party Video component — v1.
//
// The API shape mirrors expo-video 56.1.2 (types read from Kevon's expo
// fork: packages/expo-video/src/VideoPlayer.types.ts,
// VideoView.types.ts, VideoPlayerEvents.types.ts). It is NOT expo-video:
// the native side is videod (v2/video), reached through the Sevyn.video*
// host functions, and the view paints videod's SHM frames through the
// painter's live-video surface — there is no ExoPlayer / AVPlayer here.
//
// Host surface (painter piece owns it; this file only calls it):
//   Sevyn.videoOpen(uri)            -> Promise<string> (one JSON line)
//   Sevyn.videoPlay(id) / videoPause(id) / videoSeek(id, seconds)
//   Sevyn.videoStop(id) / videoStatus(id)
// Each returns a Promise of the daemon's JSON reply line (the
// Sevyn.audio* pattern: a socket roundtrip must never block the JS
// thread). This file parses the line and rejects with a VideoError
// carrying the daemon's stable code.
//
// v1 limits (see Video/README.md for the full DIFFERENCES list):
//   - No DRM, no text/subtitle tracks, no picture-in-picture, no DASH,
//     no AV1/HEVC decode.
//   - No built-in controls and no fullscreen presentation:
//     nativeControls is accepted and ignored; fullscreen is the
//     Genesis window-fullscreen path, not a player presentation.
//   - volume / muted / playbackRate are stored JS-side and reported
//     in events, but v1 has no host verb to apply them to the daemon
//     (the hardware Master is the volume; playback stays 1x).
//   - currentTime / duration come from the daemon (videoStatus), never
//     from a JS clock — the same rule as the audio adapter: there is
//     nothing here that can drift from what is actually playing.

import * as React from "react";
import type { ReactNode } from "react";
import { Image, View } from "react-native";
import type { ViewProps } from "react-native";

// ---------------------------------------------------------------------------
// Host surface
// ---------------------------------------------------------------------------

/**
 * The Sevyn.video* host functions (installed by the host's JSI layer,
 * v2/rn/host/sevyn-rn-host.cc — the painter piece owns that side).
 * Each returns a Promise of ONE JSON line: the videod reply, or a
 * synthesized {ok:false, code, message} line when the host rejected the
 * call before any I/O. Read through globalThis (the sevyn-audio.js
 * pattern) so this module needs no ambient Sevyn declaration.
 */
interface SevynVideoHost {
  videoOpen(uri: string): Promise<string>;
  videoPlay(id: number): Promise<string>;
  videoPause(id: number): Promise<string>;
  videoSeek(id: number, seconds: number): Promise<string>;
  videoStop(id: number): Promise<string>;
  videoStatus(id: number): Promise<string>;
}

function sevynVideoHost(): SevynVideoHost | null {
  const host = (globalThis as unknown as { Sevyn?: unknown }).Sevyn;
  if (host === null || host === undefined || typeof host !== "object") {
    return null;
  }
  return host as SevynVideoHost;
}

// ---------------------------------------------------------------------------
// Types mirrored from expo-video 56.1.2
// ---------------------------------------------------------------------------

/**
 * A rejected video call. `code` is stable — callers switch on it.
 * Daemon codes pass through unchanged (bad-argument, open-failed,
 * no-video-stream, unsupported-codec, too-many-videos, no-such-video);
 * this file adds video-unavailable (host missing / transport failure),
 * drm-unsupported, unsupported-source and unsupported-content-type.
 *
 * A function constructor, NOT `class VideoError extends Error`: esbuild
 * bundles a class as a class expression, and Hermes 0.13.0 rejects
 * that at the hermesc step ("Invalid expression encountered") — the
 * Music bundle failed the M13 image build on it (see AudiodError in
 * v2/rn/renderer/sevyn-audio.js). The function form is identical at
 * runtime: `new VideoError(code, message)`, `instanceof VideoError`,
 * `instanceof Error`, `.code`, `.message`, `.name`.
 */
export interface VideoError extends Error {
  readonly code: string;
}

function VideoErrorImpl(
  this: { name: string; code: string; message: string },
  code: string,
  message: string,
): void {
  this.name = "VideoError";
  this.code = code;
  this.message = message;
  // captureStackTrace is a V8/Node extension, not in the ES/DOM libs:
  // read it through a cast so this file typechecks without @types/node.
  const captureStackTrace = (
    Error as unknown as {
      captureStackTrace?: (target: object, ctor?: unknown) => void;
    }
  ).captureStackTrace;
  if (typeof captureStackTrace === "function") {
    captureStackTrace(this, VideoErrorImpl);
  }
}
VideoErrorImpl.prototype = Object.create(Error.prototype);
VideoErrorImpl.prototype.constructor = VideoErrorImpl;

export const VideoError = VideoErrorImpl as unknown as {
  new (code: string, message: string): VideoError;
  readonly prototype: VideoError;
};

/**
 * Contains information about any errors that the player encountered
 * during the playback.
 */
export type PlayerError = {
  message: string;
};

/**
 * Describes the current status of the player.
 * - `idle`: The player is not playing or loading any videos.
 * - `loading`: The player is loading video data from the provided source
 * - `readyToPlay`: The player has loaded enough data to start playing or to continue playback.
 * - `error`: The player has encountered an error while loading or playing the video.
 */
export type VideoPlayerStatus = "idle" | "loading" | "readyToPlay" | "error";

export type VideoSource = string | number | null | VideoSourceObject;

export type VideoSourceObject = {
  /**
   * The URI of the video. Passed through to videod unchanged —
   * `file://` for a local file, `http(s)://` for progressive or HLS.
   *
   * This property is exclusive with the `assetId` property. When both are present, the `assetId` will be ignored.
   */
  uri?: string;

  /**
   * The asset ID of a local video asset, acquired with the `require` function.
   * This property is exclusive with the `uri` property. When both are present, the `assetId` will be ignored.
   *
   * Not resolvable in v1 (no asset resolver in the RN repo yet):
   * opening a number / assetId-only source rejects with a
   * VideoError (`unsupported-source`). See Video/README.md.
   */
  assetId?: number;

  /**
   * Specifies the DRM options which will be used by the player while loading the video.
   *
   * Never in v1 (no CDM): a source carrying `drm` rejects with a
   * VideoError (`drm-unsupported`). See Video/README.md.
   */
  drm?: DRMOptions;

  /**
   * Specifies information which will be displayed in the now playing notification.
   * When undefined the player will display information contained in the video metadata.
   *
   * Accepted and ignored in v1: SevynOS has no now-playing notification.
   */
  metadata?: VideoMetadata;

  /**
   * Specifies headers sent with the video request.
   * > For DRM license headers use the `headers` field of [`DRMOptions`](#drmoptions).
   *
   * Accepted and ignored in v1: videod takes only a URI, there is no
   * header channel to the daemon yet.
   */
  headers?: Record<string, string>;

  /**
   * Specifies whether the player should use caching for the video.
   * @default false
   *
   * Accepted and ignored in v1: no video cache exists yet.
   */
  useCaching?: boolean;

  /**
   * Specifies the content type of the video source. When set to `'auto'`, the player will try to automatically determine the content type.
   *
   * You should use this property when playing HLS, SmoothStreaming or DASH videos from an uri, which does not contain a standardized extension for the corresponding media type.
   * @default 'auto'
   *
   * `'dash'` / `'smoothStreaming'` reject in v1 with a VideoError
   * (`unsupported-content-type`): DASH is a follow-up, SmoothStreaming
   * is not on the roadmap. `'hls'` and `'progressive'` are v1.
   */
  contentType?: ContentType;
};

/**
 * Contains information that will be displayed in the now playing notification when the video is playing.
 */
export type VideoMetadata = {
  /**
   * The title of the video.
   */
  title?: string;
  /**
   * Secondary text that will be displayed under the title.
   */
  artist?: string;
  /**
   * The uri of the video artwork.
   */
  artwork?: string;
};

/**
 * Specifies which type of DRM to use:
 * - Android supports ClearKey, PlayReady and Widevine.
 * - iOS supports FairPlay.
 */
export type DRMType = "clearkey" | "fairplay" | "playready" | "widevine";

/**
 * Specifies DRM options which will be used by the player while loading the video.
 */
export type DRMOptions = {
  /**
   * Determines which type of DRM to use.
   */
  type: DRMType;

  /**
   * Determines the license server URL.
   */
  licenseServer: string;

  /**
   * Determines headers sent to the license server on license requests.
   */
  headers?: Record<string, string>;

  /**
   * Specifies whether the DRM is a multi-key DRM.
   */
  multiKey?: boolean;

  /**
   * Specifies the content ID of the stream.
   */
  contentId?: string;

  /**
   * Specifies the certificate URL for the FairPlay DRM.
   */
  certificateUrl?: string;

  /**
   * Specifies the base64 encoded certificate data for the FairPlay DRM.
   * When this property is set, the `certificateUrl` property is ignored.
   */
  base64CertificateData?: string;
};

/**
 * Specifies the content type of the source.
 *
 * - `auto`: The player will automatically determine the content type of the video.
 * - `progressive`: The player will use progressive download content type. This is the default `ContentType` when the uri does not contain an extension.
 * - `hls`: The player will use HLS content type.
 * - `dash`: The player will use DASH content type (Android-only).
 * - `smoothStreaming`: The player will use SmoothStreaming content type (Android-only).
 *
 * @default `auto`
 */
export type ContentType = "auto" | "progressive" | "hls" | "dash" | "smoothStreaming";

/**
 * Specifies a VideoTrack loaded from a [`VideoSource`](#videosource).
 */
export type VideoTrack = {
  /**
   * The id of the video track.
   *
   * > This field is platform-specific and may return different depending on the operating system.
   */
  id: string;

  /**
   * The URL of the `VideoTrack` for HLS video sources. `null` for other source types.
   */
  url: string | null;

  /**
   * Size of the video track.
   */
  size: VideoSize;

  /**
   * MimeType of the video track or null if unknown.
   */
  mimeType: string | null;

  /**
   * Indicates whether the video track format is supported by the device.
   */
  isSupported: boolean;

  /**
   * Specifies the bitrate in bits per second. This is the peak bitrate if known, or else the average bitrate if known, or else null.
   *
   * @deprecated Use `peakBitrate` or `averageBitrate` instead.
   */
  bitrate: number | null;

  /**
   * Specifies the average bitrate in bits per second or null if the value is unknown.
   *
   */
  averageBitrate: number | null;

  /**
   * Specifies the average bitrate in bits per second or null if the value is unknown.
   */
  peakBitrate: number | null;

  /**
   * Specifies the frame rate of the video track in frames per second.
   */
  frameRate: number | null;

  /**
   * Specifies the video range of the video track.
   */
  videoRange: VideoRange;
};

/**
 * Specifies the size of a video track.
 */
export type VideoSize = {
  /**
   * Width of the video track in pixels.
   */
  width: number;
  /**
   * Height of the video track in pixels.
   */
  height: number;
};

/**
 * Specifies the dynamic range of the video content.
 * - `sdr`: Standard Dynamic Range video.
 * - `hlg`: Hybrid Log-Gamma - HDR backward-compatible with SDR displays
 * - `pq`: Perceptual Quantizer - Formats like HDR10 and Dolby Vision
 */
export type VideoRange = "sdr" | "hlg" | "pq";

export type AudioTrack = {
  /**
   * A string used by expo-video to identify the audio track.
   */
  id?: string;

  /**
   * Language of the audio track. For example, 'en', 'pl', 'de'.
   */
  language: string;

  /**
   * Label of the audio track in the language of the device.
   */
  label: string;

  /**
   * Name of the audio track as specified in the media source.
   */
  name?: string;

  /**
   * Indicates whether this is the default audio track.
   */
  isDefault?: boolean;

  /**
   * Indicates whether this track should be auto-selected based on user preferences.
   */
  autoSelect?: boolean;
};

export type SubtitleTrack = {
  /**
   * A string used by `expo-video` to identify the subtitle track.
   */
  id?: string;

  /**
   * Language of the subtitle track. For example, `en`, `pl`, `de`.
   */
  language: string;

  /**
   * Label of the subtitle track in the language of the device.
   */
  label: string;

  /**
   * Name of the subtitle track as specified in the media source.
   */
  name?: string;

  /**
   * Indicates whether this is the default subtitle track.
   */
  isDefault?: boolean;

  /**
   * Indicates whether this track should be auto-selected based on user preferences.
   */
  autoSelect?: boolean;
};

// ---------------------------------------------------------------------------
// Player events (expo-video 56.1.2 VideoPlayerEvents)
// ---------------------------------------------------------------------------

/**
 * Handlers for events which can be emitted by the player.
 *
 * In v1 these fire: statusChange, playingChange, playbackRateChange,
 * volumeChange, mutedChange, playToEnd, timeUpdate, sourceChange,
 * videoTrackChange, sourceLoad. The track-change events for audio /
 * subtitles and isExternalPlaybackActiveChange never fire in v1 (no
 * track selection, no external playback) — see Video/README.md.
 */
export type VideoPlayerEvents = {
  /**
   * Handler for an event emitted when the status of the player changes.
   */
  statusChange(payload: StatusChangeEventPayload): void;

  /**
   * Handler for an event emitted when the player starts or stops playback.
   */
  playingChange(payload: PlayingChangeEventPayload): void;

  /**
   * Handler for an event emitted when the `playbackRate` property of the player changes.
   */
  playbackRateChange(payload: PlaybackRateChangeEventPayload): void;

  /**
   * Handler for an event emitted when the `volume` of `muted` property of the player changes.
   */
  volumeChange(payload: VolumeChangeEventPayload): void;

  /**
   * Handler for an event emitted when the `muted` property of the player changes
   */
  mutedChange(payload: MutedChangeEventPayload): void;

  /**
   * Handler for an event emitted when the player plays to the end of the current source.
   */
  playToEnd(): void;

  /**
   * Handler for an event emitted in a given interval specified by the `timeUpdateEventInterval`.
   */
  timeUpdate(payload: TimeUpdateEventPayload): void;

  /**
   * Handler for an event emitted when the current media source of the player changes.
   */
  sourceChange(payload: SourceChangeEventPayload): void;

  /**
   * Handler for an event emitted when the available subtitle tracks change.
   */
  availableSubtitleTracksChange(payload: AvailableSubtitleTracksChangeEventPayload): void;

  /**
   * Handler for an event emitted when the current subtitle track changes.
   */
  subtitleTrackChange(payload: SubtitleTrackChangeEventPayload): void;

  /**
   * Handler for an event emitted when the available audio tracks change.
   */
  availableAudioTracksChange(payload: AvailableAudioTracksChangeEventPayload): void;

  /**
   * Handler for an event emitted when the current audio track changes.
   */
  audioTrackChange(payload: AudioTrackChangeEventPayload): void;

  /**
   * Handler for an event emitted when the current video track changes.
   */
  videoTrackChange(payload: VideoTrackChangeEventPayload): void;

  /**
   * Handler for an event emitted when the player has finished loading metadata for the current video source.
   * This event is emitted when the player has finished metadata for a [`VideoSource`](#videosource), but it doesn't mean that there is enough data buffered to start the playback.
   */
  sourceLoad(payload: SourceLoadEventPayload): void;

  /**
   * Handler for an event emitted when the video player starts or stops sharing the video via AirPlay.
   */
  isExternalPlaybackActiveChange(
    payload: IsExternalPlaybackActiveChangeEventPayload,
  ): void;
};

/**
 * Data delivered with the [`statusChange`](#videoplayerevents) event.
 */
export type StatusChangeEventPayload = {
  /**
   * New status of the player.
   */
  status: VideoPlayerStatus;

  /**
   * Previous status of the player.
   */
  oldStatus?: VideoPlayerStatus;

  /**
   * Error object containing information about the error that occurred.
   */
  error?: PlayerError;
};

/**
 * Data delivered with the [`playingChange`](#videoplayerevents) event.
 */
export type PlayingChangeEventPayload = {
  /**
   * Boolean value whether the player is currently playing.
   */
  isPlaying: boolean;

  /**
   * Previous value of the `isPlaying` property.
   */
  oldIsPlaying?: boolean;
};

/**
 * Data delivered with the [`playbackRateChange`](#videoplayerevents) event.
 */
export type PlaybackRateChangeEventPayload = {
  /**
   * Float value indicating the current playback speed of the player.
   */
  playbackRate: number;

  /**
   * Previous value of the `playbackRate` property.
   */
  oldPlaybackRate?: number;
};

/**
 * Data delivered with the [`volumeChange`](#videoplayerevents) event.
 */
export type VolumeChangeEventPayload = {
  /**
   * Float value indicating the current volume of the player.
   */
  volume: number;

  /**
   * Previous value of the `volume` property.
   */
  oldVolume?: number;
};

/**
 * Data delivered with the [`mutedChange`](#mutedchange) event.
 */
export type MutedChangeEventPayload = {
  /**
   * Boolean value whether the player is currently muted.
   */
  muted: boolean;

  /**
   * Previous value of the `isMuted` property.
   */
  oldMuted?: boolean;
};

/**
 * Data delivered with the [`sourceChange`](#videoplayerevents) event.
 */
export type SourceChangeEventPayload = {
  /**
   * New source of the player.
   */
  source: VideoSource;

  /**
   * Previous source of the player.
   */
  oldSource?: VideoSource;
};

/**
 * Data delivered with the [`timeUpdate`](#videoplayerevents) event, contains information about the current playback progress.
 */
export type TimeUpdateEventPayload = {
  /**
   * Float value indicating the current playback time in seconds. Same as the [`currentTime`](#currenttime) property.
   */
  currentTime: number;

  /**
   * The exact timestamp when the currently displayed video frame was sent from the server,
   * based on the `EXT-X-PROGRAM-DATE-TIME` tag in the livestream metadata.
   * Same as the [`currentLiveTimestamp`](#currentlivetimestamp) property.
   */
  currentLiveTimestamp: number | null;

  /**
   * Float value indicating the latency of the live stream in seconds.
   * Same as the [`currentOffsetFromLive`](#currentoffsetfromlive) property.
   */
  currentOffsetFromLive: number | null;

  /**
   * Float value indicating how far the player has buffered the video in seconds.
   * Same as the [`bufferedPosition`](#bufferedPosition) property.
   */
  bufferedPosition: number;
};

export type SubtitleTrackChangeEventPayload = {
  /**
   * New subtitle track of the player.
   */
  subtitleTrack: SubtitleTrack | null;

  /**
   * Previous subtitle track of the player.
   */
  oldSubtitleTrack?: SubtitleTrack | null;
};

/**
 * Data delivered with the [`videoTrackChange`](#videoplayerevents) event, contains information about the video track which is currently being played.
 */
export type VideoTrackChangeEventPayload = {
  /**
   * New video track of the player.
   */
  videoTrack: VideoTrack | null;

  /**
   * Previous video track of the player.
   */
  oldVideoTrack?: VideoTrack | null;
};

export type AvailableSubtitleTracksChangeEventPayload = {
  /**
   * Array of available subtitle tracks.
   */
  availableSubtitleTracks: SubtitleTrack[];

  /**
   * Previous array of available subtitle tracks.
   */
  oldAvailableSubtitleTracks?: SubtitleTrack[];
};

/**
 * Data delivered with the [`sourceLoad`](#videoplayerevents) event, contains information about the video source that has finished loading.
 */
export type SourceLoadEventPayload = {
  /**
   * The video source that has been loaded.
   */
  videoSource: VideoSource | null;

  /**
   * Duration of the video source in seconds.
   */
  duration: number;

  /**
   * Video tracks available for the loaded video source.
   */
  availableVideoTracks: VideoTrack[];

  /**
   * Subtitle tracks available for the loaded video source.
   */
  availableSubtitleTracks: SubtitleTrack[];

  /**
   * Audio tracks available for the loaded video source.
   */
  availableAudioTracks: AudioTrack[];
};

export type AudioTrackChangeEventPayload = {
  /**
   * New audio track of the player.
   */
  audioTrack: AudioTrack | null;

  /**
   * Previous audio track of the player.
   */
  oldAudioTrack?: AudioTrack | null;
};

export type AvailableAudioTracksChangeEventPayload = {
  /**
   * Array of available audio tracks.
   */
  availableAudioTracks: AudioTrack[];

  /**
   * Previous array of available audio tracks.
   */
  oldAvailableAudioTracks?: AudioTrack[];
};

export type IsExternalPlaybackActiveChangeEventPayload = {
  /**
   * The current external playback status.
   */
  isExternalPlaybackActive: boolean;

  /**
   * The previous external playback status.
   */
  oldIsExternalPlaybackActive?: boolean;
};

/**
 * A subscription returned by `VideoPlayer.addListener` — the
 * expo-modules-core SharedObject listener contract. Call `remove()` to
 * unsubscribe.
 */
export type VideoPlayerSubscription = {
  remove(): void;
};

// ---------------------------------------------------------------------------
// Host-call plumbing (mirrors sevyn-audio.js)
// ---------------------------------------------------------------------------

// videod's OPEN reply, per the build DESIGN.
type VideoOpenReply = {
  ok: boolean;
  id?: number;
  shm?: string;
  width?: number;
  height?: number;
  duration?: number;
  hasAudio?: boolean;
  codec?: string;
  code?: string;
  message?: string;
  error?: string;
};

// videod's STATUS reply, per the build DESIGN.
type VideoStatusReply = {
  ok: boolean;
  state?: string;
  currentTime?: number;
  duration?: number;
  width?: number;
  height?: number;
  fps?: number;
  frames?: number;
  audioFrames?: number;
  code?: string;
  message?: string;
  error?: string;
};

// Parse one host reply. The audio pattern says the host resolves with a
// JSON line (string); accept an already-parsed object too, so a host
// that resolves with the parsed reply works the same way. A malformed
// line or a non-object is a broken daemon (video-unavailable);
// {ok:false} carries the daemon's own stable code.
function parseReply(json: unknown): Record<string, unknown> {
  let parsed: unknown = json;
  if (typeof json === "string") {
    try {
      parsed = JSON.parse(json);
    } catch {
      throw new VideoError("video-unavailable", "Video service sent a bad reply.");
    }
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new VideoError("video-unavailable", "Video service sent a bad reply.");
  }
  return parsed as Record<string, unknown>;
}

function errorFromReply(reply: Record<string, unknown>): VideoError {
  const code = typeof reply.code === "string" ? reply.code : "decode-error";
  const message =
    typeof reply.message === "string"
      ? reply.message
      : typeof reply.error === "string"
        ? reply.error
        : "Video service failed.";
  return new VideoError(code, message);
}

// Call one Sevyn.video* host function. A missing function (an old host
// bundle) is video-unavailable, never a TypeError escaping to the
// caller. The host always resolves with a JSON line; it never rejects,
// so a rejection here is a host bug, mapped the same way.
function callHost(
  fnName: keyof SevynVideoHost,
  ...args: Array<string | number>
): Promise<Record<string, unknown>> {
  const host = sevynVideoHost();
  const fn =
    host !== null && typeof host[fnName] === "function"
      ? (host[fnName] as (...a: Array<string | number>) => unknown)
      : null;
  if (fn === null) {
    return Promise.reject(
      new VideoError("video-unavailable", "Video service is unavailable on this host."),
    );
  }
  let result: unknown;
  try {
    result = fn(...args);
  } catch (err) {
    return Promise.reject(
      new VideoError(
        "video-unavailable",
        "Video service failed: " + (err instanceof Error ? err.message : String(err)),
      ),
    );
  }
  return Promise.resolve(result).then(
    (reply) => parseReply(reply),
    (err: unknown) =>
      Promise.reject(
        new VideoError(
          "video-unavailable",
          "Video service failed: " + (err instanceof Error ? err.message : String(err)),
        ),
      ),
  );
}

// ---------------------------------------------------------------------------
// Source resolution (expo-video's parseSource, SevynOS rules)
// ---------------------------------------------------------------------------

// Resolve a VideoSource to the URI videod opens. Throws a VideoError
// with a stable code when the source cannot play in v1 — the load then
// surfaces as status 'error', exactly like a daemon open failure.
function resolveVideoUri(source: VideoSource): string {
  if (source === null || source === undefined) {
    throw new VideoError("bad-argument", "Video playback requires a source.");
  }
  if (typeof source === "number") {
    // A bundled asset (require(...)). There is no asset resolver in
    // the RN repo yet, so there is no URI to hand videod.
    throw new VideoError(
      "unsupported-source",
      "Bundled asset sources (require(...)) are not supported yet: " +
        "there is no asset resolver to turn an asset ID into a URI.",
    );
  }
  if (typeof source === "string") {
    if (source === "") {
      throw new VideoError("bad-argument", "Video source URI is empty.");
    }
    if (source.toLowerCase().endsWith(".mpd")) {
      throw new VideoError(
        "unsupported-content-type",
        "DASH sources are not supported in v1 (HLS is the v1 streaming format).",
      );
    }
    return source;
  }
  if (source.drm !== undefined && source.drm !== null) {
    throw new VideoError(
      "drm-unsupported",
      "DRM-protected video is never supported in v1 (no CDM).",
    );
  }
  if (source.contentType === "dash" || source.contentType === "smoothStreaming") {
    throw new VideoError(
      "unsupported-content-type",
      `Content type '${source.contentType}' is not supported in v1.`,
    );
  }
  if (typeof source.uri === "string" && source.uri !== "") {
    if (source.uri.toLowerCase().endsWith(".mpd")) {
      throw new VideoError(
        "unsupported-content-type",
        "DASH sources are not supported in v1 (HLS is the v1 streaming format).",
      );
    }
    return source.uri;
  }
  if (typeof source.assetId === "number") {
    throw new VideoError(
      "unsupported-source",
      "Bundled asset sources (assetId) are not supported yet: " +
        "there is no asset resolver to turn an asset ID into a URI.",
    );
  }
  throw new VideoError("bad-argument", "Video source has neither a uri nor an assetId.");
}

// Stable key for a source, for the useVideoPlayer dependency: the same
// rule expo-video uses (JSON.stringify of the parsed source).
function videoSourceKey(source: VideoSource): string {
  if (typeof source === "string" || typeof source === "number") {
    return JSON.stringify(source);
  }
  if (source === null || source === undefined) {
    return "null";
  }
  return JSON.stringify(source);
}

// ---------------------------------------------------------------------------
// VideoPlayer
// ---------------------------------------------------------------------------

// How often the player asks videod for status while a source is loaded.
// videod is authoritative for currentTime / state, and the host surface
// is one-shot calls, so v1 polls; a push-based status channel is a
// follow-up. 4 roundtrips/s over a local socket is cheap.
const STATUS_POLL_MS = 250;

// videod daemon states (build DESIGN): opened, playing, paused, ended,
// buffering.
type DaemonState = "opened" | "playing" | "paused" | "ended" | "buffering";

/**
 * A class that represents an instance of the video player.
 *
 * Mirrors expo-video 56.1.2's VideoPlayer for the v1 subset (see the
 * file header and Video/README.md for what is left out). It is NOT an
 * expo-modules-core SharedObject — that package is not vendored in the
 * RN repo yet — but it implements the same listener contract:
 * addListener(eventName, listener) returns a subscription with
 * remove(), and release() frees the player like the hook's
 * useReleasingSharedObject does in expo-video.
 *
 * No Sevyn.* call may block the JS thread: every host call is async
 * (the host resolves a Promise off-thread) and every public method
 * returns immediately; load failures surface as status 'error' plus a
 * statusChange event, never as a synchronous throw.
 */
export class VideoPlayer {
  // -- expo-video properties (v1 subset) -----------------------------------

  /**
   * Determines whether the player should automatically replay after reaching the end of the video.
   * @default false
   */
  loop: boolean = false;

  /**
   * Boolean value whether the player is currently muted.
   * Setting this property to `true`/`false` will mute/unmute the player.
   * @default false
   *
   * Stored JS-side in v1: there is no host verb to mute the daemon's
   * audio yet, so setting this changes the reported state (and fires
   * mutedChange) but does not silence playback. Follow-up: a
   * videoSetMuted host verb / audiod-side mute.
   */
  get muted(): boolean {
    return this._muted;
  }

  set muted(muted: boolean) {
    if (this._muted === muted) {
      return;
    }
    const oldMuted = this._muted;
    this._muted = muted;
    this._emit("mutedChange", { muted, oldMuted });
  }

  /**
   * Float value between `0` and `1.0` representing the current volume.
   * Muting the player doesn't affect the volume. In other words, when the player is muted, the volume is the same as
   * when unmuted. Similarly, setting the volume doesn't unmute the player.
   * @default 1.0
   *
   * Stored JS-side in v1: there is no separate video volume — the
   * hardware Master is the volume (build DESIGN) — so setting this
   * changes the reported state (and fires volumeChange) but does not
   * change the output level.
   */
  get volume(): number {
    return this._volume;
  }

  set volume(volume: number) {
    const clamped = Math.min(1, Math.max(0, volume));
    if (this._volume === clamped) {
      return;
    }
    const oldVolume = this._volume;
    this._volume = clamped;
    this._emit("volumeChange", { volume: clamped, oldVolume });
  }

  /**
   * Float value between `0` and `16.0` indicating the current playback speed of the player.
   * @default 1.0
   *
   * Stored JS-side in v1: videod plays at 1x and there is no host verb
   * to change the rate yet, so setting this changes the reported state
   * (and fires playbackRateChange) but does not change playback speed.
   * Follow-up: a rate-aware decode clock in videod.
   */
  get playbackRate(): number {
    return this._playbackRate;
  }

  set playbackRate(rate: number) {
    const clamped = Math.min(16, Math.max(0, rate));
    if (this._playbackRate === clamped) {
      return;
    }
    const oldPlaybackRate = this._playbackRate;
    this._playbackRate = clamped;
    this._emit("playbackRateChange", {
      playbackRate: clamped,
      oldPlaybackRate,
    });
  }

  /**
   * Float value indicating the interval in seconds at which the player will emit the [`timeUpdate`](#videoplayerevents) event.
   * When the value is equal to `0`, the event will not be emitted.
   *
   * @default 0
   */
  timeUpdateEventInterval: number = 0;

  // -- internal state -------------------------------------------------------

  private _source: VideoSource;
  private _status: VideoPlayerStatus = "idle";
  private _playing: boolean = false;
  private _currentTime: number = 0;
  private _duration: number = 0;
  private _muted: boolean = false;
  private _volume: number = 1.0;
  private _playbackRate: number = 1.0;
  private _videoTrack: VideoTrack | null = null;
  private _playOnReady: boolean = false;
  private _released: boolean = false;
  private _loadToken: number = 0;
  private _pollTimer: ReturnType<typeof setInterval> | null = null;
  private _lastTimeUpdateAt: number = 0;
  private _firstFrameSeen: boolean = false;
  private _firstFrameListeners: Set<() => void> = new Set();
  private _listeners: Map<string, Set<(payload: never) => void>> = new Map();
  // Serializes the control calls (play / pause / seek / replace) so a
  // pause can never overtake a seek it was issued after.
  private _chain: Promise<void> = Promise.resolve();

  /**
   * The videod id of the loaded video (1..4), or null when no video is
   * loaded. SevynOS-internal: it drives the `video:live:<id>` image
   * source VideoView renders. Not part of expo-video.
   */
  sevynVideoId: number | null = null;

  /**
   * Initializes a new video player instance with the given source.
   *
   * @param source The source of the video to be played.
   */
  constructor(source: VideoSource) {
    this._source = source;
    // Opening is async (a socket roundtrip); the constructor returns
    // immediately and the load reports through statusChange / sourceLoad
    // (or status 'error'). A null source is a valid idle player.
    if (source !== null && source !== undefined) {
      this._load(source).catch(() => undefined);
    }
  }

  // -- expo-video read-only properties --------------------------------------

  /**
   * Boolean value whether the player is currently playing.
   * > Use `play` and `pause` methods to control the playback.
   */
  get playing(): boolean {
    return this._playing;
  }

  /**
   * Float value indicating the current playback time in seconds.
   *
   * If the player is not yet playing, this value indicates the time position
   * at which playback will begin once the `play()` method is called.
   *
   * Setting `currentTime` to a new value seeks the player to the given time.
   */
  get currentTime(): number {
    return this._currentTime;
  }

  set currentTime(seconds: number) {
    this._seekTo(seconds);
  }

  /**
   * The exact timestamp when the currently displayed video frame was sent from the server,
   * based on the `EXT-X-PROGRAM-DATE-TIME` tag in the livestream metadata.
   * If this metadata is missing, this property will return `null`.
   *
   * Always null in v1: videod does not report program-date-time.
   */
  get currentLiveTimestamp(): number | null {
    return null;
  }

  /**
   * Float value indicating the latency of the live stream in seconds.
   * If a livestream doesn't have the required metadata, this will return `null`.
   *
   * Always null in v1: videod does not report live latency.
   */
  get currentOffsetFromLive(): number | null {
    return null;
  }

  /**
   * Float value indicating the duration of the current video in seconds.
   */
  get duration(): number {
    return this._duration;
  }

  /**
   * Boolean value indicating whether the player is currently playing a live stream.
   *
   * Always false in v1: live HLS is not distinguished from VOD.
   */
  get isLive(): boolean {
    return false;
  }

  /**
   * Indicates the current status of the player.
   */
  get status(): VideoPlayerStatus {
    return this._status;
  }

  /**
   * Float value indicating how far the player has buffered the video in seconds.
   *
   * This value is 0 when the player has not buffered up to the current playback time.
   * When it's impossible to determine the buffer state (for example, when the player isn't playing any media), this value is -1.
   *
   * Always -1 in v1: videod reports no buffered position.
   */
  get bufferedPosition(): number {
    return -1;
  }

  /**
   * Specifies the video track currently played by the player. `null` when no video is displayed.
   *
   * @default null
   */
  get videoTrack(): VideoTrack | null {
    return this._videoTrack;
  }

  /**
   * An array of video tracks available for the current video.
   *
   * In v1 this holds the single track videod opened (or is empty before
   * load). There is no multi-track selection yet.
   */
  get availableVideoTracks(): VideoTrack[] {
    return this._videoTrack === null ? [] : [this._videoTrack];
  }

  /**
   * An array of audio tracks available for the current video.
   *
   * Always empty in v1: videod reports no track list.
   */
  get availableAudioTracks(): AudioTrack[] {
    return [];
  }

  /**
   * An array of subtitle tracks available for the current video.
   *
   * Always empty in v1: there are no text tracks in v1.
   */
  get availableSubtitleTracks(): SubtitleTrack[] {
    return [];
  }

  // -- expo-video methods ---------------------------------------------------

  /**
   * Resumes the player.
   */
  play(): void {
    if (this._released) {
      return;
    }
    if (this._status === "loading") {
      // The load has not finished: play as soon as it is ready.
      this._playOnReady = true;
      return;
    }
    if (this._status !== "readyToPlay" || this.sevynVideoId === null) {
      return;
    }
    this._playOnReady = false;
    const id = this.sevynVideoId;
    void this._enqueue(async () => {
      if (this._released || this.sevynVideoId !== id) {
        return;
      }
      const reply = await callHostSafe("videoPlay", id);
      if (reply.ok !== true) {
        this._controlFailed(reply);
        return;
      }
      this._setPlaying(true);
      this._startPolling();
    });
  }

  /**
   * Pauses the player.
   */
  pause(): void {
    if (this._released) {
      return;
    }
    this._playOnReady = false;
    if (this._status !== "readyToPlay" || this.sevynVideoId === null) {
      return;
    }
    const id = this.sevynVideoId;
    void this._enqueue(async () => {
      if (this._released || this.sevynVideoId !== id) {
        return;
      }
      const reply = await callHostSafe("videoPause", id);
      if (reply.ok !== true) {
        this._controlFailed(reply);
        return;
      }
      this._setPlaying(false);
    });
  }

  /**
   * Replaces the current source with a new one.
   *
   * The load is async (a socket roundtrip): this returns immediately
   * and the result reports through statusChange / sourceLoad (or status
   * 'error'). Use `replaceAsync` to await the load.
   */
  replace(source: VideoSource): void {
    if (this._released) {
      return;
    }
    // Fire-and-forget: the load reports through statusChange /
    // sourceLoad (or status 'error'). A rejection here is the load
    // failing, which _load already reported as an error status.
    this._load(source).catch(() => undefined);
  }

  /**
   * Replaces the current source with a new one, while offloading loading of the asset to a different thread.
   *
   * Resolves when the new source is loaded (status `readyToPlay`) and
   * rejects with a VideoError when it cannot be opened.
   */
  replaceAsync(source: VideoSource): Promise<void> {
    if (this._released) {
      return Promise.reject(
        new VideoError("video-unavailable", "Video player is released."),
      );
    }
    return this._load(source);
  }

  /**
   * Seeks the playback by the given number of seconds. The time to which the player seeks may differ from the specified requested time for efficiency,
   * depending on the encoding and what is currently buffered by the player. Use this function to implement playback controls that seek by specific amount of time,
   * in which case, the actual time usually does not have to be precise. For frame accurate seeking, use the [`currentTime`](#currenttime) property.
   */
  seekBy(seconds: number): void {
    if (typeof seconds !== "number" || !Number.isFinite(seconds)) {
      return;
    }
    this._seekTo(this._currentTime + seconds);
  }

  /**
   * Seeks the playback to the beginning.
   */
  replay(): void {
    this._seekTo(0);
    this.play();
  }

  /**
   * Frees the player: stops the daemon video, stops status polling and
   * drops all listeners. Called automatically by `useVideoPlayer` on
   * unmount. A released player ignores further calls.
   *
   * (expo-video's SharedObject lifecycle; there is no native
   * SharedObject here yet, so release is explicit on this class.)
   */
  release(): void {
    if (this._released) {
      return;
    }
    this._released = true;
    this._loadToken += 1;
    this._stopPolling();
    const id = this.sevynVideoId;
    this.sevynVideoId = null;
    this._playing = false;
    this._status = "idle";
    this._firstFrameListeners.clear();
    this._listeners.clear();
    if (id !== null) {
      // Fire-and-forget: the daemon owns the segment lifetime, and a
      // failing stop here must not throw out of release().
      void callHostSafe("videoStop", id);
    }
  }

  // -- listeners (expo-modules-core SharedObject contract) ------------------

  /**
   * Subscribes to a player event. Returns a subscription; call
   * `remove()` to unsubscribe.
   */
  addListener<EventName extends keyof VideoPlayerEvents>(
    eventName: EventName,
    listener: VideoPlayerEvents[EventName],
  ): VideoPlayerSubscription {
    let set = this._listeners.get(eventName);
    if (set === undefined) {
      set = new Set();
      this._listeners.set(eventName, set);
    }
    const fn = listener as (payload: never) => void;
    set.add(fn);
    return {
      remove: (): void => {
        const live = this._listeners.get(eventName);
        if (live !== undefined) {
          live.delete(fn);
        }
      },
    };
  }

  /**
   * SevynOS-internal plumbing for VideoView: calls `listener` when the
   * first frame of the current source is decoded, or immediately when
   * the first frame was already seen. Not part of expo-video — the
   * view's `onFirstFrameRender` is wired through here because the
   * player, not the view, watches the daemon's frame counter.
   * Returns an unsubscribe function.
   */
  onFirstFrame(listener: () => void): () => void {
    if (this._firstFrameSeen) {
      listener();
      return (): void => undefined;
    }
    this._firstFrameListeners.add(listener);
    return (): void => {
      this._firstFrameListeners.delete(listener);
    };
  }

  // -- internals ------------------------------------------------------------

  private _enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this._chain.then(fn, fn);
    this._chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private _emit<EventName extends keyof VideoPlayerEvents>(
    eventName: EventName,
    ...args: Parameters<VideoPlayerEvents[EventName]>
  ): void {
    const set = this._listeners.get(eventName);
    if (set === undefined) {
      return;
    }
    // Copy: a listener may unsubscribe (or subscribe) mid-emit.
    for (const listener of Array.from(set)) {
      try {
        (listener as (...a: unknown[]) => void)(...args);
      } catch {
        // One bad listener must not break the rest or the player.
      }
    }
  }

  private _setStatus(status: VideoPlayerStatus, error?: PlayerError): void {
    if (this._status === status && error === undefined) {
      return;
    }
    const oldStatus = this._status;
    this._status = status;
    this._emit("statusChange", { status, oldStatus, error });
  }

  private _setPlaying(playing: boolean): void {
    if (this._playing === playing) {
      return;
    }
    const oldIsPlaying = this._playing;
    this._playing = playing;
    this._emit("playingChange", { isPlaying: playing, oldIsPlaying });
  }

  // A control verb (play / pause / seek) failed. The id is gone when
  // the daemon says no-such-video — that is a player error. Anything
  // else is transient: warn and let the status poll resync, so a
  // single failed pause cannot flip a playing video to 'error'.
  private _controlFailed(reply: Record<string, unknown>): void {
    if (reply.code === "no-such-video") {
      this._fail(errorFromReply(reply));
      return;
    }
    if (typeof console !== "undefined") {
      console.warn("Video control failed: " + errorFromReply(reply).message);
    }
  }

  private _fail(error: VideoError): void {
    this._stopPolling();
    this.sevynVideoId = null;
    this._playing = false;
    // A play() issued while loading must not leak into the next,
    // unrelated load: the load it was waiting for is the one that
    // just failed.
    this._playOnReady = false;
    this._setStatus("error", { message: error.message });
  }

  private _seekTo(seconds: number): void {
    if (this._released) {
      return;
    }
    if (typeof seconds !== "number" || !Number.isFinite(seconds)) {
      return;
    }
    if (this._status !== "readyToPlay" || this.sevynVideoId === null) {
      return;
    }
    const target =
      this._duration > 0
        ? Math.min(this._duration, Math.max(0, seconds))
        : Math.max(0, seconds);
    const id = this.sevynVideoId;
    void this._enqueue(async () => {
      if (this._released || this.sevynVideoId !== id) {
        return;
      }
      const reply = await callHostSafe("videoSeek", id, target);
      if (reply.ok !== true) {
        this._controlFailed(reply);
        return;
      }
      // A seek while paused decodes + publishes the target frame, so
      // refresh status at once instead of waiting for the next tick:
      // the view (and currentTime) update without a visible lag.
      await this._refreshStatus();
    });
  }

  // Opens `source`, replacing whatever is loaded. Resolves on
  // readyToPlay, rejects with a VideoError on failure. Fire-and-forget
  // callers (the constructor, replace) swallow the rejection — the
  // failure is already reported as status 'error' via _fail.
  private async _load(source: VideoSource): Promise<void> {
    const token = ++this._loadToken;
    const oldSource = this._source;
    const oldId = this.sevynVideoId;

    // Stop the old video first: at most 4 concurrent videos exist and
    // the old id belongs to this player. A failing stop is ignored —
    // the new load is what matters.
    this._stopPolling();
    this.sevynVideoId = null;
    this._playing = false;
    this._currentTime = 0;
    this._duration = 0;
    this._videoTrack = null;
    this._firstFrameSeen = false;
    this._source = source;
    if (oldId !== null) {
      void callHostSafe("videoStop", oldId);
    }
    this._setStatus("loading");
    this._emit("sourceChange", { source, oldSource });

    if (source === null || source === undefined) {
      // Unload: back to idle, no daemon call.
      this._setStatus("idle");
      return;
    }

    let uri: string;
    try {
      uri = resolveVideoUri(source);
    } catch (err) {
      if (this._loadToken !== token || this._released) {
        return;
      }
      this._fail(
        err instanceof VideoError
          ? err
          : new VideoError("bad-argument", "Invalid video source."),
      );
      throw err;
    }

    let reply: VideoOpenReply;
    reply = (await callHostSafe("videoOpen", uri)) as VideoOpenReply;
    if (this._loadToken !== token || this._released) {
      // A newer load superseded this one (or the player was released):
      // stop the video we just opened so it does not leak an id.
      if (reply.ok === true && typeof reply.id === "number") {
        void callHostSafe("videoStop", reply.id);
      }
      return;
    }
    if (reply.ok !== true) {
      const error = errorFromReply(reply);
      this._fail(error);
      throw error;
    }
    const id = reply.id;
    if (typeof id !== "number") {
      const error = new VideoError(
        "video-unavailable",
        "Video service opened a video without an id.",
      );
      this._fail(error);
      throw error;
    }
    const width = typeof reply.width === "number" ? reply.width : 0;
    const height = typeof reply.height === "number" ? reply.height : 0;
    const duration =
      typeof reply.duration === "number" && Number.isFinite(reply.duration)
        ? reply.duration
        : 0;
    this.sevynVideoId = id;
    this._duration = duration;
    const oldVideoTrack = this._videoTrack;
    this._videoTrack = {
      id: "0",
      url: null,
      size: { width, height },
      mimeType: null,
      isSupported: true,
      bitrate: null,
      averageBitrate: null,
      peakBitrate: null,
      frameRate: null,
      videoRange: "sdr",
    };
    this._setStatus("readyToPlay");
    this._emit("sourceLoad", {
      videoSource: source,
      duration,
      availableVideoTracks: [this._videoTrack],
      availableSubtitleTracks: [],
      availableAudioTracks: [],
    });
    this._emit("videoTrackChange", {
      videoTrack: this._videoTrack,
      oldVideoTrack: oldVideoTrack ?? undefined,
    });
    this._startPolling();
    if (this._playOnReady) {
      this._playOnReady = false;
      this.play();
    }
  }

  private _startPolling(): void {
    if (this._pollTimer !== null || this._released) {
      return;
    }
    this._pollTimer = setInterval(() => {
      void this._refreshStatus();
    }, STATUS_POLL_MS);
  }

  private _stopPolling(): void {
    if (this._pollTimer !== null) {
      clearInterval(this._pollTimer);
      this._pollTimer = null;
    }
  }

  // One status roundtrip: syncs currentTime / playing from the daemon,
  // fires playToEnd (and loops), and reports the first decoded frame.
  private async _refreshStatus(): Promise<void> {
    const id = this.sevynVideoId;
    if (id === null || this._released || this._status !== "readyToPlay") {
      return;
    }
    const reply = (await callHostSafe("videoStatus", id)) as VideoStatusReply;
    if (this._released || this.sevynVideoId !== id) {
      return;
    }
    if (reply.ok !== true) {
      // A failed tick is transient — except no-such-video, which means
      // the daemon dropped the id (a dead daemon shows up this way).
      if (reply.code === "no-such-video") {
        this._fail(errorFromReply(reply));
      }
      return;
    }
    const state = reply.state as DaemonState | undefined;
    if (typeof reply.currentTime === "number" && Number.isFinite(reply.currentTime)) {
      this._currentTime = reply.currentTime;
    }
    if (typeof reply.duration === "number" && Number.isFinite(reply.duration)) {
      this._duration = reply.duration;
    }
    const track = this._videoTrack;
    if (
      typeof reply.fps === "number" &&
      Number.isFinite(reply.fps) &&
      track !== null &&
      track.frameRate === null
    ) {
      this._videoTrack = { ...track, frameRate: reply.fps };
    }
    if (typeof reply.frames === "number" && reply.frames > 0) {
      this._noteFirstFrame();
    }
    // The daemon is authoritative for playing: sync, so a state the
    // JS side missed (ended, buffering, an external pause) still
    // reports correctly. Buffering leaves _playing alone — playback
    // resumes on its own.
    if (state === "playing") {
      this._setPlaying(true);
    } else if (state === "ended") {
      // Fire playToEnd once, on the transition into ended — not on
      // every poll tick while the video sits at the end.
      const wasPlaying = this._playing;
      this._setPlaying(false);
      if (wasPlaying) {
        this._emit("playToEnd");
        if (this.loop) {
          this.replay();
          return;
        }
      }
    } else if (state === "paused" || state === "opened") {
      this._setPlaying(false);
    }
    if (this.timeUpdateEventInterval > 0) {
      const now = Date.now();
      if (now - this._lastTimeUpdateAt >= this.timeUpdateEventInterval * 1000) {
        this._lastTimeUpdateAt = now;
        this._emit("timeUpdate", {
          currentTime: this._currentTime,
          currentLiveTimestamp: null,
          currentOffsetFromLive: null,
          bufferedPosition: -1,
        });
      }
    }
  }

  private _noteFirstFrame(): void {
    if (this._firstFrameSeen) {
      return;
    }
    this._firstFrameSeen = true;
    for (const listener of Array.from(this._firstFrameListeners)) {
      try {
        listener();
      } catch {
        // A bad first-frame listener must not break the player.
      }
    }
  }
}

// Call one Sevyn.video* host function, never rejecting: a transport
// failure (host missing, bad reply line) comes back as a synthesized
// {ok:false} reply, so control paths only ever branch on `reply.ok`.
// The load path still throws a VideoError for replaceAsync callers —
// it builds that error from this reply itself.
async function callHostSafe(
  fnName: keyof SevynVideoHost,
  ...args: Array<string | number>
): Promise<Record<string, unknown>> {
  try {
    return await callHost(fnName, ...args);
  } catch (err) {
    const error =
      err instanceof VideoError
        ? err
        : new VideoError("video-unavailable", "Video service failed.");
    return { ok: false, code: error.code, message: error.message };
  }
}

// ---------------------------------------------------------------------------
// createVideoPlayer / useVideoPlayer
// ---------------------------------------------------------------------------

/**
 * Creates a direct instance of `VideoPlayer` that doesn't release automatically.
 *
 * > **info** For most use cases you should use the [`useVideoPlayer`](#usevideoplayer) hook instead. See the [Using the VideoPlayer Directly](#using-the-videoplayer-directly) section for more details.
 * @param source -  A video source that is used to initialize the player.
 */
export function createVideoPlayer(source: VideoSource): VideoPlayer {
  return new VideoPlayer(source);
}

/**
 * Creates a `VideoPlayer`, which will be automatically cleaned up when the component is unmounted.
 * @param source - A video source that is used to initialize the player.
 * @param setup - A function that allows setting up the player. It will run after the player is created.
 *
 * When `source` changes, the SAME player replaces its source (it is
 * not recreated, and listeners / volume / loop survive) — a deliberate
 * difference from expo-video, where the hook creates a new player per
 * source. Identity stability is what a VideoView holding the player
 * wants; replace() is the same call the player exposes directly.
 * `setup` runs once, at creation, not on every source change.
 */
export function useVideoPlayer(
  source: VideoSource,
  setup?: (player: VideoPlayer) => void,
): VideoPlayer {
  const [player] = React.useState(() => {
    const next = new VideoPlayer(source);
    setup?.(next);
    return next;
  });
  const sourceKey = videoSourceKey(source);
  const prevKeyRef = React.useRef(sourceKey);
  React.useEffect(() => {
    if (prevKeyRef.current !== sourceKey) {
      prevKeyRef.current = sourceKey;
      player.replace(source);
    }
  }, [sourceKey, source, player]);
  React.useEffect(() => () => player.release(), [player]);
  return player;
}

// ---------------------------------------------------------------------------
// VideoView
// ---------------------------------------------------------------------------

/**
 * Describes how a video should be scaled to fit in a container.
 * - `contain`: The video maintains its aspect ratio and fits inside the container, with possible letterboxing/pillarboxing.
 * - `cover`: The video maintains its aspect ratio and covers the entire container, potentially cropping some portions.
 * - `fill`: The video stretches/squeezes to completely fill the container, potentially causing distortion.
 */
export type VideoContentFit = "contain" | "cover" | "fill";

/**
 * Describes the orientation of the video in fullscreen mode. Available values are:
 * - `default`: The video is displayed in any of the available device rotations.
 * - `portrait`: The video is displayed in one of two available portrait orientations and rotates between them.
 * - `portraitUp`: The video is displayed in the portrait orientation - the notch of the phone points upwards.
 * - `portraitDown`: The video is displayed in the portrait orientation - the notch of the phone points downwards.
 * - `landscape`: The video is displayed in one of two available landscape orientations and rotates between them.
 * - `landscapeLeft`: The video is displayed in the left landscape orientation - the notch of the phone is in the left palm of the user.
 * - `landscapeRight`: The video is displayed in the right landscape orientation - the notch of the phone is in the right palm of the user.
 */
export type FullscreenOrientation =
  | "default"
  | "portrait"
  | "portraitUp"
  | "portraitDown"
  | "landscape"
  | "landscapeLeft"
  | "landscapeRight";

/**
 * Determines whether the player keeps fullscreen when Picture in Picture (PiP) stops.
 * Only has an effect if the player was in fullscreen when PiP started.
 * - `'always'`: Always re-enter fullscreen when PiP stops.
 * - `'autoEnter'`: Re-enter fullscreen only when PiP was started automatically by the app going to the background.
 * - `'never'`: Do not re-enter fullscreen when PiP stops.
 */
export type KeepFullscreenOnPiPStopBehavior = "always" | "autoEnter" | "never";

/**
 * Describes the options for fullscreen video mode.
 *
 * Accepted and ignored in v1: there is no fullscreen presentation —
 * fullscreen is the Genesis window-fullscreen path (see
 * Video/README.md). The options are typed so apps written against
 * expo-video compile; they take effect when the presentation lands.
 */
export type FullscreenOptions = {
  /**
   * Specifies whether the fullscreen mode should be available to the user. When `false`, the fullscreen button will be hidden in the player.
   * @default true
   */
  enable: boolean;
  /**
   * Specifies the orientation of the video in fullscreen mode.
   * @default 'default'
   */
  orientation?: FullscreenOrientation;
  /**
   * Specifies whether the app should exit fullscreen mode when the device is rotated to a different orientation than the one specified in the `orientation` prop.
   * For example, if the `orientation` prop is set to `landscape` and the device is rotated to `portrait`, the app will exit fullscreen mode.
   *
   * > This prop will have no effect if the `orientation` prop is set to `default`.
   * > The `VideoView` will never auto-exit fullscreen when the device auto-rotate feature has been disabled in settings.
   *
   * @default false
   */
  autoExitOnRotate?: boolean;

  /**
   * Determines whether the player keeps fullscreen when Picture in Picture (PiP) stops.
   * Only has an effect if the player was in fullscreen when PiP started.
   *
   * @default 'autoEnter'
   */
  keepFullscreenOnPiPStop?: KeepFullscreenOnPiPStopBehavior;
};

export interface VideoViewProps extends ViewProps {
  /**
   * A video player instance. Use [`useVideoPlayer()`](#usevideoplayersource-setup) hook to create one.
   */
  player?: VideoPlayer | null;

  /**
   * Determines whether native controls should be displayed or not.
   *
   * > **Note**: Due to platform limitations, the native controls are always enabled in fullscreen mode.
   * @default true
   *
   * Accepted and ignored in v1: there are no built-in controls at
   * all (apps build their own, per the scope). Pass it or omit it —
   * the view renders the same either way.
   */
  nativeControls?: boolean;

  /**
   * Describes how the video should be scaled to fit in the container.
   * Options are `'contain'`, `'cover'`, and `'fill'`.
   * @default 'contain'
   */
  contentFit?: VideoContentFit;

  /**
   * Determines the fullscreen mode options.
   *
   * Accepted and ignored in v1 (no fullscreen presentation — see
   * FullscreenOptions). The view never enters fullscreen on its own.
   */
  fullscreenOptions?: FullscreenOptions;

  /**
   * A callback to call after the video player enters fullscreen mode.
   *
   * Never fires in v1: there is no fullscreen presentation to enter.
   * Fullscreen is the Genesis window-fullscreen path (see
   * Video/README.md).
   */
  onFullscreenEnter?: () => void;

  /**
   * A callback to call after the video player exits fullscreen mode.
   *
   * Never fires in v1 (see onFullscreenEnter).
   */
  onFullscreenExit?: () => void;

  /**
   * A callback to call after the mounted `VideoPlayer` has rendered the first frame into the `VideoView`.
   * This event can be used to hide any cover images that conceal the initial loading of the player.
   * > **Note:** This event may also be called during playback when the current video track changes (for example when the player switches video quality).
   *
   * In v1 this fires when videod reports its first decoded frame for
   * the current source (the player's status poll watches the daemon's
   * frame counter). A view mounted after the first frame fires it
   * once, immediately, on mount.
   */
  onFirstFrameRender?: () => void;
}

// expo-video contentFit -> RN Image resizeMode. 'fill' is the stretch
// the Camera path documents as the legacy default: the host stretches
// the full source onto the target rect unless resizeMode is 'cover'
// (v2/rn/renderer/sevyn-renderer.js).
const CONTENT_FIT_TO_RESIZE_MODE: Record<
  VideoContentFit,
  "contain" | "cover" | "stretch"
> = {
  contain: "contain",
  cover: "cover",
  fill: "stretch",
};

/**
 * Renders a VideoPlayer's video.
 *
 * The view is a plain View holding an Image whose source is the
 * player's live SHM surface (`video:live:<id>` — the renderer turns
 * that into the painter's liveVideoImage op on /sevyn-video-<id>, the
 * same cover-fit discipline as the Camera's `camera:live`). Before the
 * player has loaded (or when there is no player) the view is black.
 *
 * Sizing: the Image fills the view with width/height 100% — the
 * legacy renderer measures an Image as 0x0 unless it carries a size
 * in style (v2/rn/renderer/sevyn-renderer.js, installImageMeasure),
 * and `width: "100%"` is the in-tree pattern for filling a parent
 * (Browser.tsx). Give the VideoView itself a definite size (explicit
 * width/height, or flex inside a sized parent) the way any RN View
 * needs one.
 *
 * No built-in controls in v1: overlay your own play / pause / seek UI
 * on this view (see Video/DEMO.md). `nativeControls` is accepted and
 * ignored.
 */
export function VideoView(props: VideoViewProps): ReactNode {
  const {
    player,
    contentFit = "contain",
    nativeControls: _nativeControls,
    fullscreenOptions: _fullscreenOptions,
    onFullscreenEnter: _onFullscreenEnter,
    onFullscreenExit: _onFullscreenExit,
    onFirstFrameRender,
    style,
    children,
    ...rest
  } = props;

  // The daemon id behind the player. Re-read on status/source changes
  // (load, replace, error, release) so the image source follows the
  // player without the parent re-rendering.
  const [videoId, setVideoId] = React.useState<number | null>(() =>
    player !== null && player !== undefined ? player.sevynVideoId : null,
  );

  React.useEffect(() => {
    if (player === null || player === undefined) {
      setVideoId(null);
      return undefined;
    }
    const sync = (): void => setVideoId(player.sevynVideoId);
    sync();
    const statusSub = player.addListener("statusChange", sync);
    const sourceSub = player.addListener("sourceChange", sync);
    const offFirstFrame =
      onFirstFrameRender !== undefined
        ? player.onFirstFrame(onFirstFrameRender)
        : (): void => undefined;
    return (): void => {
      statusSub.remove();
      sourceSub.remove();
      offFirstFrame();
    };
  }, [player, onFirstFrameRender]);

  const resizeMode = CONTENT_FIT_TO_RESIZE_MODE[contentFit];

  return (
    <View style={[{ backgroundColor: "#000000" }, style]} {...rest}>
      {videoId !== null ? (
        <Image
          source={`video:live:${videoId}`}
          resizeMode={resizeMode}
          style={{ width: "100%", height: "100%" }}
        />
      ) : null}
      {children}
    </View>
  );
}
