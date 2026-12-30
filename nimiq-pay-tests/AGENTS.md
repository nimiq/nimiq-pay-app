# nimiq-pay-tests

Maestro e2e flows for Nimiq Pay. Notes = what code doesn't show; most from failed runs.

## Layout

- `flows/francisco_tests/`: one flow per feature. Alone, flow starts from fresh wallet.
- `flows/grouped_tests/`: what CI runs (`maestro_browserstack_grouped.yml`): weekly on main, on a PR when an admin adds label `browserstack` (result goes in a PR comment), or started by hand. Group = one BrowserStack session, one wallet, so order matters: run flow that changes lasting state (PIN, language, currency, backup done) after flows expecting default. Failure stops rest of its group. Put every flow in exactly one group.
- `flows/*.yaml`: older local flows needing wallet with history. Not in CI.
- `pageObjects/android/mainFlowsAndroid.page.js`: selectors of flows CI runs, both platforms.
- Whole folder uploaded to BrowserStack: keep secrets out.

## Writing a flow

- Copy header of existing flow. Use `${APP_ID}` and `${PIN}`, never fixed values.
- Assert result of action, not that button exists. Never put `optional: true` or `when: visible` on assertion proving feature works. Exception, user's call: Earn Points steps, behind PostHog flag.
- Check new flow can fail: temporary copy without its key action must fail at proving assertion.
- Maestro sees text, `aria-label` and, on Android only, HTML `id`. Never sees `data-testid`. Selectors need English UI.
- Use `extendedWaitUntil` with 30 s or more for consensus, cosigner, prices, Mini App list.
- BrowserStack's newest Maestro is 2.6.1. Local may be newer: use nothing added later, never `jsEngine: rhino`.
- `maestro check-syntax` doesn't open subflows: check each changed one. Inside `${}`, `: ` breaks YAML and regex literal ending in `$/i` fails. `eraseText` takes only literal number; without one costs ~9 s.
- Tag flow `androidOnly` when it can't pass on iOS, call it with `when: platform: Android`, say why next to tag. Tag group `quarantine` to report its failures without failing run.
- `https://nimpay.app/miniapps/open/...` links open Chrome in debug build. Use `nimiqpay://`.
- PostHog flag `usdt-maintenance` disables USDT Withdraw and Pay, so no flow covers them while it's on.

## Selectors that mislead

- `below`, `above`, `leftOf` and `rightOf` don't pick nearest match, only first in hierarchy order, clickable ones first. `index` sorts by top, then left, so `index: 0` = topmost match, not nearest: use it with `below`, narrow the others down further.
- Android keeps WebView content below fold in hierarchy: `assertVisible` passes, `tapOn` misses. Use `scrollUntilVisible`. iOS drops content scrolled away, so `index` counts only what is near screen.
- Screens under sheet or modal, system bars and keyboard are in hierarchy too. Limit search with `childOf: containsChild: <title>`, and wait for target first: 2.6.1 doesn't refresh that parent.
- Android keyboard's "Back" key matches `navigation.backBtn`. While keyboard up, tap back `above:` step title.
- Some Android controls have no label at all: withdraw alias inputs, Top Up QR button, "..." of Mini App rows and, on S26, Mini Apps search box. Reach them by position.
- Focusing field opens keyboard, which moves page. Use `waitForAnimationToEnd` before tapping field again. On S26 keyboard also lifts sheet over its backdrop: tap sheet's own text first to close keyboard.
- Each command reads screen again. For value read in several steps, such as recovery words, read until two passes agree.
- WebView 159 (test Xiaomi) leaves toast over modal out of hierarchy, so `settings_payments` fails there. S26 on BrowserStack has 152.

## iOS

- ~1 tap in 100 does nothing: WebKit logs `Single tap recognized - commit potential tap`, no click follows. Open and close screens with `tap_to_open.yaml` and `tap_to_close.yaml`, which repeat tap; put focus tap, typing and wait for text in one `retry`. Never repeat tap that sends or pays, or one on a switch.
- `OPENED` and `CLOSED` must be elements only that screen has: covered screens and earlier slides stay in hierarchy. To prove step back, check later slide is gone.
- `back` does nothing. Use app's own controls, or tap `navigation.sheetBackdrop` for sheets without labelled close button.
- Text can split into several nodes (address is nine) or gain invisible characters.
- First letter keyboard on a device shows intro that swallows typing (`output.iosKeyboard`).

## Shared testnet wallet

- Flows tagged `needsTestnetWallet` import it from `MAESTRO_TESTNET_WALLET_WORDS`. Only one group may have tag. Never run these flows locally while CI does: wallet must not be logged in twice.
- Locally, run them with `scripts/maestro-local.sh` (same arguments as `maestro`). It reads words from `.env`. Maestro's logs record them: script deletes its own, but not folder you pass with `--debug-output` or `--test-output-dir`.
- Home must show at least 12 NIM before each send; full CI run sends 6. Never send real funds to this wallet: same words open it on mainnet.
- `switch_to_testnet.yaml` only reliable with `DEV_MODAL_HOLD_DEVICE` (`Pixel_8` locally). New device: measure its Settings row and add branch in that file.
- CI refuses to run (`NOT_RUN`) when a wallet word also appears in this folder's text, file names or Maestro's log wording, because masking it would give it away. Message doesn't name word. Reword what you added; letter in a class (`"Cance[l]"`) keeps selector's match.
- CI keeps no logs or screenshots of these flows, since repo is public. Open session on BrowserStack.

## Running

- Android: run `maestro test -e APP_ID=com.nimiq.pay.debug -e PIN=1111 <flow>`, with app from `scripts/build-test-apk.mjs`.
- iOS simulator: run `maestro --device <udid> test -e APP_ID=com.nimiq.pay -e PIN=1111 <flow>`, with app from `scripts/build-test-ios.mjs`. `mini_apps_deeplinks` and `pay_nim_link` can't pass there: opening link shows system prompt. If later Xcode build fails "Check Pods Manifest.lock", run `pod install` in `ios/App`.
- Both build scripts turn over-the-air updates off, so relaunch can't load production bundle. Test builds start on mainnet; dev modal switches to testnet.
- If Cinima flows fail at open check, confirm Android's full screen notice once: `adb shell settings put secure immersive_mode_confirmations confirmed`.

One flow on BrowserStack costs a session of team's 5, so ask first. Upload suite under your own id: CI owns `francisco_tests`.

```sh
node scripts/build-test-apk.mjs
pnpm exec dotenv -- node scripts/browserstack-app-upload.js --app android/app/build/outputs/apk/debug/app-debug.apk
node scripts/browserstack-maestro-upload.js --custom-id <your-id>
node scripts/browserstack-maestro-run.js --app NimiqPayAndroidApkDebug --suite <your-id> \
  --device "Samsung Galaxy S26-16.0" --flow flows/francisco_tests/<flow>.yaml \
  --env APP_ID=com.nimiq.pay.debug --env PIN=1111 --maestro-version 2.6.1
```

- iOS: build with `build-test-ios.mjs --device`, upload `ios/DerivedData/NimiqPay-unsigned.ipa`, then run with `--platform ios --app NimiqPayiOSUnsigned --device "iPhone 17 Pro-26" --env APP_ID=com.nimiq.pay`. BrowserStack signs app, without push notifications or universal links.
- Testnet wallet flows also need `--secret-env MAESTRO_TESTNET_WALLET_WORDS --env "DEV_MODAL_HOLD_DEVICE=<device>"`.

## When a run fails

- Read `outcome` and `failingStep` in each group's `result.json`, in run's artifacts. `INFRA` and `HARNESS` = BrowserStack or our CI failed; `UNKNOWN` = step failed and rules can't say why.
- `failed` build isn't proof of failed assertion: BrowserStack also reports lost devices that way. Judge by failing step's error.
- History server down: `could not find any peer that satisfies the desired services` repeats while consensus and cosigner are fine.
- iOS app never came to front after `clearState` launch: `processWillBeSuspended` without `UISceneWillEnterForeground`.