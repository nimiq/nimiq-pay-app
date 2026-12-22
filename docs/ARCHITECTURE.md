# Architecture

Nimiq Pay is a Vue 3 + Ionic app packaged with Capacitor for iOS and Android, with a browser build for development. If this page and the code disagree, the code is right.

## Repository layout

| Path | Contents |
|---|---|
| `src/stores/` | Pinia stores. `sync.ts` is a facade over `sync/` (balances, HTLCs, remote signers, transactions, lifecycle). |
| `src/lib/` | Logic without UI: transaction building (`tx.ts`), SQL schema and migrations (`sql-queries.ts`), flows, Polygon and Mini App helpers. |
| `src/composables/` | HTTP and WebSocket clients (`useApi.ts`), PIN unlock (`useDecrypt.ts`), biometrics, Mini App host, swaps, prices, notifications. |
| `src/components/`, `src/modals/`, `src/views/` | UI. |
| `src/i18n/` | gettext `.po` files. Generated, see [CONTRIBUTING.md](../CONTRIBUTING.md#making-changes). |
| `web3-provider/` | Builds the script injected into Mini Apps. |
| `vendor/trust-web3-provider/` | Git submodule with the provider packages and `@nimiq/mini-app-sdk`. |
| `android/`, `ios/` | Capacitor native projects. Custom native code is minimal. |
| `scripts/` | Provider build, OTA encryption, release and changelog scripts. |
| `nimiq-pay-tests/`, `tests/e2e/` | Maestro and end-to-end tests. Unit tests sit next to the code as `*.spec.ts`. |

## Wallet storage

The wallet stores one secret: the 16-byte entropy, under the KV key `entropy` (`src/stores/app.ts`). Keys are derived when needed (`src/stores/local-wallet.ts`):

- NIM: `m/44'/242'/0'/0'`
- EVM (USDT on Polygon, Mini Apps): `m/44'/60'/0'/0/0`

Everything is stored in one SQLite database through `@capacitor-community/sqlite` (`src/stores/conn.ts`).

On iOS and Android the database is encrypted with SQLCipher, and the PIN is the passphrase. On web it is not encrypted; the app only checks the PIN against a stored hash (see [Known issues](../README.md#database-encryption-on-web)). With biometrics on, the PIN is kept in secure storage behind biometric auth (`src/composables/useBiometric.ts`).

There are two key-value stores. `kv()` is a table in the database and works only after unlock. `kvPreferences()` uses Capacitor Preferences and holds non-sensitive settings that are needed before unlock.

Schema changes are migrations in `src/lib/sql-queries.ts`: an array of `{ toVersion, statements }` that the SQLite plugin applies on open. Migrations are additive only. Never edit an existing `CREATE TABLE`; add an `ALTER TABLE` in a new migration.

## Nimiq sync and the cosigner

The app runs the Nimiq web client (`@nimiq/core`, WASM) in pico sync mode (`src/stores/nimiq-network.ts`). Dev builds use testnet by default.

Payments don't spend from the user's normal account. They go through an HTLC that the Nimiq Pay cosigner co-signs:

1. Incoming NIM lands in the user's local address.
2. The app moves it into an HTLC shared with the Nimiq Pay cosigner. The HTLC times out after 14 days (`createDepositData` in `src/lib/tx.ts`). The app stores each HTLC as a "remote signer" (`remote_signers` table).
3. A payment spends from the HTLC with an early-resolve proof signed by both the user and the cosigner. The cosigner never holds the user's keys.
4. After the timeout the user can reclaim the funds alone. The app extends or recreates HTLCs before they expire.

The cosigner is a WebSocket service (`src/composables/useApi.ts`). Its trusted public keys are in `src/lib/index.ts`. Sync logic lives in `src/stores/sync/`. `docs/device-debugging.md` lists the log lines each sync step emits.

## USDT on Polygon

USDT uses ethers v6 (`src/stores/polygon-usdt.ts`, `src/lib/polygon/`). Transfers are gasless through Nimiq's GaslessTransfer contract and relay, using `@nimiq/gasless-sdk` (`src/lib/polygon/gasless.ts`): the user signs a token permit and a transfer intent, the relay pays the gas and takes its fee in USDT. GaslessTransfer only moves tokens between addresses, so funding and refunding Lightning swap HTLCs has no relay: `src/lib/polygon/htlc-relay.ts` rejects both, and paying a Lightning invoice with USDT is disabled until that relay exists. The default RPC is a public endpoint. `VITE_POLYGON_RPC_URL` overrides it.

## Flows

User journeys such as setup, login, payment and backup are flows: step-by-step state machines shown in a modal. Steps are defined in `src/lib/flows/`, rendered by `src/components/Flow.vue`, and started with `initializeFlow()`. See [`src/lib/flows/README.md`](../src/lib/flows/README.md).

## Mini Apps

Mini Apps are third-party web apps that open inside Nimiq Pay and can request accounts, signatures and payments.

Discover and the competition archive share [one catalog](https://raw.githubusercontent.com/nimiq/awesome/main/src/data/dist/nimiq-mini-app-catalog.json) (`src/stores/mini-app-catalog.ts`). Discover shows curated listings (`listed`) and competition entries marked `reachable`. The archive keeps each cycle's HTTPS submissions, including those marked `unavailable` or `unconfirmed`.

Only curated listings have report links. Deep links show an anti-scam warning unless the URL matches a curated listing or a recently viewed URL (`src/stores/mini-apps.ts`).

`@capgo/capacitor-inappbrowser` opens each Mini App in a separate WebView and injects `web3-provider.js` before the page's own scripts run (`src/lib/mini-app-launcher.ts`). That script, built in `web3-provider/` from `vendor/trust-web3-provider`, exposes `window.nimiq` and an EIP-1193 `window.ethereum`, which is also announced through EIP-6963.

Requests from the Mini App reach the host over `postMessage` (`src/composables/useMiniAppHost.ts`). The user has to confirm every sensitive request (`src/lib/mini-app-confirmation.ts`).

A Mini App can put widgets in My Apps. It declares them in a `nimiq-pay-widgets.json` in its folder (or one of the two folders above it, or the site root) and sends states through `window.nimiqPay.widgets`; Nimiq Pay validates them (`src/lib/mini-app-widgets.ts`), stores them per account (`src/stores/mini-app-widgets.ts`) and draws them itself (`src/components/MiniAppWidget.vue`). While the Mini App is closed, Nimiq Pay follows the states' scheduled and on-chain triggers (`src/lib/mini-app-widget-chain.ts`) and polls same-origin refresh URLs (`src/lib/mini-app-widget-sources.ts`), for all widgets and only while a My Apps page with a widget is on screen, or when the user pulls to refresh on Home. No Mini App code runs for a widget. Developer reference: [`MINI-APP-WIDGETS.md`](./MINI-APP-WIDGETS.md).

Mini Apps are off unless `VITE_ENABLE_MINI_APPS` is set.

## External services

| Service | Used for | Where |
|---|---|---|
| Nimiq network | Balances, history, broadcasting | `src/stores/nimiq-network.ts` |
| Nimiq Pay cosigner | Co-signing payments from HTLCs | `src/composables/useApi.ts` |
| Points service | Cashback, referrals, tasks | `src/composables/useApi.ts` |
| Price service | Fiat prices | `src/composables/useApi.ts` |
| Crypto payment link (Firestore) | Payment link orders | `src/composables/useApi.ts` |
| Notifications feed | In-app announcements | `src/composables/useApi.ts` |
| Fastspot | Lightning swaps | `src/composables/useFastspotV1.ts`, `useFastspotV2.ts` |
| GoCrypto | Point-of-sale payments | `src/composables/useGoCrypto.ts` |
| Polygon RPC, Nimiq gasless relay | USDT | `src/lib/polygon/` |
| PostHog | Analytics, feature flags, error reports | `src/lib/analytics.ts` |
| Capgo updater + Cloudflare R2 | Signed OTA web bundles | `capacitor.config.ts`, [README](../README.md#over-the-air-updates-ota) |
| Firebase Cloud Messaging | Push notifications | `android/`, `ios/` |

Testnet endpoints are used when the app runs on testnet.

## Blocking Mini App widgets

My Apps and its widgets are off on a phone until its user turns on "My Apps" in Settings > Experimental (`widgetsEnabled` in `src/stores/app.ts`, kept on the device across logouts). While it is off, or while `*` below is in effect, the app shows nothing of My Apps (`enabled` in `src/stores/my-apps.ts`), and the footer button opens the Mini Apps catalog.

The PostHog flag `mini-app-widgets` can block the widgets of chosen sites, or turn My Apps and its widgets off for everyone (`src/stores/feature-flags.ts`). A blocked site's cards in My Apps read "Not available" and stop contacting the site, and the Mini App can no longer add widgets or send them new content. Users can still remove the cards.

Set the flag up once: enabled for 100% of users, with the JSON payload `{"blockedOrigins": []}`. A bare list such as `["*"]` is read as that list too. Each entry in `blockedOrigins` is one of:

| Entry | Blocks |
|---|---|
| `https://evil.example` | That origin only: same scheme, host and port, also written with a trailing dot (`https://evil.example.`). Not `http://evil.example`, `https://evil.example:8443` or `https://app.evil.example`. A path is ignored, so `https://name.github.io` blocks every Pages site of that user. |
| `*.evil.example` | `evil.example` and every subdomain, on any scheme and port, also written with a trailing dot. A host name only: no scheme, port or path, and international names in their `xn--` form. |
| `*` | Every site, as the emergency switch: widgets and My Apps are off for everyone, exactly as when a user turns them off. No new refresh or download starts: one already under way finishes and its answer is dropped. Mini Apps' calls reject with `WIDGETS_DISABLED`, except the clears and `remove`. Nothing is deleted: users get My Apps and their widgets back once it is lifted. The Experimental toggle stays visible but disabled, with "My Apps is paused for now." |

Case does not matter.

What is easy to get wrong:

- **Lift a block by publishing the list without that entry, or `{"blockedOrigins": []}`.** `{"blockedOrigins": ["*"]}` is lifted the same way, with `{"blockedOrigins": []}`. Phones save the last list they received and keep it offline and across restarts. Turning the flag off, deleting it or rolling it out to less than 100% lifts nothing: a phone that gets no list keeps its saved one.
- **One bad entry makes phones ignore the whole new list.** They keep the previous list and log "The blocked widget origins hold an invalid entry; keeping the last list", once for each such list after each start of the app, in the phone's own log only: nothing reaches PostHog. A typo in a new block therefore blocks nothing new.
- **Check every change on a test device.** Keep a widget of the site in My Apps, publish, reopen the app, open My Apps, and see the card change within 30 s.

PostHog's SDK fetches the flags at a cold start. The app fetches them again at each resume (also one that reloads the app after 2 minutes in the background, but not one before the app first reached the Nimiq network), every 15 minutes while a My Apps page with a widget is on screen, and, when My Apps holds a widget, at a pull to refresh on Home once the last fetch is 15 minutes old. A fetch finishes in the background, so the app reads the list right after it (at a cold start, as it starts) and again 5 s and 30 s later. A Mini App's request to add a widget reads the list too, as last fetched. A change therefore reaches a phone:

- within about 30 s of its next cold start or resume;
- within about 15 minutes while a My Apps page with a widget stays on screen, or, when My Apps holds a widget, at a pull to refresh on Home once the last fetch is 15 minutes old;
- otherwise only at its next cold start or resume. That is always so while widgets are turned off, `*` is in effect or My Apps holds no widget: lifting `{"blockedOrigins": ["*"]}` reaches each phone only as it next starts or resumes;
- never if it cannot reach PostHog, for example behind a DNS or ad blocker. It keeps its saved list, and a fresh install that never reached PostHog blocks nothing.

The flag stops sites, and with `*` Nimiq Pay's own widget code too, but no fault elsewhere in Nimiq Pay. To stop a bad bundle from reaching more phones, set `enabled: false` in R2's `channels/production.json` (see [Recovery](../README.md#recovery)). Bundles already downloaded or installed stay.

## What works in a build from source

The service endpoints are part of the source, so a build from source can sync, pay through the cosigner, show prices and swap without private configuration. Some parts need values that only maintainers have:

- live chat needs `VITE_WALKIE_TALKIE_URL` and `VITE_WALKIE_TALKIE_API_KEY`
- EVM chains other than Polygon need their `VITE_*_RPC_URL` for Mini Apps
- OTA publishing and store releases need Nimiq's signing keys and store accounts
- push notifications need your own Firebase project for your app ID

See `.env.example` for all build variables.
