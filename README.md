# Nabrila for React Native

Bug reports from a tester's phone: annotated screenshot, taps, route, console
and network calls in one encrypted link. Copy it to Claude Code or Cursor.

**[See an example report](https://nabrila.com/en/r/example)** ·
[Create your workspace](https://nabrila.com/en/login)

Whoever tests your app taps a floating button (or shakes the phone), draws on
the screenshot, hides what is private and writes what happened. Your team gets
a link with the screenshot, a short replay of the moments before it, the taps,
the screen they were on, the console and the network calls.

Nabrila has SDKs for React Native and Flutter, and nothing for web or native
apps. For Flutter, see
[nabrila_flutter](https://github.com/nabrila/nabrila_flutter).

## Requirements

- React Native 0.82 or newer with the New Architecture (the module is a Turbo
  Module), and React 19 or newer.
- Android 7.0 (API 24) or newer, and the iOS version your React Native release
  supports.
- It does not run in Expo Go: it has native code, so Expo apps need a
  [development build](https://docs.expo.dev/develop/development-builds/introduction/).

## Quick start

**1. Get your `appKey`.** Sign in at [nabrila.com](https://nabrila.com/en/login),
create your workspace and register your app. It takes about a minute and asks for
no card. The `appKey` (`nbr_...`) is shown once.

**2. Add the package.**

```sh
npm install @nabrila/react-native
cd ios && pod install
```

**3. Start it and wrap your app.**

```tsx
import { Nabrila, NabrilaScope } from '@nabrila/react-native';

Nabrila.start({
  appKey: 'nbr_...',
  enabled: process.env.EXPO_PUBLIC_NABRILA_ENABLED === 'true', // see "Turn it on in test builds only"
  commit: process.env.EXPO_PUBLIC_GIT_COMMIT, // optional: the commit of this build
});

export default function App() {
  return (
    <NabrilaScope>
      <Root />
    </NabrilaScope>
  );
}
```

With `enabled: false` (the build you ship to the stores) nothing is created: no
button, no recording, no uploads.

### Turn it on in test builds only

- **Expo:** set `EXPO_PUBLIC_NABRILA_ENABLED=true` in the `env` of the profile in
  `eas.json` that builds for your testers, and leave it out of the production one.
- **React Native without Expo:** read a flag from your build config, for example
  with `react-native-config`: `enabled: Config.NABRILA_ENABLED === 'true'`.
- **On your machine while developing:** `enabled: __DEV__`.

In development, a build with the SDK off writes one line in the console saying so.

## Record more

Screen names need no code: inside `NabrilaScope` the SDK finds React Navigation's
container (Expo Router's too) and records every screen, the first one included. Your
own ref to the container stays as it is. Only a container outside `NabrilaScope`
needs the ref you already have:

```ts
Nabrila.trackNavigation(navigationRef);
```

With your own navigation (no React Navigation, no Expo Router), name the screen
yourself. `null` clears it, so a report from a screen outside any router carries no
route instead of the last one:

```ts
Nabrila.setRoute('Checkout');
Nabrila.setRoute(null);
```

Network calls are recorded with no setup (method, URL, status, duration and
size): `fetch`, axios and anything on `XMLHttpRequest`, and Expo's native `fetch`
(`expo/fetch`, the global `fetch` of recent Expo apps), even when the app kept its
own copy of `fetch` before the SDK started. Pass `network: { captureBodies: true }` to keep
redacted headers and a preview of text bodies, or `network: false` to turn it
off.

Your own data in every report, and forgetting what was recorded when the
signed-in person changes:

```ts
Nabrila.setContext('env', 'staging');
Nabrila.clearSession();
```

Hide private views from the screenshot and the replay:

```tsx
<NabrilaMask>
  <CardNumber />
</NabrilaMask>
```

Maps, web views and video players are native views the screenshot cannot copy
faithfully. The screenshot and the replay mark them with a light veil, a dashed
edge and the label "Native view", so whoever reads the report knows that part is
not what the tester saw. Wrap one in `NabrilaMask` to cover it entirely.

## How the app ran

Every report says how the app ran on the tester's phone: when it froze, how long it
took to answer a tap, to open each screen and to have it complete, how smoothly lists
moved, and the CPU and memory it used. Times and amounts, never content. Turn it off
with `performance: false`.

## Open a report from code

```ts
const result = await Nabrila.open(); // shows the report flow
if (result.kind === 'sent') console.log(result.result.link);
```

`Nabrila.open()` never rejects. It resolves with `sent`, `failed` (with
`saved: true` when the report waits on the phone), `cancelled` or
`unavailable`. `Nabrila.send({ note })` sends without the flow.

If the connection drops, the report waits on the phone and goes out later,
with no duplicates ([Report delivery](https://nabrila.com/en/docs/delivery)).

## Known issues

- React Native 0.82 apps on iOS 27 must adopt UIScene (a `SceneDelegate`, as the
  0.88 template does) or they crash at launch. This is an app requirement, not an SDK bug.
- React Native 0.82.1 pins the `fmt` 11.0.2 pod, which does not compile with Xcode 27.
  Upgrade React Native or patch `fmt`.
- With React Native 0.82 use `react-native-reanimated` 4.2.x.

## Privacy and encryption

The report is encrypted on the phone with AES-256-GCM before it is uploaded,
in the same format as the Flutter SDK. On the Free plan the key travels only in
the part of the link after `#`, which browsers never send to a server.

Text field values are masked in the screenshot and replay and never copied into
the report. They can still appear in URLs, logs or request bodies your app itself
sends. Before sending, the tester sees a summary of what the report carries. On
iOS, the package bundles Apple's `PrivacyInfo.xcprivacy` privacy manifest so
Xcode includes it automatically in your app's privacy report. Every field the
SDK sends is listed in
[What data it sends](https://nabrila.com/en/docs/data-collected).

## Learn more

- [React Native SDK docs](https://nabrila.com/en/docs/react-native-sdk)
- [What data it sends](https://nabrila.com/en/docs/data-collected)
- [All the docs](https://nabrila.com/en/docs)

## License

MIT. See [LICENSE](https://github.com/nabrila/nabrila-react-native/blob/main/LICENSE).
