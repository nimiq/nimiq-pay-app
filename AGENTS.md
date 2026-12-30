# CLAUDE.md

Common mistakes, gotchas, and confusion points in this project. If something surprises you, alert the developer, and add it here if the next session would hit it too.

## Collaboration

- Keep going when no input is needed. Stop and ask only when blocked, when requirements are ambiguous, when a rule here says to ask, or before destructive actions.
- Do what was asked. List other work worth doing at the end and leave it alone.
- Check findings and warnings from other agents against the code before acting on them. They can be wrong.

## Simplicity

- Keep it simple. No extra functions/components unless needed (dedup only); ask before adding one.
- No wrapper functions that only forward with fixed args (e.g. `function securePendingNow() { handleFunds(true) }`). Call the target directly at the call site (e.g. `@click="handleFunds(true)"`).

## Tooling & commands

- Use `pnpm` for dependencies and scripts.
- Run `pnpm lint` and `pnpm typecheck` after finishing a change, before reporting done.
- Don't touch `*.po` files — auto-generated. Update via `pnpm i18n:extract`.
- Never self-close `<textarea>` in Vue templates. `pnpm i18n:extract` parses templates as HTML, reads everything after `<textarea />` as its text, and silently drops every later `$t` string in that file. Write `<textarea ...></textarea>` inside an `eslint-disable vue/html-self-closing` block (see `LiveChat.vue`).

### CodeQL

- CodeQL scans GitHub Actions, JavaScript/TypeScript, and Ruby. Swift and Java/Kotlin scanning are intentionally disabled to save CI minutes.
- Keep GitHub default setup disabled when using the advanced CodeQL workflow; default setup rejects its result uploads.

### Mini Apps provider submodule

- `web3-provider/package.json` links to `vendor/trust-web3-provider`, a submodule of `nimiq/trust-web3-provider` (branch `nimiq`). Local builds and CI use the same pinned commit. Clone with `--recurse-submodules`, or run `git submodule update --init --recursive`.
- `pnpm install` runs `scripts/build-web3-provider.mjs`. It builds `core`, `nimiq`, then `ethereum` with the pinned Bun devDependency, then typechecks and bundles the injected bridge. Run `pnpm build:web3-provider` after changing provider code.
- A pull that moves the pin leaves the old submodule checkout in place, and the build silently uses it. Before debugging Mini Apps provider behavior, run `git submodule status`: a leading `+` means the checkout differs from the pin. Fix with `git submodule update --init --recursive`, then `pnpm build:web3-provider`.
- The build script installs `web3-provider` with `--frozen-lockfile`. After changing its dependencies, run `pnpm --dir web3-provider install` to update `web3-provider/pnpm-lock.yaml` first.
- When a change needs new provider code, move the submodule to a reviewed commit that exists on `nimiq/trust-web3-provider` in the same PR. Publishing a new SDK version or updating the demo dependency does not move the pin. For missing provider methods or unexpected RPC calls in CI, check the pin before changing tests or mocks.

## Naming & terminology

- Use `isNimiqAsset` (not `isNimAsset`) to check if the active asset is NIM.
- Always write "Mini Apps" (capitalized, two words). Never "mini-apps", "miniApps", "mini apps", "app", or any variation.

## Comments

- Default: no comments. Code must explain itself.
- Allowed only:
  - Legal or license headers.
  - Non-obvious behavior forced by an external dependency, platform, vendor, or protocol we cannot change.
  - `// prettier-ignore`, and lint suppressions for faulty, pedantic, or style-only rules.
  - Doc comments that define a public API contract.
  - Issue or RFC links for a constraint the code cannot express.
- Surprising behavior in our own code: fix it with a rename, extract, type, or reshape. Never explain it in prose.
- Never suppress a lint or TS rule that catches real bugs or protects correctness or safety (`eslint-disable`, `@ts-ignore`, `@ts-expect-error`). Fix the code.

## Error messages

- Never interpolate an object into a template string: `` `Expected ${{ a, b }}` `` renders `[object Object]`. Use `JSON.stringify({ a, b })` or name the fields.
- The second argument of `new Error()` is `ErrorOptions` (`{ cause }`), not extra data. `new Error('msg', payload)` silently drops `payload`; put the data in the message or use `{ cause }`.

## Vue & components

- Ionic mounts modal contents before presenting the overlay. In `onMounted`, find the owning `ion-modal` from the component's DOM; `modalController.getTop()` excludes that still-hidden overlay and can return an underlying modal.
- Ionic 8.8 sets `--ion-safe-area-top: 0px` on sheet modals and puts the root value in `--ion-modal-offset-top`. Heights computed on or inside a sheet must use `var(--ion-modal-offset-top, var(--ion-safe-area-top))`: plain `var(--ion-safe-area-top)` reads 0, so the sheet grows under the status bar or its content runs off the bottom (APP-328).
- On iOS, adding or removing a direct child of `IonContent` cancels an in-progress touch scroll in any sibling scroller (`overflow-y: auto`). The finger keeps moving, but the page stops until the user lifts it. Android is unaffected. Keep one static wrapper as the only child of `IonContent`, and mount transient UI inside it (`v-if` bars, notices, `AnimatePresence` children); see `MiniAppsModal.vue`. motion-v `AnimatePresence` in its default sync mode (Vue `TransitionGroup`) appends a hidden clone of its child to the parent on every update, so it counts as a child change too.
- Sibling blocks of the same currency: wrap in one `<template v-if="asset === Asset.USDT">` / `<template v-if="asset === Asset.NIM">` instead of repeating the condition per block.
- Reuse existing components before creating new ones.
- `Flow.vue` keeps visited steps mounted in `historyStack`. When wiring step handlers (`done`, `select`, `skip`, `back`, `navigateTo`), always validate the emitting step is still the active step before changing flow state.
- Animations: prefer `motion-v` (use the `motion-design` skill if installed).

## Testing

- New feature or big UI change: check for existing tests; if none, add tests covering it. Maestro for e2e — in `nimiq-pay-tests`.
- Changing or removing UI text, an `aria-label`, an `id`, a default setting or the order of steps can break a Maestro flow. Grep the old value in `nimiq-pay-tests/` and update the flows in the same PR.
- Run the full suite once, when the change is done. It takes seconds. Run it again only if code changed since the last green run.
- Migrations, sync, signing, HTLC recovery and payments can lose or lock funds. Check those changes as much as the risk needs, beyond the one run.
- Maestro flows, test builds and BrowserStack runs: read `nimiq-pay-tests/AGENTS.md` first.

## Nimiq client & sync

- `executionResult` is not failure-only: `true` means execution succeeded, `false` means execution failed. Missing/`undefined` means no result was provided; never assume success from absence.
- In core-rs-albatross commit `13b24b5de83aeb52c02304c1237acef68a228d10`, `getTransaction(hash)` fetches blockchain history and provides `executionResult` for both outcomes. `sendTransaction()` can return state `new` without an execution result when inclusion has not been observed. If a direct `getTransaction()` response lacks it, check the exact method, package version, and response before drawing conclusions. Source: https://github.com/nimiq/core-rs-albatross/blob/13b24b5de83aeb52c02304c1237acef68a228d10/web-client/src/common/transaction.rs#L1223-L1281

- Register incoming transaction listeners before slow signer verification. Local receipts must not wait for pending HTLCs, older history pages, or an unchanged remote signer address.

- Confirmed HTLC creation value is historical, not the current balance. Read the live account before recovery activation; resolve drained creations without restoring their funds or replacing a newer signer.

- Cosigner block-based wallet registration can return `creatingTransactionHash: null`. Recover creation from blockchain history and validate its HTLC details before activation.
- Cosigner `validityStart` is the height at which spending is allowed (includes confirmation delay). It is not the creating transaction's `validityStartHeight`; never compare them for equality.
- Cosigner `txSent: false` includes broadcast RPC timeouts. Keep the staged transaction unresolved; false does not prove it was never broadcast.

- Client listeners (`client.addTransactionListener`, `client.addHeadChangedListener`) return a numeric ID and must be cleaned up via `client.removeListener` before re-registering. Anything registered inside a store action that can run more than once (e.g. logout → login) must capture the ID and remove the previous one first; see `registerWalletListeners` in `src/stores/sync/lifecycle.ts` and `init` in `src/stores/remote-signer.ts` for the canonical pattern.
- On login/sync paths, hydrate UI state from the local DB cache (e.g. `useTransactions().refreshFromDb()`) before any network call. Never show an empty list while waiting for consensus when the data is already on disk.

## Polygon USDT relays

- Plain USDT transfers go through `@nimiq/gasless-sdk` (`src/lib/polygon/gasless.ts`). The GaslessTransfer contract has no HTLC support, so USDT → Lightning swaps are disabled: `src/lib/polygon/htlc-relay.ts` rejects HTLC fee quotes, funding and refunds, and `isPolygonHtlcRelayAvailable` makes the string parser reject a Lightning invoice paid with USDT. The swap and refund code in `src/stores/polygon-usdt.ts` stays. To re-enable them, implement `fetchPolygonHtlcFeeSnapshot` and `relayHtlcTransaction` in `htlc-relay.ts` and set the flag to `true`.
- `relayHtlcTransaction` must call `beforeRelay` before contacting the relay and `beforeBroadcast(hash)` before the transaction can reach the chain. The swap and refund recovery rows are written in those callbacks.
- `polygonUsdtConfig.gasless` pins the contract, relay addresses and deploy block. The relay client compares them with the relay's `/v1/info` and throws `pin_mismatch` on any difference, including the token list (`POLYGON_TOKENS` holds USDC and USDT0).
- Store the signed `TransferVersion` in `polygon_payment_attempts` before submitting. Never persist or log a `SignedTransfer`, a submit body or a token signature.
- A stored attempt blocks the sender's next payment until `confirmOnChain` at the finalized block reports `expired`, `nonce_consumed` or `other_payment_executed`. A relay `failed` or `expired` does not prove the transfer cannot execute, even when the SDK marks it `final` and lists no broadcast. No timeout clears an attempt.
- `relayGaslessTransfer` calls `onBroadcast(hash)` once the relay reports its transaction. `sendPayment` then stores the hash in the attempt's `relay_hash` and adds the `pending` history row. The relay can mine the transfer under another hash after a speed-up, so move the row with `replacePolygonTransactionHash` before updating its status. A ruled-out attempt marks its row `failed`.
- `src/lib/polygon/gasless.ts` pulls in viem. Load it with a dynamic `import()` so it stays out of the startup bundle.

## Data & schema

### SQLite statement batches

Every `executeSet` / `runSet` entry needs `values`, including `values: []` for statements without parameters. The TypeScript type allows omission, but Android throws `ExecuteSet: No value for values`.

`useConn().query(..., { single: true })` returns a row object, not a scalar. Read the selected column from that row.

### Transaction messages

Transaction messages are limited to 64 bytes: up to 64 ASCII characters, or fewer multibyte Unicode characters

### SQLite migrations — additive only

Never modify an existing `CREATE TABLE` query in `src/lib/sql-queries.ts` (or anywhere else) to add/remove/rename columns. Existing users already ran the original `CREATE TABLE` in an earlier migration, so editing it only changes the schema for fresh installs and produces a divergent state that breaks subsequent `ALTER` migrations (e.g. "duplicate column name" on fresh installs because the column is added twice — once in the edited CREATE, once in the ALTER).

To evolve a table, leave its `Create*Table` query untouched and add a new `ALTER TABLE` query plus a new migration entry with a bumped `toVersion`. Same rule applies to indexes/triggers — additive migrations only.

### Fiat enum — dual update

When adding a new currency to the `Fiat` enum in `src/stores/app.ts`, the same value must also be added to the `Fiat` enum of the published `@nimiq/mini-app-sdk` package (source: `packages/mini-app-sdk/types.ts` on the `nimiq` branch of `nimiq/trust-web3-provider`) so Mini Apps consuming the host's fiat type stay in sync. Warn the developer about this dual-update requirement whenever modifying the `Fiat` enum — do not silently update only one side.

## Push notifications

- Anyone with a leaked Firebase service account key can send any push, with any `data`, to every device. Treat push `data` as untrusted: `performAction` in `src/composables/useNotifications.ts` may only open fixed screens. Never add an action that opens a URL, prefills a payment or starts a signature from push `data`.
- Never log the FCM token. Users share `logs.txt` with support.

## Android release R8

Release uses `proguard-android-optimize.txt`. With optimization on, R8 folds reads of annotation types that no rule keeps to `null`. Capacitor's `PluginHandle.getPluginAnnotation()` then returns null and `checkPermissions` crashes with an NPE. `android/app/proguard-rules.pro` keeps the Capacitor annotation interfaces; don't remove them. After R8 rule or plugin changes, install a release build and exercise permission flows (push toggle, biometrics, camera). Debug builds are not minified and won't show this.

## Android back gesture

- `SystemGestures.setExclusionRects` keeps the back gesture off the My Apps resize handles. The test Xiaomi (HyperOS 1, Android 13) draws its own strip over the lower 60% of each side edge, 54 physical pixels wide, and ignores exclusion rects. Test this on an emulator with gesture navigation.

## OTA updates

- `set()` keeps any bundle the auto-update staged, and that bundle replaces the manual install on next background. Call `next()` with the same id first.
- Auto-update downloads and stages a bundle soon after launch, even in `atBackground` mode. To test a manual download on a device, `reset()` to builtin and `delete()` the bundle first.

## CSS — teleported/portaled elements

Anything teleported/portaled to `document.body` (Vue `<Teleport>`, Reka UI `DialogPortal`, etc.) renders invisible by default: `src/theme/variables.css` has `body>div:not(#app) { z-index: -100 }` (keeps the camera-preview web video behind the app), and the `:not(#app)` gives it id-level specificity that beats any utility class like `z-[99999]`. Set the z-index via inline `style` on the portaled element instead (inline wins; the rule has no `!important`) — see `MiniAppLaunchSplash.vue`. Don't widen or delete the camera rule.

## Debugging on device

For runtime/sync/HTLC bugs, on-device behavior questions, "why did it skip", "logs show X", or any "check the device": activate the `debugging-capacitor` skill and read `docs/device-debugging.md` (log commands, grep templates, common diagnoses).
