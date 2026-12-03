# Nabrila example (React Native)

A small app to try `@nabrila/react-native` on a phone or an emulator.

1. Create a free account at <https://nabrila.com/en/login> (about a minute, no card).
2. Register an app in the dashboard and copy its `appKey` (`nbr_...`), shown once.
3. Paste it in `src/config.ts` (`APP_KEY`). Without it the SDK stays off.
4. Install and start: `yarn install`, then `yarn start` in one terminal.
5. In another one, run `yarn android`, or `yarn ios` (after `cd ios && pod install`).
6. Tap the floating button (or shake the phone), draw, write a note and send:
   you get an encrypted link to the report.

The example needs a development build: it does not run in Expo Go.
Requirements and what the SDK sends: <https://nabrila.com/en/docs/react-native-sdk>.
