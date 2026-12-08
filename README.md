# Is It TapeOut

**Is It TapeOut** is a scam checker for the TapeOut ecosystem. Send it a website, an X handle, or a contract address, and it tells you whether that thing is **Official**, a known **Community** project, or **unrelated**. It also raises a **Lookalike** warning when an unrelated name imitates an official one (`tapeout.com`, `tape0ut.net`, `@TapeOutWorId`).

It runs as one bot on X and one on Telegram. Both use the same registry and the same wording.

- X: [@IsItTapeOut](https://x.com/IsItTapeOut)
- Telegram: [t.me/IsItTapeOutBot](https://t.me/IsItTapeOutBot)

The code and workspace packages are named `tapeverify`. That is the project's earlier name.

> A reply from this bot is a lookup in a public list, not a guarantee. "Unrelated" means the name is not in the registry. It is not, by itself, a verdict that something is a scam. Always open the source link in the reply.

## Using it

### On X

Tag **@IsItTapeOut** in a post that contains the thing to check, or reply to a post with the link, handle, or contract in it and tag the bot:

```
@IsItTapeOut is tapeout.net legit?
@IsItTapeOut @SomeHandle
@IsItTapeOut 0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a
```

The bot answers only when it is mentioned. If the mention itself names something to check, that is what it checks. Otherwise it checks the post being replied to. Replies stay under 280 characters and cite their source as plain text with the dots broken (for example `x[.]com/...`), because X charges more for a post that contains a link. Authors that are new and empty (younger than 7 days and under 1 follower by default), muted authors, and repeat targets are skipped.

### On Telegram

Open [t.me/IsItTapeOutBot](https://t.me/IsItTapeOutBot), or add it to a group.

| Command | What it does |
| --- | --- |
| `/verify <thing>` (alias `/check`) | Checks a link, handle, contract, or `tape://` address. You can also reply to a message with `/verify`. |
| `/official` | Lists the official sources. |
| `/lang en` or `/lang zh` | Pins the reply language. A message with Chinese characters is answered in Simplified Chinese until a language is pinned. |
| `/autocheck on` / `off` (group admins) | In a group, the bot replies on its own only when a message contains an unrelated lookalike or a known scam. Off by default. Needs privacy mode off in BotFather. |
| `/help` | Shows help. |

## Verdicts

| Verdict | Meaning |
| --- | --- |
| `official` | Run by the TapeOut team. Subdomains of an official domain count as official. |
| `community` | A known community project. Not the TapeOut team. |
| `unrelated` | Not in the registry. This is not, by itself, a scam verdict. |
| `scam` | Listed in `registry/known-scams.yaml`. |

`lookalike` is a flag on top of `unrelated`. It fires for homoglyphs, punycode/IDN, a one-character brand typo, an adjacent letter swap, a same-name different TLD (`tapeout.com`), an official domain buried in another host (`tapeout.net.evil.com`), a username decoy (`https://tapeout.net@evil.com`), and X handles such as `@TapeOutWorId` or `@TapeOutWorld_`.

"Tape out" is a normal chip-design term. `tape-out.com`, a Wikipedia article about tape-out, and the word in a sentence are **not** lookalikes. A same-length substitution such as `takeout.com` is not flagged. A one-letter deletion such as `tapout.net` is. Detection compares against official registry rows only.

Every registry row has an `https` source URL. Replies include it. Rows with `verified: false` are shown as unverified: open the source before trusting them.

## Why one Node process

Telegram long-polling and the X mention poll are both outbound loops. One Node process runs both. There is no public URL, TLS certificate, or webhook.

X replies use OAuth 2.0 user tokens for apps created on or after 1 December 2026. Older apps can still use OAuth 1.0a, which `twitter-api-v2` signs in Node. `since_id`, dedupe, language, and the rotated OAuth 2.0 tokens live in a small JSON directory on disk.

Cloudflare Workers would split this into a webhook, a cron trigger, and KV, and would still need a hand-rolled OAuth signer. A community bot that answers in seconds does not need that. A small VPS or any Docker host is enough, and `pnpm dev` is the same entrypoint as production.

## Layout

```
packages/engine     pure TypeScript: normalize, registry lookup, lookalikes, wording
registry            YAML source, zod check, JSON bundle, optional Ed25519 sign
apps/telegram       grammY bot
apps/x              X API v2 mention poller
apps/runner         one process for both bots, plus the demo
```

The engine does no file or network I/O. Apps pass in the compiled registry.

## Local setup

Node 22 or newer and pnpm 10.

```bash
pnpm install
pnpm test
pnpm build
pnpm demo
cp .env.example .env
pnpm dev
```

`pnpm demo` prints sample verdicts and exits. `pnpm dev` builds and starts the bots. With no tokens, or with `DRY_RUN=1`, it does not call Telegram or X. It prints one dry-run X reply, then reads lines from the terminal (`/verify`, `/official`, `/help`, `/lang zh`, `/quit`). `X_DRY_RUN` is separate: leave it unset and the X poller still runs, but it only logs replies.

## Telegram

1. In Telegram, open [@BotFather](https://t.me/BotFather).
2. `/newbot`, pick a display name and a username. Copy the token into `TELEGRAM_BOT_TOKEN`.
3. `/setdescription` and `/setabouttext` so people know the bot only classifies links.
4. For group auto-check, `/setprivacy` → **Disable**. Otherwise the bot only sees commands and @mentions, and cannot scan ordinary messages.
5. Add the bot to a group. An admin runs `/autocheck on`. The bot then replies only when a message contains an unrelated lookalike or a known scam. `/autocheck off` stops that. Default is off.
6. Commands: `/verify` (alias `/check`), `/official`, `/help`, `/lang zh` or `/lang en`. A message with Chinese characters is answered in 简体 until `/lang` pins a language.

Telegram-only mode: set `TELEGRAM_BOT_TOKEN` and leave every `X_*` variable empty. Do not set `DRY_RUN=1`. The process starts Telegram long polling and logs `X disabled`. It does not open an X client and it does not drop into the dry-run terminal. `DRY_RUN=1`, or a missing token, is what selects that terminal.

## X

Create a developer app for the **bot account** (the account that will post replies).

Apps created on or after 1 December 2026 cannot use OAuth 1.0a user keys. Those apps use OAuth 2.0 user context. Older apps can keep the OAuth 1.0a keys; if both are set, OAuth 2.0 wins.

### OAuth 2.0 (apps created on or after 1 December 2026)

1. In the [X developer portal](https://developer.x.com/), create a Project and an App inside it. Set User authentication to **OAuth 2.0**, Authorization Code with PKCE, and app permissions to **Read and write**.
2. Generate a user token in the portal for the bot account. Request scopes `tweet.read`, `tweet.write`, `users.read`, and `offline.access`. Copy the access token and the refresh token. Access tokens last about two hours. Refresh tokens rotate on every refresh.
3. Put them in `.env`:
   - `X_CLIENT_ID` — the app's OAuth 2.0 client id
   - `X_CLIENT_SECRET` — optional. Set it for a confidential client. The token request then uses HTTP Basic auth. Leave it empty for a public client; the client id is sent in the body instead.
   - `X_OAUTH2_ACCESS_TOKEN` / `X_OAUTH2_REFRESH_TOKEN` — the portal's user tokens
   - `X_BEARER_TOKEN` — optional app-only read token. User-context calls (users/me, mentions, tweet lookup, replies) use the OAuth 2.0 access token, not this one.
   - `X_BOT_USER_ID` and `X_BOT_USERNAME` — optional. If either is empty, the bot calls `GET /2/users/me`.
4. The bot uses an access token whose expiry is unknown until X returns 401, and it refreshes before a known expiry and again on 401, then retries that request once. The new access token, refresh token, and expiry are written atomically to `DATA_DIR/x-oauth2.json` (mode `0600`). The next start uses that file, not the copy in `.env`, so a restart does not spend an already-rotated refresh token. Token values are not logged. A failed refresh logs X's `error` and `error_description` only. `invalid_client` or `invalid_grant` logs `X disabled: re-auth needed` and stops X. Any other X failure is retried after 1 minute, 5 minutes, 15 minutes, then at most hourly, and Telegram keeps running. A refresh is free: it does not count toward `X_DAILY_SPEND_CAP_USD`. `DRY_RUN=1` still does not post.

### OAuth 1.0a (apps created before 1 December 2026)

1. Under User authentication settings, enable **OAuth 1.0a** and set permissions to **Read and write**. If you change permissions later, regenerate the access token.
2. Put `X_API_KEY`, `X_API_SECRET`, `X_ACCESS_TOKEN`, and `X_ACCESS_SECRET` in `.env`.
3. `X_BEARER_TOKEN` is optional. When set, mention reads try it first and fall back to the user token on 401/403. Replies always use the user token.

The app has to belong to the bot account. Owned reads of `GET /2/users/:id/mentions` are priced that way; a reply is posted only with the bot's user token.
6. The poller runs every 2 minutes (`X_POLL_INTERVAL_MS`, default `120000`). It loads mentions newer than `since_id`, and it replies only when the author of that post @mentioned the bot. X rejects other programmatic replies. URLs and @handles are still read from the summoning post and the post it replies to. Already-answered ids are skipped. State is `DATA_DIR/x-state.json`. On HTTP 429 it sleeps until the rate-limit reset.
7. Replies do **not** contain URLs unless `X_INCLUDE_LINKS=1`. Dots in hostnames are broken so X does not linkify them, and handles are written with a full-width ＠ so they do not notify anyone. Telegram replies still include the real source link.
8. `X_DAILY_SPEND_CAP_USD` defaults to `1`. The poller adds $0.001 for each mention post it reads, $0.010 for each author object returned with that read, and $0.010 for each link-free reply ($0.20 if links are on). At the cap it stops reading and posting until the next UTC day. Spend is kept in the same state file. A dry-run poll still counts the read, because X charges for it, and does not add the reply. A skipped summon does not add a reply charge.
9. The same target is answered at most once per 24 hours. If the summon itself names a site or handle, the key is its conversation id plus that normalized set. If it does not, the key is the parent or quoted post id. A repeat logs `skip <id>: already answered <target>`.
10. An author is skipped with `skip <id>: new/empty account` only when the account is younger than `X_MIN_ACCOUNT_AGE_DAYS` (default 7) and has fewer than `X_MIN_FOLLOWERS` (default 1) followers. `X_ALLOW_USERNAMES` bypasses that check and defaults to `lloyd_survives`. `X_MUTED_USERNAMES` and `DATA_DIR/x-muted.txt` (one username or numeric id per line, `#` comments, re-read at most every 60 seconds) are skipped with `skip <id>: muted`. Each author still gets at most 5 replies per UTC day. There is no global hourly limit.
9. `X_DRY_RUN` defaults to on. Unset, `1`, and `true` are dry-run. Only `0` or `false` posts. In dry-run the poller still authenticates, resolves `GET /2/users/me` when the id or username is empty, polls mentions, and composes the reply. It logs `dry-run reply to <tweet id>: <text>` and does not call `POST /2/tweets`. Startup logs `X mode: dry-run` or `X mode: live`. `since_id` still advances, so a mention logged in dry-run is not posted later. Telegram ignores `X_DRY_RUN`. `DRY_RUN=1` is unchanged: it skips Telegram and the X poller and opens the local terminal.

### What X costs

Prices below are the pay-per-use figures on docs.x.com as checked in December 2026. An empty poll returns no posts, so it is not charged. Each post in the mentions response is an owned read.

| Action | Price |
| --- | --- |
| `GET /2/users/{id}/mentions`, per post returned (owned read) | $0.001 |
| Author object from `expansions=author_id` on that call, per user | $0.010 |
| Reply that does not contain a URL | $0.010 |
| Post or reply that contains a URL | $0.200 |
| `POST /2/oauth2/token` (refresh) | $0 |

One answered summon with the default (no links) is about **$0.021**: the owned post, the author object, and the reply. The same reply with `X_INCLUDE_LINKS=1` is about **$0.211**. X may not bill the same user or post twice in one UTC day; the cap counts each object in the response so it stops on the high side.

| Summons a day | Link-free, per month | With links, per month |
| --- | --- | --- |
| 10 | about $6.30 | about $63 |
| 50 | about $31.50 | about $320 |

The default $1 daily cap stops posting after roughly 90 link-free replies. If that cap is hit every day the month is about $30, which is the ceiling rather than the expected bill. A quiet bot that answers a handful of mentions stays near the $3 end. Turning links on is what makes the bill jump.

## Registry

Edit YAML, then rebuild the bundle the bots load:

```bash
pnpm registry:build
```

`pnpm test` and `pnpm build` do this themselves. Files:

| File | `category` |
| --- | --- |
| `registry/official.yaml` | `official` |
| `registry/community.yaml` | `community` |
| `registry/known-scams.yaml` | `scam` |

A row looks like this:

```yaml
- id: example-tool
  type: domain          # domain | x_handle | contract
  value: example.org    # host, host/path, handle without @, or 0x address
  name: Example
  category: community   # must match the file
  source_url: https://example.org/about
  added: "2026-12-08"
  verified: false
  notes: One line on why this row exists.
```

Rules the build enforces:

- `id` is unique kebab-case. `type` + `value` is unique.
- `source_url` is `https`.
- `verified` defaults to true. Use `false` when the row is not settled. The reply says so.
- Domains are a host, or a host plus a path when the host is shared (`dune.com/...`, a GitHub Pages path). Do not list `dune.com` or `github.io` by themselves.
- X handles have no `@`. Contracts are `0x` plus 40 hex digits.
- A path row matches only that path. A host row matches the host and its subdomains. The longest match wins.

Shared hosts are why Dune is a path. `https://dune.com` is unrelated. The listed dashboard is community.

Handles from the community seating chart [Who Sits Where](https://towfikul.github.io/who-sits-where/) are in the registry too. `@Blonskr` is official as the TapeOut founder. Foundation members and Core Supporter affiliates are community, never official. Refresh proposals with `pnpm import:who-sits-where` (or `--html page.html`). The command only prints a diff.

`tape://` addresses are a fourth input, for example `tape://282.732.tape`, `tape://1.2.382`, and `#4246@0`. A numeric TapeKit host such as `https://1-2-382.tapekit.org/` is the same kind of address. It is not the `tapekit.org` row. That apex is a community gateway, not an official site. A DeWeb container is official or community only when its own row says so.

### Importing tapeout.link

https://tapeout.link/ is a community-run ecosystem guide. It is not an official source, including the section it labels Official. `pnpm import:tapeout-link` proposes every row as `community`, with `source_url: https://tapeout.link/`. Official status needs a TapeOutWorld or TapeOut team source, such as https://x.com/TapeOutWorld/status/2120202576293425288.

```bash
pnpm import:tapeout-link
pnpm import:tapeout-link -- --html page.html
```

The command prints a review diff and does not write the YAML. The site is behind Cloudflare, so a server often gets HTTP 403. Save the page in a browser and pass `--html`. Headings it understands: 官方入口 Official, On-chain Data, Third-party Exchanges, Circuit Mining, On-chain Apps, Community, On-chain Comms, Circuit Games, On-chain Intelligence, and DeWeb.

### TapeIndex

TapeIndex is a community signal, not a source of official rows. See `registry/TAPEINDEX.md`. Replies can add `TapeIndex curators say: …` plus the evidence link. A Verified note does not upgrade an unlisted site to official. The live Merkle log is exported from the browser; `pnpm tapeindex:snapshot -- file.json` only reports whether a saved export is readable.

### Seed decisions

Official, cited to [this TapeOutWorld post](https://x.com/TapeOutWorld/status/2120202576293425288), which says to trust only two entries: `tapeout.net`, `tapecode.ai`, and `@TapeOutWorld`. `@Blonskr` is official as the founder. The BEM BSC contract `0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a` is official with `verified: false` until someone confirms it on BscScan. `tapeout.link` is a community guide, and `tapekit.org` is a community gateway that only that guide calls official.

Two names from the brief are community, not official:

- `@TapeOutCF` and `tapeout.foundation` are the TapeOut Community Foundation. [Their site](https://tapeout.foundation/) says they do not control or represent the protocol.
- `app.tapepool.io` and `tapepool.io` are TapePool, a third-party lending app. [tapepool.io](https://tapepool.io/) describes it as a lending pool for miners, not a TapeOut team site.

Calling either official would tell people a foundation or a lending app is the team. Move the row to `official.yaml` if the team decides otherwise.

Community rows that were checked against a live page or the [ecosystem map](https://tapeout.link/guide/ecosystem): tapeout.work, usezhen.xyz, tapeout.pro, TapeOutScan at tapeoutexplorer.com, GateRay, TapeWatch, and one Dune dashboard. `tapeout.vip`, `tapeout.market`, `tapeout.build`, and `tapeout.space` are on that map with `verified: false`, so a real `tapeout.*` site is not called a typosquat of `tapeout.net`. GateRay and TapeWatch are `verified: false`. `tapeoutscan.io` is **not** listed: the ecosystem map puts TapeOutScan at tapeoutexplorer.com. See the TODOs in `community.yaml`.

### Signing

The JSON bundle is unsigned unless you opt in. `registry/SIGNING.md` covers the Ed25519 key, `pnpm --filter @tapeverify/registry sign`, and `REGISTRY_PUBLIC_KEY_FILE` to refuse a tampered bundle on startup. Signing shows who published the file. It does not make a row true. The source URL does that.

## Suggesting registry additions

The registry is the whole point, and it is open to everyone. To suggest a change:

1. Open an **issue** with the name, the type (`domain`, `x_handle`, or `contract`), the value, and a public `https` source that shows who runs it. Or open a **pull request** that edits the YAML directly.
2. For a PR, add a row to `registry/community.yaml` (or `registry/known-scams.yaml` for a confirmed scam with evidence), in the shape shown above. Keep `category` matching the file.
3. Run `pnpm test`. It rebuilds `registry/src/generated/registry.json` and checks the rules. Commit the regenerated JSON with the YAML.
4. **Official rows are not accepted from the community.** A row goes in `registry/official.yaml` only when TapeOut itself says so: the official sources are `tapeout.net`, `tapecode.ai`, and the `@TapeOutWorld` X account. Cite the TapeOutWorld post or a page on one of those sites as `source_url`. A third-party directory, including `tapeout.link`, is a community source.
5. Not sure yet? Add the row with `verified: false`. Replies then show it as unverified.

## Deploy

```bash
cp .env.example .env
# fill in tokens, set DRY_RUN=0, and set X_DRY_RUN=0 only when X should post
docker compose up -d --build
```

The container runs `node apps/runner/dist/main.js` as a non-root user. Registry state and bot state sit in the `tapeverify-data` volume at `/data`. The process opens no inbound port.

To run Telegram live while X only logs replies, set `DRY_RUN=0` and leave `X_DRY_RUN` unset or set it to `1`. The process logs `X mode: dry-run`. Set `X_DRY_RUN=0` when those replies should be posted. `DRY_RUN=1` still skips both and drops into the terminal reader, which is awkward under compose; use `pnpm demo` on the host for that.

## Credentials to go live

Takib needs to put these in `.env` (or the host's secret store). Do not commit them.

| Variable | Required | What it is |
| --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | yes, for Telegram | BotFather token |
| `X_CLIENT_ID` | yes, for OAuth 2.0 | OAuth 2.0 client id |
| `X_CLIENT_SECRET` | no | Confidential-client secret. Omit for a public client |
| `X_OAUTH2_ACCESS_TOKEN` | yes, for new X apps | User access token from the dev portal |
| `X_OAUTH2_REFRESH_TOKEN` | yes, for new X apps | User refresh token. Rotates and is stored in `DATA_DIR/x-oauth2.json` |
| `X_API_KEY` | for older X apps | OAuth 1.0a consumer key. Ignored when an OAuth 2.0 user token is set |
| `X_API_SECRET` | for older X apps | OAuth 1.0a consumer secret |
| `X_ACCESS_TOKEN` | for older X apps | OAuth 1.0a user access token |
| `X_ACCESS_SECRET` | for older X apps | OAuth 1.0a user access secret |
| `X_BEARER_TOKEN` | no | App-only read token. Not used for OAuth 2.0 user-context calls |
| `X_BOT_USER_ID` | no | Filled from `GET /2/users/me` when empty |
| `X_BOT_USERNAME` | no | Filled from `users/me` when empty |
| `DRY_RUN` | no | `1` skips Telegram and the X poller and opens the local terminal |
| `X_DRY_RUN` | no | Defaults to dry-run. `0` or `false` is the only way to post on X. Telegram is unaffected |
| `DATA_DIR` | no | Defaults to `./data` |
| `X_POLL_INTERVAL_MS` | no | Defaults to 120000 (2 minutes) |
| `X_INCLUDE_LINKS` | no | `1` puts real URLs in X replies. Each of those posts costs $0.20. Default is off |
| `X_DAILY_SPEND_CAP_USD` | no | Defaults to 1. Posting stops for the UTC day once estimated spend hits it |
| `X_MIN_ACCOUNT_AGE_DAYS` | no | Default 7. Combined with the follower minimum; either alone still gets a reply |
| `X_MIN_FOLLOWERS` | no | Default 1. Zero followers counts as empty |
| `X_ALLOW_USERNAMES` | no | Bypass the new/empty check. Default `lloyd_survives` |
| `X_MUTED_USERNAMES` | no | Usernames or ids to skip. `DATA_DIR/x-muted.txt` is read as well |
| `REGISTRY_SIGNING_KEY_FILE` | no | Only for publishing a signed bundle |
| `REGISTRY_PUBLIC_KEY_FILE` | no | Only to refuse an unsigned or bad bundle at startup |

X also needs a developer app whose plan can read mentions and post tweets. New apps use OAuth 2.0 user tokens with `offline.access`. Apps created before 1 December 2026 can use OAuth 1.0a read and write instead. Telegram needs privacy mode off only if group auto-check should see every link.

## License

[MIT](LICENSE).
