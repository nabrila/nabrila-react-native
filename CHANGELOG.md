## 0.5.5

- The link can be copied and shared while the report is still being sent, instead of only
  at the end. It shows once the report is saved in the phone and its upload has been
  moving for a second. With no internet, with the month used up or when the phone could
  not save the report, nothing changes. If the link ends up being another one, or will
  open later, the screen says so.
- `Nabrila.open()` still answers when the upload ends, also if the person closes the screen
  before. It needs a new native build; an older one keeps the flow of 0.5.4.
- **Lighter reports from screens with photos.** The screenshot of a screen with photos now
  travels as a JPEG when that is clearly lighter, so those reports weigh about half or less.
  Screens of text or flat colors are the same PNG as before. The JPEG carries no metadata,
  and masks and drawings are in it as always. The Nabrila MCP server shows it from version
  0.3.3 on.

## 0.5.4

- **Privacy fix.** Three things that could reach a report are now hidden:
  - the file of a `data:` URL right after a sensitive name in a log line, as in
    `signature: data:image/png;base64,…`;
  - the cookies after one with its value in quotes, as in `Cookie: a="x"; sid=…`, or with a
    space before the `;`;
  - in a body of more than 200,000 characters, the value in quotes or the list that comes
    on the line after a sensitive name, as in `token:`.

## 0.5.3

- Someone who sends a new report is no longer refused because the saved reports of the
  team are going out at the same time. The SDK marks an upload that waited in the phone,
  and the server counts those apart.

## 0.5.2

- **Privacy fix.** On iOS, a picture taken while the phone was being turned could show, at
  the edge of a list that was still growing, part of something marked as hidden. The
  replay and the screenshot of a report now wait until the turn is over, a third of a
  second.
- **Privacy fix.** On Android, the replay of a second report no longer shows the report
  that was closed just before it. The first picture taken after the close could still
  show its screen, with the screenshot and the drawings. Now recording goes on only once
  that screen is gone, on iOS too.
- The screenshot and the replay of a report are let go of also when the SDK stops before
  its screen is there and, on iOS, when the JavaScript reloads with a report open.
- **Privacy fix.** A `data:` URL inside a log line, a body, a path, a query value or a
  `Location` or `Referer` header no longer shows the file it holds, also when its
  base64 is split over lines.
- **Privacy fix.** When a sensitive name has no value, as in `X-CSRF-Token:` right before
  `Authorization: Token …`, the value of the next one is hidden too.
- **Privacy fix.** An email or a token used as a key in a JSON body is hidden.
- **Privacy fix.** `Authorization: [a] b` hides the whole line, as in Flutter.
- **Privacy fix.** A JWT right after a line break is hidden in a body of over 200,000
  characters.
- Saved reports no longer use up data while there is no usable network. Before one is
  tried ahead of its time, the SDK asks with a request of one byte whether the server
  takes it now, and sends the report only then.
- When a team shares a key and comes back online together, a saved report that finds the
  key over its limit is tried again within about 18 minutes, instead of up to an hour
  later, and asks first.
- With ten reports saved, the tenth goes about a minute after the others.
- On Android, a replay video whose colors came out clearly wrong, as in a green one, is no
  longer sent. The report goes out with the single pictures.
- On iOS, the replay gets in the way of the app less while a list scrolls. The colors of
  each picture are now converted off the main thread, where that gives the same picture and
  costs less: the first pictures of each session find out. What is hidden is still measured
  and covered as before.

## 0.5.1

- Drawing on the screenshot keeps up with the finger, however much is already drawn.
  Each move, each zoom and each key typed in the note drew every stroke again; now only
  the end of the stroke that is growing is drawn.
- The report screen opens as soon as the screenshot is taken. Before, tapping the
  button showed nothing until the video of the replay was made, up to 8 seconds.
  The last moments are frozen before the screen opens, so nothing of the report
  gets into the video, and only Send waits for it, if it is not ready yet.
- Saved reports go out sooner once the network is back. Opening the app, or returning
  to it, tries the ones that only the network delayed, and the first report that gets
  through takes the rest with it. Before, each one waited for its own next try, up to
  an hour and a bit later. Without a network, opening the app tries at most once every
  few minutes, and a wait the server asked for is never cut short.
- **Privacy fix.** A request to a `data:` URL, which holds the file itself, is recorded as
  `data:image/jpeg;base64,[REDACTED]`. Before, the report carried the first 2,000 characters
  of the file, which in a photo can say where it was taken.
- Fixed: a long text of repeated `eyJ-` could block the app while it was redacted.
- On Android, the replay video is ready sooner when a report is sent: its pictures are
  handed to the encoder a row at a time. The video is the same.

## 0.5.0

- **Privacy fix.** A log with an `Authorization` header hides the credentials of any
  scheme. Before, `Authorization: Token …` or `ApiKey …` left the token in sight.
- **Privacy fix.** On Android, a dialog covers the whole reach of a masked control in
  it, also a ripple without edges (`borderless`), and a dialog that cannot be drawn is
  covered whole. On iOS, translucent bars and blur effects near a mask are covered
  too, so they do not take the color of what is hidden under them.
- **Privacy fix.** The replay stays stopped while the report form is open, also when
  there was nothing recorded yet, and a body preview leaves out a credential that is
  cut in half where the preview ends.
- Every report now says how the app ran on the tester's phone: when it froze and
  for how long, how long it took to answer a tap, to open each screen and to have it
  complete, how smoothly lists moved, and the CPU and memory it used. Times and
  amounts, never content. Turn it off with `performance: false`.
- **My reports**, in the report screen, lists what this phone sent in the last 31
  days, each with Copy and Share. Closing the last screen without having copied or
  shared the link now asks first.
- A report says when a screen was closed with the phone's own back button or
  gesture. It leaves no touch behind, so before it looked as if the app had
  gone back by itself.
- With `captureBodies: true`, the answers of `fetch` keep a preview of their body.
  Until now only the body that was sent was kept, because React Native gives
  `fetch` its answer as a blob. It is redacted like the rest.
- Android 10 and later include the activity's Modal and Alert dialogs in
  screenshots and replay, with the same text, image and custom masks.
- A report that Nabrila holds, because many arrived at once, now says so and that its
  link opens when your team releases it.
- iOS replay checks the layer tree before copying a still screen and uses
  up to three rows to distinguish scrolling from content inserted above a list.
  The time that check takes counts towards the pace of the replay, so an app
  with a very large screen is looked at less often.
- Android replay tries once more when a copy of the screen fails, also after a tap,
  and goes on at its normal pace if it cannot follow the motion.
- Fixed: a replay that made the report too large stopped the whole report. It goes
  out without the replay now, with its screenshot.
- Fixed: closing the form in the middle of a send could lose the report or hold it
  until the app opened again.
- Fixed: a link counted as copied or shared when the copy failed or, on Android, when
  the person closed the share sheet.
- Fixed: the banner of a report sent later showed in the screenshot of the next one.
- Fixed: after zooming a screenshot, a tap to point at something moved it instead.
- Fixed: the last screen of the report failed to animate on React Native 0.82 to 0.86.

## 0.4.0

- **Privacy fix.** What `NabrilaMask` or a text field hides could be seen in a
  replay picture, or in the screenshot of the report, taken while a screen was
  animating (a push, a pop, a modal, a fade). No picture is taken now while a
  screen moves, the first one waits until it stops, and what was masked a moment
  before is covered too. These also showed, with the app still, and are covered
  now:
  - what a masked view paints out of its box, such as a badge on a corner;
  - what is in a masked view that has no size of its own;
  - on Android, a mask or a text field on a screen that the keyboard pushed up;
  - on Android, which key of a masked pad was pressed: its ripple when it has no
    edges of its own (`android_ripple` with `borderless`), or how far the cover
    reached and how dark it was. A PIN could be read that way. No picture is taken
    now until the key has gone out, and a report opened at that moment covers the
    whole mask;
  - on Android 12 and later, what is in a list that is pulled past its end, which
    the phone stretches, also one drawn upside down, as a chat. No picture is taken
    until it is back in its shape;
  - on Android, a view that the app had just moved, and one that an old animation
    left away from its place (`fillAfter`). Nothing private there is photographed:
    when it cannot be covered, the report goes without a screenshot;
  - on iOS, the top and the bottom of what is written in a `TextInput` whose
    letters are taller than the field;
  - on iOS, something hidden that opened a menu with a long press, and the calendar
    of a hidden date picker. No picture is taken while they are open, and a report
    made then goes without a screenshot;
  - on iOS, something hidden while it faded out, while the app moved or shook it,
    and while a sheet with it bounced. The replay waits until it stops;
  - on iOS, a hidden view drawn in perspective out of its mask.

  Still in sight on iOS: a bar that blurs what is behind it can take a pale tint
  from the color of something hidden that passes under it.

  Reports sent by earlier versions keep what they hold: review them if your app
  masks something private.

- **Privacy fix.** A password or a token could be read in a line of the console,
  in an error and in a body. `[REDACTED]` now covers them also in the address that
  a line prints (`?token=…`), in a list or an object under a name that sounds like
  a secret, in JSON written inside JSON and in every cookie of a header, not only
  the first. Up to now, 14 of 15 common ways to print one left it in sight.
- Fixed: on iOS, an alert of the app was pictured over a black screen. Every window
  of the app is in the picture now, with the masks of all of them.
- Fixed: a mask that scrolled under a bar was painted over the bar. It is now cut
  where the list cuts it.
- Fixed: on Android, after the phone had been asleep, the report told taps and
  requests as if they had come before they did.
- The replay now plays like a video in the viewer. Next to the pictures, the
  phone measures how the app moves (the finger, the lists, also one inside
  another, and the screens, sheets and dialogs that come and go), and the viewer
  moves the real pictures along those measures. The measures add about 2 KB to a
  report. In use it takes more pictures than before (31 instead of 19 in the same
  25 seconds on an Android emulator), and while the app is still it measures
  nothing. No movement is kept of a finger that touches a `NabrilaMask` or a text
  field, even one that comes in from outside, presses a key in it from around it
  (`hitSlop`) or finds the mask below it, nor of a list inside one.
- Pictures are taken where they are worth it: none while a screen slides in or
  out, one as soon as it stops, one 80 ms after the network answered if the app
  drew something, and a list on the move by the distance it covers. Each one says
  when what it shows appeared.
- Sharper replays: pictures are kept at up to 1.5x density (it was 1x), so small
  text reads better. They weigh more too: in those 25 seconds the video went from
  249 KB to 435 KB. `maxMemoryBytes` is now 6 MB and `maxSide` 1440 by default; if
  you set them, yours still count.
- The replay adapts to each phone better. It starts from what the phone is (its
  memory, and the performance class Android declares), remembers in the app's
  private storage what worked last time, and tries more less often when the last
  try was too much. When something holds it back, the report says when and why: how
  long each picture took, battery saver, heat or little memory.
- A slow phone keeps a replay you can read. On Android it used to shrink its
  pictures to half; now it takes them at 1x or more, and then less often. On iOS a
  smaller picture takes about as long, so there it only takes them less often. Both
  go down to one every 4 seconds, plus one at each touch and the ones that nobody
  could guess from the pictures around them: a screen that settled, what the
  network answered and a list that goes by. Of those it takes up to three in a row,
  300 ms apart (more on iOS where copying the screen is slow), and then one a
  second.
- Fixed: on iOS, text in a list on the move could not be read in the replay
  video. Its encoder gave those pictures the fewest bits. Now each picture gets
  what it needs for what changed in it. In a test shop of plain lists, 27 pictures
  went from 185 KB to 463 KB (iOS simulator).
- Fixed: the replay video of an Android phone lost up to 15 pixels on its right
  and bottom edges, and iOS shrank each picture to fit. Both keep the whole
  picture at its own size now, and the video says which colors it uses (BT.709),
  so browsers show the ones of the app.
- A request that has no answer yet when the report is opened is in it, as
  pending, with how long it has been waiting: often that is the bug, and it was
  nowhere. With `expo/fetch` its time still runs until the headers.
- iOS copies the screen in one of two ways, the one that holds the main thread
  less on each phone: the first pictures try both.
- Fixed: a replay that began before the first event of the report showed those
  moments as one still picture. Events, pictures and movement now count from the
  same instant, the oldest of them.
- A finger that drags is now told as a swipe, with the way it went, and not as a
  tap on whatever was under it: going down a list used to read as pressing its
  rows. Inside `NabrilaMask` neither the place nor the way is kept.
- One slow picture no longer passes for a slow phone. The first one after the app
  opens costs more than the rest, and it alone used to slow the replay down, and
  on Android to halve its size, for several seconds.
- Less work on Android while nothing happens: the accelerometer that notices a
  shake is read 10 times a second instead of 50 until the phone moves. A shake is
  found as fast as before.
- Very long log lines and bodies no longer hold the JavaScript thread: a 1 MB
  `console.log` went from 5.1 ms to under 0.1 ms and a 2 MB JSON body from
  2.3 ms to 0.1 ms (measured on a computer; a small object costs 1 µs more).
  Two things change in what a report keeps: a line of more than 8,096 characters
  without a single space is written as `[REDACTED]`, and in a body of more than
  200,000 characters a sensitive value whose quotes never close is hidden to the
  end.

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
