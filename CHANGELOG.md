## 0.3.0

- Bundled Apple's iOS privacy manifest (`PrivacyInfo.xcprivacy`) via
  `Nabrila.podspec`, declaring `DiskSpace` (`E174.1`) and the report data
  categories collected when a tester taps Send.
- Android screen capture now runs `PixelCopy` callbacks on a background
  `HandlerThread` and reuses bitmaps through `ReusePool` (on Samsung Galaxy A51:
  median main-thread time per replay frame 46–56 ms to 19–26 ms, per report PNG
  90 ms to 28–44 ms, Java allocations 301.6 KB to 12.6 KB per capture, 0 GCs per
  150 frames, and native heap peak 30.8 MB to 2.4 MB).
- iOS screen capture performs a single `UIView` walk with static selectors and
  moves masking, luma comparison, and JPEG encoding off the main actor; when
  captures are slow, `ReplayGovernor` spaces frames (`1x` → `1.5x` → `2x`
  interval) instead of shrinking resolution.
- Hot-path redaction runs in linear time, `EventBuffer` uses an `O(1)` ring
  buffer, and console and XHR hooks do less work per call.
- Hardened SDK state machines, concurrency, visual masking, privacy redaction,
  and cross-SDK parity locked with shared conformance fixtures.

## 0.2.2

- The report screens no longer read or write refs while React renders: the
  latest handlers are kept after each commit, so a render React throws away
  (concurrent rendering, Strict Mode) never leaks into a gesture, the back
  button or closing the flow. The animated values are created once.
- No change to the API, to what a report holds or to the native side.
- Every release now passes the same checks as CI: format, lint with the rules
  of hooks, architecture, dead code, tests with a coverage floor, publint, and
  the Kotlin and Swift unit tests.

## 0.2.1

- In development (`__DEV__`), a build with `enabled` off writes one line in the
  console, once, saying the SDK is off and where to read how to turn it on.
- `NabrilaMask` no longer sets an `accessibilityLabel`, which a screen reader
  would have spoken: the native side finds it by its `nativeID`.
- The example app reads its `appKey` from `example/src/config.ts` and starts
  the SDK only with a real one.

## 0.2.0

- Screens are named with no code: inside `NabrilaScope` the SDK finds React
  Navigation's container (Expo Router's too) and follows it. The app's own ref
  stays untouched. `Nabrila.trackNavigation(ref)` covers a container outside
  `NabrilaScope`; `navigationRef`, `onNavigationChange` and
  `useNabrilaExpoRouter` still work and are no longer needed.
- Expo's native `fetch` (`expo/fetch`, the global `fetch` of recent Expo apps)
  is recorded, even when the app kept its own copy of `fetch` before the SDK
  started. Before, an Expo app showed almost no network calls.
- An uncaught error is one failure in the report, not two: the
  `console.error` with which React Native repeats it is no longer recorded
  again.
- A new screen after a report goes out: a check that draws itself with the
  light of the firefly beside it, the link copied on its own (marked as
  sensitive, as before) and one action, Share. The link is no longer shown,
  not even cut; when the clipboard refuses it, Copy link comes back. Still
  when the phone asks for less motion.

## 0.1.1

- The report video no longer loses the frames recorded before the replay
  went down or up in size on a phone that is working hard.
