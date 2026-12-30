# nimiq-pay-tests

Maestro e2e flows for Nimiq Pay. These notes are what the code doesn't show; most come from failed runs.

## Layout

- `flows/francisco_tests/`: one flow per feature. Alone, a flow starts from a fresh wallet.
- `flows/grouped_tests/`: what CI runs (`maestro_browserstack_grouped.yml`, manual start). A group is one BrowserStack session with one wallet, so order matters: a flow that changes lasting state (PIN, language, currency, backup done) runs after the flows that expect the default. A failure stops the rest of its group. Every flow must be in exactly one group.
- `flows/*.yaml`: older local flows that need a wallet with history. Not in CI.
- `pageObjects/android/mainFlowsAndroid.page.js`: the selectors of the flows CI runs, for both platforms.
- The whole folder is uploaded to BrowserStack: keep secrets out of it.

## Writing a flow

- Copy the header of an existing flow. Use `${APP_ID}` and `${PIN}`, never fixed values.
- Assert the result of the action, not that a button exists. Never put `optional: true` or `when: visible` on the assertion that proves the feature works. Exception, the user's call: the Earn Points steps, which are behind a PostHog flag.
- Check that a new flow can fail: a temporary copy without its key action must fail at the proving assertion.
- Maestro sees text, `aria-label` and, on Android only, HTML `id`. It never sees `data-testid`. Selectors need the English UI.
- Use `extendedWaitUntil` with 30 s or more for consensus, cosigner, prices and the Mini App list.
- BrowserStack's newest Maestro is 2.6.1. Your local one may be newer: use nothing added later, and never `jsEngine: rhino`.
- `maestro check-syntax` doesn't open subflows: check each changed one. Inside `${}`, `: ` breaks the YAML and a regex literal ending in `$/i` fails. `eraseText` takes only a literal number; without one it costs about 9 s.
- Tag a flow `androidOnly` when it can't pass on iOS, call it with `when: platform: Android`, and say why next to the tag. Tag a group `quarantine` to report its failures without failing the run.
- `https://nimpay.app/miniapps/open/...` links open Chrome in the debug build. Use `nimiqpay://`.
- The PostHog flag `usdt-maintenance` disables USDT Withdraw and Pay, so no flow covers them while it is on.

## Selectors that mislead

- `below`, `above`, `leftOf` and `rightOf` don't pick the nearest match, only the first in hierarchy order, clickable ones first. `index` sorts by top, then left, so `index: 0` is the topmost match, not the nearest: use it with `below`, and narrow the others down further.
- Android keeps WebView content below the fold in the hierarchy: `assertVisible` passes and `tapOn` misses. Use `scrollUntilVisible`. iOS drops content that is scrolled away, so `index` counts only what is near the screen.
- Screens under a sheet or modal, the system bars and the keyboard are in the hierarchy too. Limit the search with `childOf: containsChild: <title>`, and wait for the target first: 2.6.1 doesn't refresh that parent.
- The Android keyboard's "Back" key matches `navigation.backBtn`. While the keyboard is up, tap back `above:` the step title.
- Some Android controls have no label at all: the withdraw alias inputs, the Top Up QR button, the "..." of Mini App rows and, on the S26, the Mini Apps search box. Reach them by position.
- Focusing a field opens the keyboard, which moves the page. Use `waitForAnimationToEnd` before tapping the field again. On the S26 the keyboard also lifts a sheet over its backdrop: tap the sheet's own text first to close the keyboard.
- Each command reads the screen again. For a value read in several steps, such as the recovery words, read until two passes agree.
- WebView 159 (the test Xiaomi) leaves a toast over a modal out of the hierarchy, so `settings_payments` fails there. The S26 on BrowserStack has 152.

## iOS

- About 1 tap in 100 does nothing: WebKit logs `Single tap recognized - commit potential tap` and no click follows. Open and close screens with `tap_to_open.yaml` and `tap_to_close.yaml`, which repeat the tap, and put a focus tap, the typing and a wait for the text in one `retry`. Never repeat a tap that sends or pays, or one on a switch.
- `OPENED` and `CLOSED` must be elements only that screen has: covered screens and earlier slides stay in the hierarchy. To prove a step back, check that the later slide is gone.
- `back` does nothing. Use the app's own controls, or tap `navigation.sheetBackdrop` for sheets without a labelled close button.
- Text can split into several nodes (an address is nine) or gain invisible characters.
- The first letter keyboard on a device shows an intro that swallows typing (`output.iosKeyboard`).

## Shared testnet wallet

- Flows tagged `needsTestnetWallet` import it from `MAESTRO_TESTNET_WALLET_WORDS`. Only one group may have the tag, and nobody should run these flows locally while CI does: the wallet must not be logged in twice.
- Locally, run them with `scripts/maestro-local.sh` (same arguments as `maestro`). It reads the words from `.env`. Maestro's logs record them: the script deletes its own, but not a folder you pass with `--debug-output` or `--test-output-dir`.
- Home must show at least 12 NIM before each send, and a full CI run sends 6. Never send real funds to it: the same words open it on mainnet.
- `switch_to_testnet.yaml` is only reliable with `DEV_MODAL_HOLD_DEVICE` (`Pixel_8` locally). A new device needs its Settings row measured and a branch in that file.
- CI refuses to run (`NOT_RUN`) when a word of the wallet also appears in this folder's text, file names or Maestro's log wording, because masking it would give it away. The message doesn't name the word. Reword what you added; a letter in a class (`"Cance[l]"`) keeps a selector's match.
- CI keeps no logs or screenshots of these flows, since the repo is public. Open the session on BrowserStack.

## Running

- Android: `maestro test -e APP_ID=com.nimiq.pay.debug -e PIN=1111 <flow>`, with an app from `scripts/build-test-apk.mjs`.
- iOS simulator: `maestro --device <udid> test -e APP_ID=com.nimiq.pay -e PIN=1111 <flow>`, with an app from `scripts/build-test-ios.mjs`. `mini_apps_deeplinks` and `pay_nim_link` can't pass there: opening a link shows a system prompt. If a later Xcode build fails "Check Pods Manifest.lock", run `pod install` in `ios/App`.
- Both build scripts turn over-the-air updates off, so a relaunch can't load the production bundle. Test builds start on mainnet; the dev modal switches to testnet.
- If Cinima flows fail at the open check, confirm Android's full screen notice once: `adb shell settings put secure immersive_mode_confirmations confirmed`.

One flow on BrowserStack costs a session of the team's 5, so ask first. Upload the suite under your own id: CI owns `francisco_tests`.

```sh
node scripts/build-test-apk.mjs
pnpm exec dotenv -- node scripts/browserstack-app-upload.js --app android/app/build/outputs/apk/debug/app-debug.apk
node scripts/browserstack-maestro-upload.js --custom-id <your-id>
node scripts/browserstack-maestro-run.js --app NimiqPayAndroidApkDebug --suite <your-id> \
  --device "Samsung Galaxy S26-16.0" --flow flows/francisco_tests/<flow>.yaml \
  --env APP_ID=com.nimiq.pay.debug --env PIN=1111 --maestro-version 2.6.1
```

- iOS: build with `build-test-ios.mjs --device`, upload `ios/DerivedData/NimiqPay-unsigned.ipa`, then run with `--platform ios --app NimiqPayiOSUnsigned --device "iPhone 17 Pro-26" --env APP_ID=com.nimiq.pay`. BrowserStack signs the app, without push notifications or universal links.
- Testnet wallet flows also need `--secret-env MAESTRO_TESTNET_WALLET_WORDS --env "DEV_MODAL_HOLD_DEVICE=<device>"`.

## When a run fails

- Read `outcome` and `failingStep` in each group's `result.json`, in the run's artifacts. `INFRA` and `HARNESS` mean BrowserStack or our CI failed; `UNKNOWN` means a step failed and the rules can't say why.
- A `failed` build isn't proof of a failed assertion: BrowserStack also reports lost devices that way. Judge by the failing step's error.
- History server down: `could not find any peer that satisfies the desired services` repeats while consensus and cosigner are fine.
- iOS app never came to the front after a `clearState` launch: `processWillBeSuspended` without `UISceneWillEnterForeground`.
