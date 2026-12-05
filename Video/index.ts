// SevynOS first-party Video component — public surface.
//
// Mirrors expo-video 56.1.2's exports for the v1 subset implemented in
// Video.tsx (see Video/README.md for the DIFFERENCES list). The
// component is NOT expo-video: the native side is videod, reached
// through the Sevyn.video* host functions.

export { VideoPlayer, VideoView, useVideoPlayer, createVideoPlayer } from "./Video";
export { VideoError } from "./Video";

export type {
  VideoSource,
  VideoSourceObject,
  ContentType,
  DRMOptions,
  DRMType,
  VideoMetadata,
  PlayerError,
  VideoPlayerStatus,
  VideoPlayerEvents,
  StatusChangeEventPayload,
  PlayingChangeEventPayload,
  PlaybackRateChangeEventPayload,
  VolumeChangeEventPayload,
  MutedChangeEventPayload,
  SourceChangeEventPayload,
  TimeUpdateEventPayload,
  SubtitleTrackChangeEventPayload,
  VideoTrackChangeEventPayload,
  AvailableSubtitleTracksChangeEventPayload,
  SourceLoadEventPayload,
  AudioTrackChangeEventPayload,
  AvailableAudioTracksChangeEventPayload,
  IsExternalPlaybackActiveChangeEventPayload,
  VideoPlayerSubscription,
  VideoTrack,
  VideoSize,
  VideoRange,
  AudioTrack,
  SubtitleTrack,
  VideoContentFit,
  VideoViewProps,
  FullscreenOptions,
  FullscreenOrientation,
  KeepFullscreenOnPiPStopBehavior,
} from "./Video";
