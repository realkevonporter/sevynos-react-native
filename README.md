# SevynOS React Native

React Native for SevynOS — the runtime and modules that let React Native
developers run their apps on SevynOS with little to no effort.

## Strategy

- **Extend existing modules.** Open-source modules are extended to support
  SevynOS (new platform target + SevynOS-native implementation).
- **Drop-in replacements.** If a module isn't open source, we build our own
  to the same interface, so it drops in as a replacement.

## What's here

- The SevynOS React Native runtime (the Meta runtime, vendored and adapted).
- Module adapters: SevynOS implementations of the modules developers use.
- First-party components built for SevynOS (e.g. `Video`).

## Related repos

- `sevynos` — the OS itself (the RN host lives there today; the runtime
  moves here as the platform matures).
- `genesis` — the Wayland compositor the host renders through.
- `sevyn-id` — identity (Sevyn ID) for the platform.

## Status

Early. The first component being scoped is `Video` (see `Video/SCOPE.md`):
a first-party video component so developers can handle all kinds of video
in React Native on SevynOS.
