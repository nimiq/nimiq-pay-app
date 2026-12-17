# Mini App widgets

A widget is a card that a Mini App puts in My Apps, the pages one swipe from Nimiq Pay's Home screen. You describe what it shows (a label, a value, a chart); Nimiq Pay draws it. No code of yours runs there.

This page is the reference for Mini App authors. The code is the authority if the two disagree: the parser is `src/lib/mini-app-widgets.ts`.

## 1. What a widget is

- Nimiq Pay draws every widget itself, so it always looks like Nimiq Pay and can be restyled in one place. You send meaning (text, numbers, a tone) and, if you like, a background image, never layout, colours or fonts.
- The user picks the shape of each widget in My Apps: how many of its four columns and how many rows it takes, from `2x1` to `4x4`. You list the shapes your widget supports; the first one is its default shape.
- The card header belongs to Nimiq Pay: your Mini App's icon and, except on `3x1` and `4x1`, its name, which is the catalog name when the widget's folder equals the catalog entry's URL, otherwise the name your widget file declares (see `name` below), otherwise the host and folder (`name.github.io/my-app`). So does the card of actions (Share, Widgets, Remove) that opens when the user holds the card, or presses its "⋯" button that shows on keyboard focus; that card's ⓘ opens the widget's menu, which always shows the address. A widget has no buttons or inputs: tapping the card, or a row with its own `path`, opens your Mini App.
- Each Nimiq Pay account keeps its own widgets on the device. After logging out and back in, the user finds the widgets they had, in the same order and shapes, but at rest: what your Mini App sent and the token are gone with the logout, a widget that had a token shows "Open to reconnect" until your Mini App sends a state or a token or clears it, and one your server ended with 410 stays ended. Another account on the same device starts without them.
- A Mini App only runs while it is open, so a widget changes in three ways: your Mini App sends a new state while it is open, Nimiq Pay follows scheduled and on-chain triggers you described earlier, or Nimiq Pay polls a URL on your server (section 5).

## 2. The widget file

Serve a `nimiq-pay-widgets.json` file next to your Mini App. Nimiq Pay asks for it as `nimiq-pay-widgets.json?nimiqPayWidgets=1`, the widget format it reads (section 7); a static file can ignore the query. It lists up to 6 widgets (an empty list is valid, see below) and is at most 32 KB; Nimiq Pay stops the download there, as it does for images. The file and images may be served compressed in any encoding the web view decodes, and the limits count the bytes as decoded. Nimiq Pay gives the request 15 seconds. The file must not redirect, not even within your own origin.

**CORS.** Nimiq Pay fetches the widget file, images and refresh answers from its web view, without cookies, and refuses any redirect. Send `Access-Control-Allow-Origin` (`*` works) on every answer, errors such as a 404 included. Without it Nimiq Pay cannot read the answer, whatever its status, and counts it as a network error. The widget file and images are asked for with only an `Accept` header, so no preflight comes first. A token or the user's addresses add one: see `sendToken` below and section 5. Your widgets' icon loads without cookies too: your logo in the Nimiq Mini Apps catalog when the widget's folder is your catalog entry's URL. A widget in another folder of a catalog site shows the site's `/favicon.ico`. A site without a catalog logo shows the icon it declares (`apple-touch-icon`, then the largest `<link rel="icon">`, then `/favicon.ico`). Send the header on it as well, on every answer and not only when the request carries an `Origin` (or add `Vary: Origin`), or your widgets show a generic globe.

**Where it may live.** Prefer your Mini App's own folder. Nimiq Pay reads the path of the first page your Mini App loads on the origin it was opened at as a folder (a launch redirected to another origin, `www.` included, gets no `window.nimiqPay` there), then tries its two nearest parent folders, then the site root, and the first valid file wins. For example `/a/b/c/d` tries `/a/b/c/d/`, `/a/b/c/`, `/a/b/` and `/` (the deeper parents are skipped), and `/my-app/index.html` tries `/my-app/index.html/`, `/my-app/` and `/`. A network error, a timeout, a 5xx answer or a 429 stops the search, so a parent folder's file is never taken for your Mini App when your own folder could not be reached. A 404 without `Access-Control-Allow-Origin` (see CORS above) counts as a network error, so in a nearer folder it stops the search before it reaches your file: send the header for every path that ends in `/nimiq-pay-widgets.json`, not only where your file is. Anything else that gives no valid file moves the search up a folder: any other answer than 200 (a 404, for example), a file over 32 KB, a redirect, a body that is not JSON, or an invalid file. The folder where the file was found is the widget's *scope*. Scope keeps the widgets of two Mini Apps on one origin apart, but they share the origin's limits and budgets (section 6) and its clears (section 4), and scope doesn't protect them from each other: a page in one folder can act for another folder's widgets, as pages of one origin can already script each other and read each other's storage. Put Mini Apps that must not trust each other on different origins.

**Relative URLs** in the file (for example `"path": "./"`) resolve against the folder where the file was found. `path` and `refresh.url` may point anywhere on your site's origin and never off it. Everything must be https on a public domain name. For testing, a development build of Nimiq Pay, or any build with "Allow local Mini Apps" on in its dev menu, also accepts `localhost`, `.local` hosts and private IPv4 addresses, over plain http too; outside a development build, Android loads widgets over plain http only from `localhost` (section 9).

**Keep each `path` (also on a row) in the widget's folder or at most two levels below it.** A tap opens your Mini App at that page, and the folder search above starts from it: for a widget in `/my-app/`, `/my-app/orders/12` still finds `/my-app/nimiq-pay-widgets.json`, but `/my-app/orders/12/receipt` does not, so the Mini App opened from the widget could not update it.

**Fields.**

| Field | Meaning |
| --- | --- |
| `v` | `1`, the format this page describes (section 7). |
| `name` | Optional. Your Mini App's name, shown on your widgets instead of your site's address; the address stays in each widget's menu. At most 24 characters (longer text is cut, an emoji counts once), not translated. A widget whose folder is your catalog entry's URL shows the catalog name instead. Once a widget is in My Apps, a new name needs the user's approval (see below). Like every text, a `name` that is not a non-empty string makes the file invalid. |
| `widgets[].id` | Lower-case letters, digits and dashes, not starting with a dash, at most 32 characters, unique in the file. |
| `widgets[].name` | Shown in the Widgets sheet (the user holds your app in My Apps and taps Widgets), the consent sheet and the widget's menu. At most 32 characters (longer text is cut). |
| `widgets[].description` | Optional, at most 120 characters. Shown in the Widgets sheet, never in the consent sheet. |
| `widgets[].sizes` | Non-empty list of shapes, each written `<columns>x<rows>` of My Apps' four-column grid: `2x1`, `3x1`, `4x1`, `2x2`, `3x2`, `4x2`, `2x3`, `4x3`, `2x4`, `4x4`. The first is the default shape (see below). A Nimiq Pay that doesn't know a shape drops it, so its default is the first shape it knows, and leaves out a widget with no shape it knows (section 3). List only the shapes you designed for: section 3 shows what each one draws. |
| `widgets[].content` | The widget's *resting state*: what it shows when nothing else was sent, and its preview in the Widgets sheet (section 3). |
| `widgets[].demo` | Optional. What previews show instead of the resting state, so people see the widget at its best before adding it: in the Widgets sheet, and while the user drags your app icon's corner. A widget's card in My Apps never shows it. See below. |
| `widgets[].images` | Optional images a background can use by key (see below). |
| `widgets[].permissions` | Optional list of what the widget asks to send with its refreshes. Today only `"addresses"`; others are dropped. See below. |
| `widgets[].refresh` | Optional `{ "url", "every" }` so the resting state updates from your server (section 5). |
| `widgets[].translations` | Optional, keyed by lower-case two-letter language (`"es"`); other keys, such as `"pt-BR"` or `"ES"`, are ignored. Each entry may repeat `name`, `description`, `content` and `demo`. Nimiq Pay picks the user's language and falls back to the top-level fields. |

**The default widget and the default shape.** The first widget in `widgets` is your Mini App's default widget: the one your app's icon in My Apps turns into when the user drags its corner. The first shape in a widget's `sizes` is its default shape: the widget takes it when your Mini App adds it, or else the largest shape it offers that fits the page. A user who drags the icon's corner, or adds the widget in the Widgets sheet, can pick any shape you list. So put first the widget, and the shape, that you most want people to see.

Nimiq Pay's languages today are `en`, `de`, `es`, `fr` and `pt`, so only these translation keys are shown; a later Nimiq Pay may add more. Live states you send are not translated by this field: send them in your current language. Refresh URLs get the user's language as `lang`, today one of those five.

**The demo.** A resting state often says little ("No active swap"). A `demo` shows the widget in use. It has the same fields and rules as `content`, and an invalid one makes the file invalid. It is only a picture of the widget: a widget that is added starts on its resting state, and triggers, an expiry or a refresh in a demo are dropped. Make sure the shapes you list show what you want to show off. A countdown is written as seconds, because a time in a file would go stale, and it holds still in the previews; `until` and `untilNimiqHeight` are refused here:

```json
"demo": {
  "label": "Waiting for ETH",
  "value": { "amount": "0.05", "currency": "ETH" },
  "info": "for 1,234 NIM",
  "tone": "attention",
  "progress": 0.1,
  "countdown": { "label": "Deposit window", "in": 1740 }
}
```

**Backgrounds.** `content.background`, also in states and demos, is `{ "image": "<key>" }` or `{ "chart": … }` (a chart as in `content.chart`); a state can also carry the image itself. Screen readers skip it, so it must not carry anything the text doesn't say. Images sit under a white scrim of 85%, charts are drawn faintly in the text colour. An image is scaled to cover the whole card and centred, and what doesn't fit the card's shape is cut off (as CSS `object-fit: cover` does). A card has the shape the user picked, on a grid whose cells are a little taller than they are wide: a `4x1` card is about three and a half times as wide as it is tall, a `2x2` one a little taller than it is wide, and a `2x4` one about two and a half times as tall as it is wide. Keep what matters in the middle of the image. Declare images in the widget, each under a key that follows the rules of a widget id (lower-case letters, digits and dashes, not starting with a dash, at most 32 characters):

```json
"images": { "hero": { "url": "art/hero.webp", "sha256": "<64 hex characters>" } }
```

Any other key in `images`, or a `background.image` text that breaks these rules, makes the whole file invalid (in a state, the state is refused). `sha256` is the SHA-256 of the image file, in hex (`shasum -a 256 art/hero.webp`). At most 8 per widget, each a PNG, JPEG or WebP (checked from its bytes; no SVG or GIF) of at most 1 MB (Nimiq Pay stops the download there, and gives each image 60 seconds to download and up to 60 more to decode) and 1024 × 1024 pixels, on your own origin. Like the widget file, images need the CORS header above and must not redirect. A state you push, a refresh answer and their `next` states can carry an image instead of a key, for example one for this user, at most 4 such image objects in a state and its later states together, told apart by their hash (keys of the file's images don't count). The widget file takes keys only.

```js
background: { image: { url: '/w/7f3c9a.png', sha256: '<64 hex characters>' } }
```

- **You change images whenever you want, and nobody approves them.** The images of a state, its later states' included, are downloaded when it arrives, or as soon as no Mini App is open if one is, so a trigger switches without waiting for the network. An image changed in the file is found when Nimiq Pay re-reads it (see below), without your Mini App being opened.
- **The hash is what identifies an image on your site.** A new image needs a new hash; a new URL with the same hash is not downloaded again while a widget uses it. Put the image online before the file or state that names it.
- **While an image is not ready, the card keeps the one it showed before**, or stays plain if it had none or your Mini App cleared the widget (section 4). Content without a background, or with a key the widget doesn't have, is plain at once. An image the device cannot load is a failed download; one that still fails to draw leaves the card plain.
- **A failed download is retried** after 5 minutes, then 10, 20 and so on up to every 6 hours, also when the image did not match its hash or its answer had no `Access-Control-Allow-Origin` (see CORS above). `Retry-After` on an image is honoured, up to 24 hours, if the answer exposes it with `Access-Control-Expose-Headers: Retry-After`. The images of your widgets in My Apps share your site's budget (section 6), in which every attempt counts; at most 3 of them download at once (6 across all sites), and what cards show is downloaded first. Previews in the Widgets sheet download outside the budget, up to 6 at once.
- Nimiq Pay checks each image against its hash and keeps it in its encrypted database while a widget uses it; it never loads one from your site to draw it. Image and widget file requests never carry the user's addresses or any cookie, and none they answer is kept. The Widgets sheet downloads what its previews draw without storing it; a widget the user adds from there keeps the preview's copy.
- **An image meant for one user: send the token with it.** Add `sendToken: true` to the image, in the file or in a state, and Nimiq Pay fetches it with the token that widget got from `setToken`, as `Authorization: Bearer <token>`; without that field an image request never carries a token. The token makes the browser send a preflight first: answer the `OPTIONS` request with a 2xx status, `Access-Control-Allow-Origin: *` and `Access-Control-Allow-Headers: Authorization`. Until the widget has a token, while its refreshes are paused by a 401 or 403, or while your server asked them to wait with `Retry-After`, nothing is requested and the card keeps the image it had (never one of an earlier token); after a 410 nothing is requested and the card shows "No longer available" without an image. Like every image, it is fetched once no Mini App is open, so of the states and tokens you send while yours is open only the last ones count; use a token that is still valid after your Mini App closes. After a 401 or 403 a different token doesn't wait for the back-off; after any other failure it does. A 401 or 403 on an image is a failed download and doesn't pause refreshes, so a widget without a refresh doesn't show "Open to reconnect" for it. Previews in the Widgets sheet leave these images out, as there is no token before a widget is added. Answer every per-user image with `Cache-Control: no-store`, with a token or without, so no cache on the way keeps it for someone else; without a token, also give it a URL nobody can guess.

```js
background: { image: { url: '/w/order.png', sha256: '<64 hex characters>', sendToken: true } }
```

- **These images go with their token**, as does everything else linked to it (see `setToken` in section 4). A different token downloads them again, and the card has no such image until then.

**Permissions.** With `"permissions": ["addresses"]`, the user's addresses (what `listAccounts` and `eth_requestAccounts` would give you, read at each request) go out with each refresh in a `Nimiq-Pay-Addresses` header once the user has granted it. Nimiq Pay asks when the widget is added; saying no adds nothing. Adding the permission to a file later grants nothing: the widget's menu offers it, and Nimiq Pay also asks when your Mini App calls `add` for that widget. Nothing is sent until the user allows it. The user can stop sharing from the widget's menu, and removing the widget ends it. Once stopped, the menu offers to share again, but neither the menu's updates nor your `add` call ask about it. Your endpoint must answer the CORS preflight with a 2xx status and `Access-Control-Allow-Headers: Nimiq-Pay-Addresses` (section 5). Without a grant, the widget works as usual without the header.

The header joins the addresses with a comma and a space: the Nimiq addresses in the order and spaced form `listAccounts` gives (`NQ07 0000 …`), then, if the wallet has one, the EVM address `eth_requestAccounts` gives, last (compare it without regard to case). It is a claim, not proof of ownership: anyone can send any header to your server. Show only what is public or harmless for an address, or combine it with a token your Mini App set (section 4).

**Re-reading and withdrawal.**

- Nimiq Pay reads the file on your Mini App's first widget call that needs it (the clears and `remove` don't), or when the user holds your app in My Apps, not when your Mini App opens, and keeps the result until Nimiq Pay is restarted or re-checks that folder. After a search that stopped (a network error, a missing CORS header included, a timeout, a 5xx or a 429), it asks again on your Mini App's next widget call. For widgets that are already in My Apps it re-checks the file, once for all of a folder's widgets, while My Apps is on screen once the last check is an hour old, and on pull to refresh once it is a minute old.
- An edit to the file therefore reaches a widget in My Apps up to an hour later, or when the user next looks at My Apps if that is later, or at once when they pull to refresh, not when they reopen the Mini App. To see an edit at once while testing, pull to refresh; with none of that folder's widgets in My Apps, or after `add` or `update` found no valid file, restart Nimiq Pay instead. `add` and the Widgets sheet use the re-checked file too; a widget added from a copy read over an hour ago is re-checked at the next check, which runs while My Apps is on screen.
- **A new `name` waits for approval.** Once the re-check finds it, all your widgets in that folder keep the name the user approved until they accept the new one from a widget's menu, or your Mini App calls `add` for a widget in My Apps, which asks them once while the Mini App stays open. Dropping `name`, or setting it to your address, applies at once, since that only shows your address. Everything else in the file, images included, applies with the re-check; only a new permission also waits (see above).
- A widget is removed from My Apps only when a valid file no longer declares it, or no longer lists a shape that fits: when the file drops the shape a widget has, the widget takes the largest shape you still list that fits in its place, and is removed if none does. One left with no shape this Nimiq Pay knows is kept as last read (section 7). An empty list, `{ "v": 1, "widgets": [] }`, withdraws every widget of that folder; `add` then rejects with `NO_SUCH_WIDGET`.
- A missing or broken file (404, invalid, a network or server error) keeps the widgets in My Apps as they are.
- **Do not move the file to another folder** once users have added widgets: those widgets stay tied to the old folder, so your Mini App can no longer update them or give them a token. It can still clear and remove them, as those go by your site. Adding the widget again adds a second widget from the new folder, and the old one stays.

A widget file for a swap Mini App served at the site root:

```json
{
  "v": 1,
  "widgets": [{
    "id": "swap",
    "name": "Swap status",
    "description": "Follows your current swap, or starts a new one.",
    "sizes": ["4x1", "2x2", "4x3"],
    "content": { "label": "No active swap", "value": { "text": "Start a swap" }, "info": "From any coin", "path": "./" }
  }]
}
```

A Mini App hosted on GitHub Pages in a project folder, `https://name.github.io/my-app/`. Put the file at `https://name.github.io/my-app/nimiq-pay-widgets.json`; the relative `path` below opens `https://name.github.io/my-app/?tab=rewards` (fragments are kept, so a hash-routed Mini App can write `"./#/rewards"`):

```json
{
  "v": 1,
  "widgets": [{
    "id": "rewards",
    "name": "Rewards",
    "sizes": ["2x2", "4x1"],
    "content": { "label": "Rewards", "value": { "text": "Open to collect" }, "path": "./?tab=rewards" }
  }]
}
```

If the file is at `https://name.github.io/nimiq-pay-widgets.json` instead (the site root), every Mini App on `name.github.io` that has no file of its own in a nearer folder would find it.

## 3. Content

Content describes meaning. Every text is trimmed, cut to its cap counted in whole characters (an emoji counts once), and stripped of control, line-separator and bidirectional-control characters. Text that is too long is cut, not refused. A character built from more than 12 code points or 6 combining marks ends the text at that point. A text that is empty (or only invisible characters) after this is refused.

```ts
interface WidgetContent {
  label?: string // small heading, at most 24 characters
  value: WidgetValue // the big line
  info?: string // the line under the value, at most 40 characters
  tone?: 'neutral' | 'positive' | 'attention' | 'negative' // default 'neutral'
  progress?: number // 0 to 1, a progress bar; a number outside is clamped
  countdown?: { label: string, until: number } // a time in ms, in states only; see the rules below
    | { label: string, untilNimiqHeight: number } // a Nimiq block height (one block per second)
  rows?: { label: string, value: WidgetValue, path?: string }[] // at most 3, as many as fit the shape
  chart?: { kind: 'line' | 'bars', points: number[] } // 2 to 48 points
  background?: { image: string } // a key of the widget's images (section 2)
    | { image: { url: string, sha256: string, sendToken?: boolean } } // the image itself, in states only
    | { chart: { kind: 'line' | 'bars', points: number[] } } // drawn faintly behind the text
  path?: string // where a tap opens the Mini App
}

type WidgetValue
  = | { text: string } // at most 28 characters
    | { amount: string, currency: string } // "0.05" + "ETH", shown in the user's language ("0,05 ETH"); ISO 4217 codes (EUR, USD) format as money
```

**How amounts are shown.** An `amount` whose `currency` is an ISO 4217 code is formatted as money in the user's language and rounded to that currency's usual decimals (`€5.00`, `¥1,235`); a non-zero amount below its smallest unit keeps up to three significant digits instead of showing as zero (`€0.00421`). A web view without `Intl.supportedValuesOf` formats only USD, EUR, CRC and GMD as money. Any other code, such as NIM, ETH or USDT, follows the number, rounded half up to at most 2 decimals from 1,000, 4 from 1 and 8 below 1 (18 below 0.00000001), without trailing zeros, with the user's decimal separator and, from 10,000, a thin space between thousands (`12 345.68 USDT`, `1234.57 NIM`, `0.12345679 ETH`). An amount too long for its card is shown smaller, and as a last resort cut with an ellipsis.

**What each shape shows.** Every card shows the tone as a dot before the label, or before the value without a label (a neutral tone shows no dot).

| Shape | Shows |
| --- | --- |
| `2x1` | Your Mini App's icon and name, the label and the value. |
| `3x1` | Your icon, larger and without the name, then the label, the value and info. |
| `4x1` | As `3x1`, plus on the right the countdown and a small chart, or the progress bar when there is no chart. |
| `2x2` | Your icon and name, the chart, the label and the value, then the progress bar, or info when there is no progress. |
| `2x3`, `2x4` | Your icon and name, the label and the value, the progress bar or else info, then the chart and the rows that fit. |
| `3x2`, `4x2`, `4x3`, `4x4` | Your icon and name with info on the right, the label, a larger value, the progress bar, then the chart and the rows that fit. The countdown shows beside the value. |

The countdown shows on `4x1` and on cards at least three columns wide and two rows high; two-column cards and `3x1` have no room for it. A countdown that has run out is not drawn, and one to a block height shows once Nimiq Pay knows the current height. How many rows fit depends on the shape and the screen's height. With a chart, a card keeps room for it and shows at most as many rows as it is grid rows tall, less one: at a common phone height, `4x2` shows the chart alone (reaching the card's edges), `4x3` the chart and 2 rows, `4x4` the chart and 3. Without a chart, `4x2` shows 1 or 2 rows, depending on the screen, and `2x3` and taller show all 3. Each row can link with its own `path`. "Open to reconnect" and "Not updated since 14:05" take the place of info, or of the progress bar where that stands in for info, and of the label on `2x1`.

**How much text a card shows.** The lengths in section 6 are what the parser keeps, not what a card shows: text longer than its line ends in an ellipsis. Measured in Nimiq Pay's font on a 360 dp wide screen, a common phone width, with ordinary English text (wide letters fit fewer):

| Part | Cards two columns wide | Cards three and four columns wide |
| --- | --- | --- |
| Label, info | one line of about 18 characters, about 16 for a label next to the tone's dot | one line; four columns hold the whole label. On cards two or more rows high, info sits in the header beside your name and gets at most 60% of that line: about 25 characters on four columns, about 18 on `3x2`. Three columns and the icon of `3x1` and `4x1` leave less room |
| Text value | two lines of about 12 characters on `2x2`, one line elsewhere | one line of about 24 characters on four columns, fewer on three, beside the icon of `3x1` and `4x1` or next to a countdown |
| Amount | sized for a 320 dp screen: full size up to about 8 characters with its currency, then smaller sizes, the smallest holding about 14; on `2x2` the currency moves to a second line instead. Fewer next to the tone's dot. `2x1` starts a size smaller | on `3x1`, up to about 10 characters at full size; on `4x1`, about 17, or 7 when a countdown, chart or progress bar takes the card's right side; on `3x2`, a size larger, up to about 12 characters at full size and 5 beside a countdown; on four columns, a size larger, up to about 17 characters at full size and 8 beside a countdown |

An amount's number is never broken across lines. On `2x2` the currency can move to a second line; on every other shape the amount keeps to one line. An amount that fits one of the sizes at 320 dp shows whole, except that a currency of unusually wide letters (such as `MOODENG`) can end in an ellipsis. An amount too long for even the smallest size is cut, and the number gives way first: it ends in an ellipsis but keeps at least its first three characters, and only then is the currency cut too, with its own ellipsis. On `2x2` the number has the first line to itself and the currency the second, and each ends in an ellipsis only where it is longer than its line. A wider screen shows more of a cut amount. A money symbol is part of the number, so where the user's language writes it after the amount (`1.234,56 €`) it goes with the number's ellipsis. For the other parts, a 320 dp screen shows about a sixth less, a 411 dp one about a fifth more. Put what matters first in each text, and check your strings in every shape your widget offers. The examples on this page fit a `2x2` card at 360 dp.

**Rules the parser enforces.**

- A value, countdown, background or trigger that carries two kinds at once (for example `text` and `amount`) is refused.
- `amount` matches `^\d{1,18}(\.\d{1,18})?$`; `currency` matches `^[A-Z0-9]{2,8}$`.
- Chart points are finite numbers within plus or minus 1e15.
- Nimiq addresses must have a valid checksum. Transaction hashes are 64 hex digits (Nimiq) or `0x` plus 64 (Polygon).
- A `path` (also on a row) that is not a string refuses the state. A `path` that leaves your site's origin (its scheme included), carries a user name or password, or does not parse is dropped: a tap on the card then opens the widget's folder, and a tap on that row what the card opens.
- Times (`until`, `at`, `since`, `expiresAt`) must be within 30 days of now.
- The widget file's content, and its translations, cannot count down to a fixed time: `until` is refused there, as the file would be refused once that time is more than 30 days away. Count down to `untilNimiqHeight`, or send the time in a state.
- A `countdown` with `until` makes Nimiq Pay refresh once when it reaches 0, but only for a state that has a `refresh`. A countdown with `untilNimiqHeight` does not.
- A `path` keeps its URL fragment (`#...`), so a hash-routed Mini App opens at the right route; only the fragment of `refresh.url` is dropped. Relative URLs in states you push and in refresh answers resolve against the folder where the file was found.

**What Nimiq Pay doesn't know yet.** A later Nimiq Pay may add values, and an older one still reads your file. So, in files, pushed states and refresh answers alike, a value this Nimiq Pay doesn't know is left out where nothing is lost:

- a shape it doesn't know is dropped; a widget with no shape it knows is left out of the file, and the rest of the file stays valid;
- a tone it doesn't know is `neutral`;
- a chart kind it doesn't know means no chart, and a background kind it doesn't know means no background;
- a translation key that isn't a lower-case two-letter code is dropped;
- unknown fields are ignored, and unknown permissions dropped.

Still refused: a `v` other than `1`, a trigger, value or countdown kind it doesn't know, a transaction `status` other than `confirmed` or `failed`, and a known field of the wrong type or shape (a shape or tone that is not a string, for example).

## 4. `window.nimiqPay.widgets`

Nimiq Pay injects this object into your Mini App's top frame (frames your page embeds do not get it). Versions of Nimiq Pay without widgets do not have it, so check first. Having it does not prove your widgets can be added: widgets can be turned off (below), and while Nimiq blocks your site's widgets (section 5), `add` rejects with `WIDGETS_BLOCKED`, `update` and `setToken` answer `false` and `list` answers `[]`; only the two calls that clear, and `remove`, work. Handle a failed `add` too.

**Turned off by default.** My Apps and its widgets are off until the user turns on "My Apps" in Nimiq Pay's Settings, under Experimental, and Nimiq can turn widgets off for everyone. While they are off, no widget is shown, and `add`, `list`, `update(id, state)` and `setToken(id, token)` reject with `WIDGETS_DISABLED`, without asking the user or contacting your site. `update(id, null)`, `setToken(id, null)` and `remove(id)` still apply, so a sign-out still clears what is stored. The user's widgets stay stored, hidden, and come back when widgets are on again. Nimiq Pay tells your Mini App nothing when the setting changes: try again the next time it opens.

```js
if (window.nimiqPay?.widgets) {
  // offer an "Add to My Apps" button
}
```

| Call | Does |
| --- | --- |
| `add(id)` | Asks the user (a native sheet: "Add Swap status to My Apps?"). Resolves `true` if the widget is in My Apps afterwards, at its default shape (section 2), `false` if the user said no. Rejects when the file cannot be read or declares no such widget, when your site already has 6 widgets in My Apps (all its Mini Apps together), or when My Apps already holds 10 (see "When a call fails" below). |
| `update(id, state)` | Replaces the widget's state. No prompt, and only for a widget already in My Apps. Resolves `true` when applied, `false` when it was not (not in My Apps, Nimiq blocks the widget, or the widget file could not be found). Rejects with `INVALID_STATE` when the state is missing or not an object, or is invalid once the widget file was found, its message naming the field (`Invalid widget state: <field>: <problem>`); the widget keeps its last good state. `update(id)` without a state clears nothing. |
| `update(id, null)` | Clears the widget back to its resting state and keeps its token (see "Clearing a widget" below). |
| `setToken(id, token)` | Stores a token for this widget, sent as `Authorization: Bearer <token>` with its refreshes and with its images marked `sendToken`, and resumes refreshes paused by a 401 or 403. 1 to 2048 visible ASCII characters (`!` to `~`, so no spaces), or it rejects with `INVALID_TOKEN` and stores nothing; `null` clears the widget and its token. A different token clears what was linked to the one before (both below the table). Resolves `true` once stored, `false` when not applied or not stored. Nothing reads it back. |
| `remove(id)` | Removes the widget from My Apps, as the clears go (below). Resolves `true` once its removal is stored. |
| `list()` | The ids of your Mini App's widgets that are in My Apps. Also `[]` when the widget file could not be found, so `[]` does not prove that none is there. |
| `version` | The widget format this Nimiq Pay reads, `1` here (section 7). |

**Clearing a widget.** Any widget can be cleared, whether you ever set a token or not:

- `setToken(id, null)` clears everything. Use it when someone signs out.
- `update(id, null)` clears the same but keeps the token, for "nothing to show right now". So it also keeps what your widget file shows with that token (its images with `sendToken`), and the next refresh can fill the card again for that account.

Either takes the state with its texts, rows and later states, the images it showed and any answer still under way off the card at once, also while your Mini App is open. The widget stays in My Apps as your widget file describes it, with that file's content and plain images, its shape and what the user allowed. Neither refreshes at once; a later refresh from your widget file still runs, with the user's addresses if they allowed that.

**For both, and for `remove(id)`, an id is per site:** every widget with that id on your origin is cleared or removed, whichever folder it was added from, so a moved Mini App or a page in another folder can still sign someone out. Mini Apps that share a site should not share widget ids.

All three work without a network or a widget file, while Nimiq blocks the widget or widgets are off, and when your Mini App closes right after the call. Until Nimiq Pay has read the widgets in My Apps, a moment after it starts, all three answer `false` and change nothing. Then all three answer `true` once the change is stored, also when none with that id is in My Apps, so you can clear every id of your file without `list()`. A cleared or removed widget's stored images are deleted right after, or when Nimiq Pay next starts.

```js
// On sign-out, before you open a popup or leave your site
const { widgets } = window.nimiqPay
const cleared = await Promise.all(['points', 'order'].map(id => widgets.setToken(id, null).catch(() => false)))
if (cleared.includes(false)) {
  // try again, and don't push anyone else's state before every answer is true
}
```

All three reject with `WIDGETS_UNAVAILABLE_HERE` where requests are refused (end of this section), changing nothing. All three also answer `false` when the change could not be stored, and the clears when the stored widgets could not be read; in that last case `remove(id)` rejects with `WIDGETS_UNAVAILABLE_HERE`.

**What goes with a token.** `setToken` with a different token clears as above what was linked to the one before: the state, its images and the images fetched with that token. A first token, or the same one again, clears nothing: what was pushed without a token stays until you clear it. So:

- Set the token, wait for `true`, then push the state. The other way round loses the state as soon as a token was set before.
- Keep the same token while it is valid. After a different one the card rests until your `update`, or until the refresh in your widget file answers (a new token makes it due at once). A `refresh` that was only in the pushed state is gone with it.

When your widget will appear under a name rather than your address (your `name`, or your catalog name), the sheet says that name. It tells the user that the widget shows what your site sends, may contact your site regularly and can be removed at any time. For a widget with the `addresses` permission it adds that the widget sends their addresses to your site with every refresh and cannot move funds; for any other widget, that it cannot see their balance or move funds. `add` asks the user once per widget while the Mini App stays open; concurrent calls share one sheet, and after a "no" it answers `false` straight away until the Mini App is closed. Nimiq Pay reads the widget file once per run of Nimiq Pay, again after a search that stopped, and when it re-checks a folder with widgets in My Apps (section 2).

A sheet replaces any sheet of your Mini App still on screen, which then answers as if declined, so ask for one thing at a time. Widget offers are the exception among themselves: a second `add` shows its sheet once the first is answered. Each sheet closes unanswered two minutes after the call that asked for it, time waiting included; an `add` whose sheet closed that way, or never showed, answers `false` but may ask again.

Only your page on the origin your Mini App was opened at reaches Nimiq Pay (on Android System WebView versions without web message listeners, frames inside it can too). While the in-app browser shows another origin, and after it comes back until your page has fired `load`, Nimiq Pay neither hears calls nor answers them, so a call made then rejects when the provider gives up after 155 seconds: a sign-out page you return to from another site should clear only after `load`. A clear accepted before your page left still lands. A popup's own calls are never answered. While a popup your page opened is open, your page's calls are refused: `add`, `update`, `setToken` and `remove` reject with `WIDGETS_UNAVAILABLE_HERE`, clears included, and `list` answers `[]`. `update`, `setToken` and `remove` apply in the order you made them.

**When a call fails.** A call rejects with a plain object, not an `Error`: `{ code, message, type }`. Branch on `type`, never on `message`: messages are for you to read, and can change. The one exception is the provider's own timeout: a call Nimiq Pay never answered (see above) rejects after 155 seconds with an `Error` that has neither `type` nor `code`. Both have a `message` to log.

```js
try {
  await window.nimiqPay.widgets.add('swap')
}
catch (error) {
  if (error.type === 'MY_APPS_FULL') {
    // tell the user to make room in My Apps
  }
}
```

| `type` | When |
| --- | --- |
| `WIDGETS_DISABLED` | widgets are off in this Nimiq Pay: the user has not turned them on, or Nimiq turned them off for everyone (see "Turned off by default" above) |
| `WIDGETS_UNAVAILABLE_HERE` | the page can't change widgets now (a popup it opened is open), or `add` and `remove` while Nimiq Pay can't read the widgets in My Apps: try again later |
| `NO_WIDGET_FILE` | no widget file was found for the page |
| `WIDGET_FILE_UNREACHABLE` | the widget file couldn't be fetched (network, CORS, server error), or Nimiq Pay is still starting: try again later |
| `INVALID_WIDGET_FILE` | a widget file was found but refused |
| `WIDGETS_BLOCKED` | Nimiq has blocked this site's widgets |
| `NO_SUCH_WIDGET` | the file declares no widget with that id |
| `MY_APPS_FULL` | My Apps already holds 10 widgets |
| `MINI_APP_LIMIT` | your site already has 6 widgets in My Apps, all its Mini Apps together |
| `INVALID_STATE` | the state is missing or invalid |
| `INVALID_TOKEN` | the token isn't null or a valid token |
| `INVALID_REQUEST` | the id isn't a widget id |

A failure inside Nimiq Pay itself rejects with `INTERNAL_ERROR`.

## 5. Keeping a widget current

```ts
interface WidgetState {
  content: WidgetContent
  expiresAt?: number // back to the resting state after this time (ms)
  next?: { on: Trigger, state: WidgetState | null }[] // changes Nimiq Pay applies by itself
  refresh?: { url: string, every: number } // for Mini Apps with a server
}

type Trigger
  = | { at: number } // a time (ms)
    | { nimiqTx: string, status: 'confirmed' | 'failed' } // a Nimiq transaction hash
    | { nimiqPayment: { to: string, minValue: number, since: number } } // `minValue` in luna, `since` in ms
    | { nimiqHeight: number } // a Nimiq block height
    | { polygonTx: string, status: 'confirmed' | 'failed' } // a Polygon transaction hash
```

**Path 1: while the Mini App is open.** Call `update` whenever your own state changes.

**Path 2: after it closes, without a server.** Nimiq Pay follows `next`. The first trigger that fires wins and its `state` replaces the current one (`null` returns to the resting state); that state may carry its own `next`. A `nimiqTx` is `confirmed` once it is included and executed successfully, and `failed` when it failed to execute, was invalidated or expired. A `polygonTx` is `confirmed` once it succeeded and is 10 blocks deep, and `failed` when it reverted. A `nimiqPayment` fires on one transaction to `to` that is executed successfully, has a value of at least `minValue` and a timestamp of `since` or later, found among the address's newest 25 transactions. `minValue` is a whole number of luna (100000 luna are 1 NIM), the unit `sendBasicTransaction`'s `value` takes; a string, such as `"10.5"`, is refused. Split payments do not add up, and on a busy address an older payment can fall out of that window. Chain triggers use Nimiq Pay's own Nimiq client and Polygon connection, and nothing they look up goes back to your Mini App.

**Path 3: after it closes, with a server.** Nimiq Pay calls `refresh.url` again `every` seconds after each answer it accepts (clamped to 60 s through 24 h; a failed refresh is retried as described below), apart from the early refreshes: pull to refresh on Home, the first fetch as soon as My Apps shows after a widget with a resting-state `refresh` is added or the user logs back in, one fetch when it gets a new token, and one when an `until` countdown ends. The countdown's refresh and the one for a new token stay within your site's budget; pull to refresh and the first fetch do not wait for it, though they count. Pull to refresh and the countdown refresh still wait until a minute has passed since the last request or clear, and a countdown that ended before a clear brings no refresh. The answer is a state: JSON `null` returns the widget to its resting state, and an answer without `refresh` stops the polling. Nimiq Pay adds `lang`, `network` (`mainnet` or `testnet`) and `nimiqPayWidgets` (the widget format it reads, section 7) to the query, replacing any you wrote yourself, and keeps the rest of your query exactly as written. It sends no cookies, and only two headers of its own: `Authorization: Bearer <token>` once your Mini App set a token (section 4), and `Nimiq-Pay-Addresses` for a widget the user let share their addresses (section 2).

The refresh endpoint must:

- follow the CORS rule in section 2: an answer without the header looks like a network error, so the widget backs off and, after three failures, shows "Not updated since ...";
- answer HTTP 200 (204, 304 and a redirect count as failures);
- answer within 15 seconds and with at most 8 KB;
- be https on your site's origin, with no credentials in the URL; and
- identify what to show by something in the URL (for example `?id=XyZ`) or a token set with `setToken`, since there are no cookies. A token or the addresses header makes the browser send a CORS preflight first, so answer `OPTIONS` with a 2xx status (200 or 204), `Access-Control-Allow-Origin` and `Access-Control-Allow-Headers: Authorization, Nimiq-Pay-Addresses`. Any other status, a 404 or 405 for example, makes every request with a token or the addresses fail.

What an error answer does:

| Answer | What Nimiq Pay does |
| --- | --- |
| 401, 403 | For a widget with a token: keeps the content, adds "Open to reconnect", and pauses refreshes until your Mini App calls `setToken` or `update` (with a different token, push the state again: see section 4). Without a token: an ordinary failure, with the back-off below |
| 410 | Shows "No longer available", stops refreshing and lookups until your Mini App calls `setToken` or `update`. The user can remove it (hold the card, then Remove) |
| 200 that is not JSON, is over 8 KB or is not a valid state | A failure, with the back-off below; the card keeps its last state. Nothing tells your server why: to find out, push the same state with `update`, whose rejection names the field |
| 429, 503 and others | A failure, with the back-off below. With `Retry-After` (seconds or a date, at most a day counts, and `Access-Control-Expose-Headers: Retry-After` so that it can be read), the next try waits at least that long |

A minimal endpoint (Cloudflare Worker style). It answers the preflight that a token or the addresses header brings:

```js
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Nimiq-Pay-Addresses' }

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS')
      return new Response(null, { status: 204, headers: CORS })
    const url = new URL(request.url)
    const state = await stateFor(url.searchParams.get('id'), url.searchParams.get('lang'))
    return Response.json(state, {
      headers: { ...CORS, 'Cache-Control': 'no-store' },
    })
  },
}
```

All widgets of your site share one refresh budget (section 6), whichever Mini App they belong to, so more widgets do not buy more requests. A refresh over budget waits until the budget allows it. Each refresh is due up to 30 seconds after its interval, at random, so that devices do not all ask at once: `every: 60` uses up the hour's 30 refreshes within 30 to 45 minutes of My Apps on screen, and `every: 120` reaches the limit of 60 per 3 hours after a little over two hours. A refresh held back by the budget is not a failure, so the card keeps its last state without a note until the budget allows the next one: a card meant to stay current all day needs `every` of 480 s or more, and more if its users pull to refresh. Your first refresh after an add or after the user logs back in, and pull to refresh, do not wait, though they count. A failing refresh keeps the last state and is retried after twice its interval, then four times, doubling with each failure, but never more than 30 minutes after the failure, so a long interval is retried sooner than its interval while it fails. A `Retry-After` can push a retry later, up to a day. After three failures the card adds "Not updated since 14:05". Pull to refresh on Home refreshes widgets and re-checks their files right away, but each at most once a minute.

**Rules.**

- A fired trigger or a refresh answer replaces the whole state, including its own `next` and `refresh`.
- Triggers are evaluated in order and the first that fires wins. A trigger whose lookup cannot answer yet (no consensus right after Nimiq Pay starts, a lookup error or timeout) holds back every trigger after it until it can, so a deadline (`at`) never wins over a payment that could not be checked. A Nimiq transaction (`nimiqTx`) is different: while Nimiq Pay has consensus, any lookup failure counts as not confirmed yet, so a hash that was never sent does not hold back the triggers after it and a later `at` can fire. Only a lookup without consensus, or one that times out, holds them back. Give states with lookup triggers an `expiresAt`.
- A passed `expiresAt` returns the widget to its resting state and ends that state's triggers and refreshes.
- Nimiq Pay checks triggers and refreshes every 15 seconds, only while a My Apps page with a widget is on screen, with no Mini App and no sheet other than My Apps' own over it, and Nimiq Pay in the foreground, and once when the user pulls to refresh on Home; chain lookups at most every 30 seconds, at most 10 per check across all widgets. Checks rotate across widgets so each gets a turn, and a state with lookup triggers is checked only when all of its lookups fit in what is left.
- A lookup that fails never fires a trigger.
- Nimiq can block a site's widgets remotely, every Mini App's on it, if one misbehaves. They then show only "Not available", under a generic icon and the widget's host and folder or its catalog name, open nothing and make no requests, and SDK calls fail as section 4 describes until the block is lifted. Nimiq Pay keeps the last block it received, also offline and across restarts. The user can still remove them.
- Nimiq can also turn widgets off for everyone (section 4).

## 6. Limits and what is refused

| Limit | Value |
| --- | --- |
| Widgets in one file | 6 |
| Widgets in My Apps, all Mini Apps | 10 |
| Widgets in My Apps, one site (all its folders) | 6 |
| Label, value text, info, row label (longer text is cut, not refused; a card may show less, section 3) | 24, 28, 40, 20 characters |
| Countdown label | 24 characters |
| Mini App name, widget name, description | 24, 32, 120 characters |
| State size, widget file size | 8 KB, 32 KB |
| Token (`setToken`) | 1 to 2048 visible ASCII characters |
| Rows | 3 |
| Chart points | 2 to 48 |
| Triggers per state, depth of `next` | 8, 3 levels |
| Chain lookups per check, all widgets | 10 |
| Chain lookups per check, one site | 8 |
| Refreshes, one site (all its widgets) | 30 per hour, 60 per 3 hours, 180 per 24 hours |
| Images in a widget file | 8 per widget |
| Images a state carries, its later states' included | 4 different |
| One image | 1 MB (1,048,576 bytes), 1024 × 1024 pixels |
| Image downloads, one site (all its widgets) | 60 per hour, 120 per 24 hours |
| Refresh interval | 60 s to 24 h |
| Times | within 30 days of now |
| Network timeouts | Widget file and refresh: 15 s. Each image: 60 s to download, 60 s to decode |

A state that breaks a rule (a wrong type, two kinds in one value, too many rows, a bad `refresh.url`, a `path` that is not a string, an empty text) is refused whole and `update` rejects with `INVALID_STATE`, its message naming the field, so you can find the problem:

```text
Invalid widget state: state.refresh.url: must stay on https://swap.example, without credentials
Invalid widget state: state.content.value: expected only one of text, amount
Invalid widget state: state.content.rows: at most 3 rows
```

When the search (section 2) goes through all its folders without stopping and finds no valid file but an invalid one, `add` rejects with `INVALID_WIDGET_FILE` and a message that names the problem. An answer that is not JSON, a syntax error in your file included, counts as no file: with no invalid file in another folder, `add` rejects with `NO_WIDGET_FILE`, and its message says which folder's answer was not JSON.

## 7. Versions

Nimiq Pay updates do not reach every phone at once, so an older Nimiq Pay keeps reading your file and states long after a newer one ships.

- **Every widget file and refresh request says which format it reads.** Both are asked for with `nimiqPayWidgets=1` in the query, replacing any value your URL had, as `lang` and `network` are. It is a query parameter, not a header, so the plain requests stay free of a CORS preflight. Image requests carry no such parameter. A file or refresh request without it comes from a Nimiq Pay that reads version 1.
- **States you push carry no request, so check `window.nimiqPay.widgets.version`** (a number, `1` here) before you push a state that uses a later format.
- **Additions keep `v: 1`.** A later Nimiq Pay may add what an older one can drop or default (section 3 lists how): a new shape, tone, chart or background kind, a field, a translation key. Your file stays `v: 1`, and an older Nimiq Pay shows what it knows. Keep at least one shape an older Nimiq Pay knows in each widget: there, a widget with none is left out of the file, so it can't be added, and one already in My Apps stays as that Nimiq Pay last read it.
- **A change an older Nimiq Pay would misread bumps `v`.** Serve a file of that version, or a refresh answer that uses the change, only to requests whose `nimiqPayWidgets` is that version or higher; answer the others in the version they name.

## 8. Examples

**Swap status, with all three paths.** The widget file is the one in section 2. When a swap starts, the Mini App pushes its state; the deadline is a trigger, and a server answer keeps it current after the Mini App closes. Times must be within 30 days of now, so build them from the clock:

```js
const deadline = Date.now() + 30 * 60_000

await window.nimiqPay.widgets.update('swap', {
  content: {
    label: 'Waiting for ETH',
    value: { amount: '0.05', currency: 'ETH' },
    info: 'for 1,234 NIM',
    tone: 'attention',
    countdown: { label: 'Deposit by', until: deadline },
    path: '/?swap=XyZ',
  },
  next: [{
    on: { at: deadline },
    state: {
      content: { label: 'Expired', value: { amount: '0.05', currency: 'ETH' }, info: 'no deposit arrived' },
      expiresAt: deadline + 3_600_000,
    },
  }],
  refresh: { url: '/api/widget/swap?id=XyZ', every: 60 },
})
```

The `refresh` endpoint (section 5) answers the same shape of state for that swap, its countdown, `next` and `refresh` included, as each answer replaces the whole state. A final answer carries no `refresh`, which stops the polling:

```js
Response.json({
  content: { label: 'Done', value: { amount: '1234', currency: 'NIM' }, info: 'from 0.05 ETH', tone: 'positive', path: '/?swap=XyZ' },
  expiresAt: Date.now() + 3_600_000,
}, { headers: { 'Access-Control-Allow-Origin': '*' } })
```

## 9. Trying it

**A development build.** To test with your Mini App served from your own computer, run a development build of Nimiq Pay: the app served by its Vite dev server, with live reload. Such a build accepts `localhost`, `.local` hosts and private IPv4 addresses, over plain http too, such as `http://localhost:5174` or `http://192.168.1.20:5174`; any other build does with "Allow local Mini Apps" on (below). From a clone of this repository set up as its README describes (with submodules):

```sh
cp .env.example .env   # sets VITE_ENABLE_MINI_APPS=true; without it Nimiq Pay has no Mini Apps
pnpm install
pnpm dev:android       # or pnpm dev:ios; needs Android Studio or Xcode
```

My Apps and its widgets are off in every build until you turn on "My Apps" in Settings, under Experimental (section 4).

A build made with `vite build`, such as a debug build from Android Studio or Xcode, is not a development build. A development build runs on testnet unless you switch it in its dev menu (the floating button at the bottom right), so its refreshes carry `network=testnet` and its chain triggers look on testnet.

**Any build, with "Allow local Mini Apps".** Any Nimiq Pay, a store build included, accepts the same hosts while "Allow local Mini Apps" is on in its dev menu (where no floating button shows, open the menu and hold Settings for three seconds), for your Mini App and its widgets alike: the widget file, images, refresh URLs and the states your Mini App pushes may use http on that host. Other hosts need https on a public domain name (section 2), in a development build too. Outside a development build, Nimiq Pay's own page is https, and Android's web view blocks its plain http requests to any host but `localhost` as mixed content: your Mini App opens from `http://192.168.1.20:5174` or `http://my-mac.local:5174`, but its widgets don't load. Use `http://localhost` instead: run `adb reverse tcp:5174 tcp:5174` for an Android emulator or a phone on USB, or use the iOS Simulator, which reaches your computer as `localhost`. Or serve your widgets over https. Anyone on your network can tamper with plain http, so turn the setting off when you are done. While it is off, widgets from those hosts stay in My Apps as "Not available", contact nothing and open nothing, and `add` rejects with `NO_WIDGET_FILE`; they pick up where they left off once it is on again.

**The demo.** The demo Mini App in `mini-app-sdk/dapp` ships a widget (`lab`) in `public/nimiq-pay-widgets.json` and a Widgets tab. Start it with `pnpm install` and `pnpm dev` in that folder: it serves on port 5174 of every network address of your computer. Open it from the Mini Apps search: in a development build at your computer's network address (`http://192.168.1.20:5174/`), and in any build at `http://localhost:5174/`, after `adb reverse tcp:5174 tcp:5174` on an Android emulator or a phone on USB, or in the iOS Simulator. Its dev server sends `Access-Control-Allow-Origin` (`server.cors: true` in its `vite.config.ts`); any other host you serve it from must send the header too (section 2). `cors: true` opens the whole dev server to every site; a production host can limit the header to every path that ends in `/nimiq-pay-widgets.json` (404s and SPA fallback pages included), your images, your refresh answers and your icon. Then use the demo's Widgets tab: it adds the widget, pushes a scheduled state that turns green after two minutes, a bar chart, a chain trigger that sends 0.00001 NIM to yourself and watches that transaction (for up to 30 minutes), a button that calls `remove`, and a deliberately invalid state to see the error message. The chain trigger's button stays disabled until the demo's provider is ready.

The tab shows the result of every call in its status line. Remove a widget: hold the card, then Remove.
