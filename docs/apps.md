# Studenv apps

Every app opens the live site, https://studenv-online.vercel.app. All of them
need the internet and a Studenv account. Website updates reach the apps without
a new install.

| Platform | What it is | Where it is built |
|---|---|---|
| Mac | Electron app in `desktop/`, as a `.dmg` | `npm run package:mac` in `desktop/`, or the **Build apps** workflow |
| Windows | The same app, as a setup `.exe` | **Build apps** workflow |
| Android | `.apk` in `android/` that shows the website in its own window | **Build apps** workflow |
| iPhone, iPad | Installed from the browser; no app file | The website itself |

## Install guide (for users)

Testers download from `/beta` on the website. Nothing links to it and search
engines are asked to skip it, but anyone with the address can use it, and the
GitHub Release is public.

### Android
1. Download `Studenv-…-android-release.apk` on the phone and open it.
2. If asked, allow your browser or file app to install apps, then tap **Install**.
3. If Play Protect warns about an unknown developer, choose **More details → Install anyway**.

Sign in once; the app keeps its own sign-in, apart from Chrome's. Alternative with
no `.apk`: open the site in Chrome, then **⋮ → Add to Home screen → Install**.

### iPhone and iPad
1. Open https://studenv-online.vercel.app in **Safari**.
2. Tap the menu or **Share** button, then **Share → View More → Add to Home Screen**.
3. Keep **Open as Web App** on, then tap **Add**.
4. Open Studenv from the Home Screen and sign in.

Another browser works if its Share menu has **Add to Home Screen**.

### Mac
1. Download the `.dmg`: **arm64** for Apple chips (M1 and later), **x64** for Intel.
2. Open it and drag **Studenv** onto **Applications**.
3. Open Studenv. macOS says it can't check the app. Close that message.
4. Open **System Settings → Privacy & Security**, scroll down, and click **Open Anyway**.

This is needed once per installed version. macOS 13 or later.

### Windows
1. Download and run `Studenv-…-windows-setup.exe`.
2. If you see **Windows protected your PC**, click **More info → Run anyway**.

Some PCs with Smart App Control block unsigned apps completely.

### The Android app's window
`StudenvActivity.java` shows the website in Android's own web view. No browser has to
start, so there is no blank screen, address bar or "Running in Chrome" message, and
blocking Chrome doesn't touch Studenv.

- **Opening**: `IntroView.java` draws the opening from the tap on. It folds into the
  page's logo once the page answers to touch and its data is in (4 seconds at most for
  the data). The website leaves its own opening out when it sees `StudenvApp/` in the
  browser name (`lib/client/installed-app.ts`).
- **Opening again**: Back from the first page puts Studenv aside without closing it.
- **From the website to the phone**: files, microphone and camera, full screen,
  downloads; notifications and reading aloud go through `PageTools.java`, which answers
  only to Studenv's own page.
- **Other websites** open in their own app or in a browser tab on top.
- **Focus sessions**: the app reads the page's timer itself.

### Android blocking
Set up in the app's own screen (**Block distractions**), never asked for at first
start. Everything starts off, and choices stay on the phone.

- **Switches** (Shorts and Reels, adult sites, the pause) work from the moment they
  are on, with no block running. **Apps and websites** are blocked for 25, 50 or 90
  minutes.

- **All of them** need one Accessibility permission, asked for the first time one is
  used; Studenv then comes back by itself and starts. It looks only at which apps are on screen, at the browser's
  address bar, and at whether YouTube, Instagram, Facebook or Snapchat is showing
  its short-video screen.
- **Shorts and Reels**: the names of those screens are in `ShortVideos.java`. An
  app's update can change them; the videos then open again until the list is
  updated. Facebook hides its names, so it works in English only.
- **"Something not blocked?"** shares a short report: the phone, what is on, and what
  the last look at each app came to. No addresses and nothing the person chose.
- **Phones that end apps** (Xiaomi, Oppo, Vivo and others, listed in `KeepGoing.java`):
  clearing Studenv from the recent apps ends blocking too, while its permission still
  shows as on. There it stays out of that list while blocking is on ("Hide from recent
  apps"), and setting up is a short list (`SetupStep.java`): no battery limits, and on
  Xiaomi also Autostart and pop-ups from the background. With Autostart on, a Xiaomi
  phone keeps blocking going by itself and Studenv stays in the list: Android throws away the
  window of a hidden app when another one opens, so every return would be a full opening. Usage access and "display over
  other apps" aren't asked for: Accessibility covers both.
- **The blocked screen** says what was blocked and by whom. While a timed block runs
  it stays for five seconds, with "Open Studenv" and "Close"; the app behind has
  been left by then.
- **Focus sessions**: "Also in focus sessions" blocks for as long as the timer runs. The
  app reads the timer from its own page; when Studenv is open in Chrome instead, the
  website opens `studenv://focus?until=…` right after a tap (`FocusLink.java`). During a
  session the blocked screen leads to the timer, whether or not that switch is on.
- **Grey switch on Android 13 and later**: phones hold back this permission for apps
  installed from a file. After one try, the setup screen shows the way: app info, the
  menu at the top right, "Allow restricted settings".
- **Kept running**: the phones above also get a "Blocking is on" notification
  (`BlockKeeper.java`) while something is blocked, and only then.
- **Autostart on Xiaomi** is what lets the phone start Studenv again after it was
  cleared. Its switch is in the Security app's own list, not on the app's page.
  Without it the phone leaves blocking off; opening Studenv then starts it again
  (`AppBlockerService.revive`).
- **Pause before opening**: ten seconds, then a choice. Works without a block;
  coming back within two minutes doesn't pause again.
- **Rules** are in `WebRules.java`: sites, whole words, an adult-site switch and a
  never-block list. Every build runs `src/check` against them.
- **Adult list**: `android/app/src/main/assets/adult-sites.txt`, taken from
  StevenBlack/hosts (porn only, MIT, 18 December 2026). It updates only with the app.
- **Real test**: `android/test/blocking.sh` runs on the build's emulator, with a
  stand-in for Instagram (`android/test/lookalike`) that is never shipped.
- **Limits**: pages opened inside other apps aren't checked; bank apps may refuse to
  open while the permission is on; held notifications return when the block was due to
  end, even if it is stopped early; the first seconds after a restart aren't covered.

## What costs money
| Removes or enables | Needs |
|---|---|
| Mac first-launch warning | Apple Developer Program, yearly (about US$99) |
| An iPhone app file, TestFlight or App Store | The same. Apple may reject a plain website wrapper |
| Windows warnings | A paid code-signing certificate or service |
| Google Play listing | One-time developer fee (about US$25) and Google's testing rules |

Google is also introducing developer verification for apps installed outside the
Play Store, starting in a few countries and expanding in 2027. Check the current
rules before relying on the `.apk`.

## For the maintainer

### Order of work for a release
1. Run **Build apps** and check the files.
2. Publish a GitHub Release (for a beta: tag like `v1.0.0-beta.2`, marked as a
   pre-release) with exactly these file names. The `/beta` page's buttons point
   at that tag, so change `BETA` in `lib/downloads/release.ts` for each new
   release; the page's version label follows it. Names:
   `Studenv-android.apk`, `Studenv-windows-setup.exe`,
   `Studenv-mac-apple-silicon.dmg`, `Studenv-mac-intel.dmg`.
3. First release only: publish it before deploying the website, so the buttons
   never lead nowhere.

The release key exists (made 28 November 2026), kept in `Studenv-keys` in the
maintainer's home folder. `public/.well-known/assetlinks.json` holds its
fingerprint.

### Android release key
Android accepts an update only if it is signed with the same key as the installed
app. If the key is lost, users must uninstall and reinstall. If it leaks, someone
else can sign an update. Keep it **outside the repository** (it is public), and
back up the file and its password in two private places.

It can be made with the `openssl` that comes with macOS (a PKCS12 file whose
entry is named `studenv`); Java is not needed. The build reads two repository
secrets: `ANDROID_KEYSTORE_BASE64` and `ANDROID_KEYSTORE_PASSWORD`. Without them
it makes a **test** `.apk` with a throwaway key.

`assetlinks.json` ties the website to that key. Without it, or with a test
`.apk`, Chrome shows an address bar. Its form:

```json
[{
  "relation": ["delegate_permission/common.handle_all_urls"],
  "target": {
    "namespace": "android_app",
    "package_name": "online.studenv.app",
    "sha256_cert_fingerprints": ["<SHA-256 fingerprint of the release certificate>"]
  }
}]
```

### New versions
Raise `version` in `desktop/package.json`, and `versionCode` and `versionName` in
`android/app/build.gradle` (the workflow's Android file name too). The desktop
apps don't update themselves; users install the new file. `online.studenv.app` is
the app's permanent identity: don't change it after release.

### Icons
App icons and splash images are the yellow mark on black, like the browser
favicon (`public/branding/browser-favicon.png`, an original file the script
doesn't change). `desktop/scripts/make-icons.js` draws them (`npm run icons` in
`desktop/`), from a tracing of the website's logo. The website's own header keeps
its yellow circle.

## Releases
- **1.0.0 Beta 2:** the launch screens before the opening intro are plain black,
  with no logo (desktop loading screen, Android launch image, iPhone launch
  images). Android `versionCode` 2.
- **1.0.0 Beta 1:** first testers' release.

## Test record (28 November 2026)

### Checked
- **Mac, Apple chip** (installed from the `.dmg`): opens the live sign-in page;
  Studenv name in the window, menu bar and About box, with the logo; signature is
  internally valid.
- **Mac, against a local test page**: save dialog for downloads (name and
  Downloads folder), file picker, offline screen and Try again, no way back to
  the offline screen, a cookie surviving quit and reopen.
- **Offline worker** (production build, in the Mac app): stores only
  `offline.html`; shows it when the server is gone.
- **iPhone simulator, iOS 27.2** (production build): Add to Home Screen shows the
  name and logo; opens full screen at the sign-in page; keyboard keeps the
  focused field visible; offline screen.
- Production build, type check, lint (warnings only, no errors) and the test suites.

Fixed after the change: opening the Mac app without a connection could leave a
black window. The offline screen now waits for the failed load to stop
(compared once with and once without the fix, by the app's own screen capture).

On Android the app plays the opening itself (`IntroView.java`, the same frames as
`lib/client/intro.ts`) while the browser starts and fetches the page. It opens the
page with `from=app`, and the website goes on from the frame where the app stopped.
Change the motion in both places.

The opening intro plays on the home page and in the signed-in app. The apps
open at sign-in when signed out, so `components/intro/installed-app-intro.tsx`
plays it there too, in installed apps only. It needs the website changes to be
deployed. Checked on a production build: it appears and clears in the Mac app,
and a browser tab doesn't show it. Not checked: iPhone, Android, Windows, and
the signed-in intro inside any app.

Build apps run for commit `775c306` (all jobs passed):
- Windows: installed silently, the installed program's product name, description
  and company are Studenv, and it opened the live sign-in page.
- Android: built with a throwaway test key, labelled Studenv, installed on an
  Android 14 emulator and launched with no crash logged for the app. Its
  screenshot has not been reviewed.
- Mac: both Apple-chip and Intel disk images built.

### Seen
- The iPhone launch screen was plain black in the simulator: the logo splash did
  not appear.
- iPhone zooms in when a sign-in field is tapped, because the website's text in
  that field is under 16px. This is the website's behaviour, also in Safari.

### Not tested
- **Android and Windows by hand.** Only the build machines have run them.
- **Intel Mac** launch (it is built, but has not been opened).
- **Anything signed in**, on every platform: signing in and staying signed in,
  real uploads and downloads, PDF viewing, Rangan Talk, study groups, the
  workspace canvas, the new delete-account dialog, the focus timer window.
- **Microphone and camera** permission and recording.
- **Touch and pen** on the canvas; trackpad pinch and swipe-back in the Mac app.
- Android Back button, keyboard, safe areas, splash and links from email.
- External links opening the default browser (the blocking rule has unit tests).
- Right-click menu, spelling suggestions, notifications, screen sharing,
  remembered window size.
- Gatekeeper's **Open Anyway** steps on a downloaded copy.
- A real iPhone or iPad, and non-Safari iPhone browsers.

### Known limits
- Live Study Room features use Socket.IO, which the current hosting doesn't
  provide. The apps don't change that.
- Screen sharing in the desktop app works only where the system has its own
  picker (macOS 15 or later); it is off on Windows.
- `desktop/offline.*` and `.github/workflows/build-desktop.yml` are no longer
  used; remove them when convenient.
