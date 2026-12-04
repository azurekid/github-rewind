# GitHub Rewind: Commit City

A year-in-review for developers, rendered as a 3D cyberpunk city. Every day you contributed becomes a skyscraper, and every month is a district (a city block laid out like a calendar page); the busier the day, the taller the tower. Cinematic "missions" fly and drive through the streets to walk through your year: peak day, coding rhythm, languages, human vs AI commits, open-source work, repos you founded, your most talked-about PR, streaks, and a developer class. An original deep-house soundtrack, synthesized live in the browser, plays along. Ends with share cards (landscape or portrait PNG, or an animated GIF of the city at night), ready-made posts for the big social networks, and a link like `/u/<handle>/<year>` that unfurls with a preview image.

## Architecture

```
Browser (app/)  ──►  Azure App Service (Linux, Node)   https://github-rewind.azurewebsites.net
                     ├─ static site: index.html, assets/city.{js,css}  (Three.js, WebGL), assets/music.js (Web Audio),
                     │                assets/gif-worker.js (GIF encoder)
                     │  index.html is the app shell; the server fills in its title and link-preview tags per page
                     └─ API (api/server.js)
                         ├─ GET /api/rewind/{login}/{year}   cached snapshot, or build one
                         ├─ GET /api/auth/login | callback   "Sign in with GitHub" (GitHub App)
                         ├─ GET /api/config                  feature flags for the frontend
                         ├─ GET /api/stats                   cities built + top-committer scoreboard (cached 60 s)
                         ├─ PUT /api/card/{login}/{year}     owner uploads the city's link-preview image
                         └─ GET /og/{login}/{year}.jpg       link-preview image (falls back to assets/og.jpg)
                               │
                               ├─► GitHub GraphQL API   (parallel queries, see below)
                               └─► Azure Storage        blobs: snapshots/<login>/<year>.json, <login>/<year>.jpg
                                                        table: ratelimits
```

A build runs its GitHub queries in parallel: the core profile, the optional details and the pull-request searches start together; once the profile names your top repositories, the commit messages (one query) and their diff stats (one small query per repository) follow, also in parallel. Every request has a deadline, and the optional parts (details, searches, diff stats) are left out rather than holding up the city when GitHub is slow. Each build logs its timings (`built <login>/<year>: core 1.2s, …`) to the App Service log stream.

After "Sign in with GitHub", the callback only exchanges the code and redirects to the city page straight away. The snapshot is built in the background, and the city page's `/api/rewind` request waits for it while the loader shows progress.

**How it avoids GitHub rate limits**

| Who | Token used | Cost to the site |
| --- | --- | --- |
| Signed-in user building their own city | The user's own token (5,000 points/hour each), revoked right after | None |
| Anyone opening a share link | No GitHub call: served from the stored snapshot | None |
| Anyone opening a city that was already built | No GitHub call: served from the stored snapshot, however old | None |
| Looking up a handle whose city was never built | GitHub App installation token, then stored (with `ANONYMOUS_BUILDS=false`: no GitHub call, "City not built yet" with a prompt to sign in) | One build per handle per 30 days |

Anonymous builds are **on** by default: a visitor who looks up a handle whose city was never built (or is older than 30 days) builds it with the GitHub App's installation token (past years: once). Set `ANONYMOUS_BUILDS=false` so that **only signed-in owners build or refresh cities** and visitors can never spend the site's GitHub rate limit; they then only open cities that were already built. Anonymous builds are protected by a per-IP limit (hashed IPs), a global hourly cap, a pause when the server's GraphQL budget runs low, and optionally [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/). When a limit is hit, an existing (stale) city is still served.

## Repository layout

| Path | Contents |
| --- | --- |
| `app/` | Static site (`assets/city.js` scene and missions, `assets/music.js` soundtrack) and demo snapshot |
| `api/` | Node server (`server.js`: static files, SPA rewrites, CSP, `/api/*` routing), handlers, GraphQL snapshot builder, storage, tests |
| `infra/main.bicep` | App Service plan + web app (Linux, Node 22) + Storage account, wired via app settings |
| `.github/workflows/deploy.yml` | Runs API tests; on `main`, packages `api/` + `app/` and deploys to App Service |

## Why App Service, and the site URL

The site runs on an Azure **App Service** web app because its default hostname is `https://<name>.azurewebsites.net`, where you pick `<name>`. Static Web Apps always generate a random `*.azurestaticapps.net` hostname, and Storage static websites and Functions can't serve the site and API from one chosen, short hostname without extra work.

- The default is `https://github-rewind.azurewebsites.net` (the Bicep `name` parameter). The name is global and first come, first served, so deploy soon. Check it with `dig +short <name>.azurewebsites.net`: no answer means it's free.
- Create the app with Bicep (as below) or the Azure CLI. The portal turns on "unique default hostnames" automatically, which would give you `<name>-<hash>.<region>.azurewebsites.net` instead.
- `B1` (the default plan, roughly 13 USD/month, covered by an Azure sponsorship) keeps the app always on. Pass `appServiceSku=F1` for a free plan that sleeps when idle.
- For a branded URL later, add a custom domain to the web app (Azure issues a free certificate) and pass `publicBaseUrl=https://your.domain`.

## 1. Register the GitHub App

The GitHub App is registered and configured on GitHub; it is not a separate program to build in this repository. This repository contains the site and API that use the app. Create the registration under the GitHub account or organization that will own and maintain it:

1. On GitHub, open **Settings → Developer settings → GitHub Apps → New GitHub App**. For an organization-owned app, open that organization's **Settings → Developer settings → GitHub Apps** instead.
2. Fill in the app form:
   - **GitHub App name:** any available name, such as `GitHub Rewind`.
   - **Homepage URL:** for initial setup, the GitHub repository URL; after deployment, change it to your site URL.
   - **Webhook:** clear **Active**; no webhook URL or events are needed.
   - **Permissions:** leave all repository, organization and account permissions at **No access**. No permission grants are required to read public profile and contribution data.
   - **Subscribe to events:** select none.
   - **Redirect URL:** initially set this to `http://localhost:4280/api/auth/callback` so you can test sign-in locally. This is where GitHub sends users after authorization. After deployment, change it to `https://<your-site>/api/auth/callback` using the `siteUrl` output from Azure. If GitHub lets you register multiple redirect URLs, you can keep both; otherwise switch this value when changing between local and deployed sign-in.
   - Turn **Expire user authorization tokens** on and **Request user authorization (OAuth) during installation** off.
   - Under **Where can this GitHub App be installed?**, choose **Any account** so users can authorize it.
3. Click **Create GitHub App**. On the app's settings page, note the **App ID** and **Client ID**. Under **Client secrets**, generate a client secret. Under **Private keys**, generate and download a private key (`.pem`); keep it secret.
4. Open the app's **Install App** page and install it on your own GitHub account. Choose any repository selection; the app has no repository permissions. Open the installation's settings page and copy the **installation ID** from the end of its URL.

The **Client ID and client secret** enable the site's “Sign in with GitHub” flow. The **App ID, private key and installation ID** let the API mint short-lived installation tokens for anonymous builds; without them (or with `ANONYMOUS_BUILDS=false`) only signed-in owners can build cities. Keep the private key and client secret out of source control; pass them to Azure as described below. Register the app before deploying Azure because the Bicep template requires these credentials. For local setup, use the same credentials in `api/.env` as listed in [Configuration](#configuration).

## 2. Deploy to Azure

```bash
az group create --name rg-github-rewind --location westeurope

az deployment group create --resource-group rg-github-rewind --template-file infra/main.bicep \
  --parameters githubClientId=<client-id> githubAppId=<app-id> githubAppInstallationId=<installation-id> \
               githubClientSecret=<client-secret> \
               githubAppPrivateKey="$(base64 < your-app.private-key.pem | tr -d '\n')" \
               sessionSecret="$(openssl rand -base64 32)"

# Publish profile for GitHub Actions (stored as a repository secret)
az webapp deployment list-publishing-profiles --resource-group rg-github-rewind --name github-rewind --xml \
  | gh secret set AZURE_WEBAPP_PUBLISH_PROFILE
```

The first deployment creates an empty web app. Push to `main` (or re-run the workflow): it tests, then packages `api/` and `app/` and deploys them. If you changed the `name` parameter, also set a repository variable `AZURE_WEBAPP_NAME` to that name. The Bicep outputs `siteUrl` (for example `https://github-rewind.azurewebsites.net`) and `webAppName`.

Then set the GitHub App Homepage URL and Redirect URL to the `siteUrl` output (the redirect is `<siteUrl>/api/auth/callback`). With a custom domain, pass `publicBaseUrl=https://your.domain` and use that domain instead.

## 3. Run locally

```bash
cd api
npm install
cp .env.example .env    # fill in values, see below
npm run dev             # http://localhost:4280
npm test
```

`npm run dev` runs the same `server.js` as production: it serves `app/` with the same rewrites and CSP and routes `/api/*` to the handlers. Without `STORAGE_CONNECTION_STRING`, snapshots are stored in `api/.data/`. For anonymous builds locally, set `GITHUB_TOKEN` to a fine-grained token with no extra permissions instead of the App credentials.

## Configuration

| Setting | Purpose | Default |
| --- | --- | --- |
| `PUBLIC_BASE_URL` | Site origin, used for the OAuth callback | request origin |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | GitHub App sign-in | (sign-in hidden) |
| `ANONYMOUS_BUILDS` | `false` stops visitors from building cities without signing in; they only open cities already built | `true`: visitors build with the server token |
| `GITHUB_APP_ID`, `GITHUB_APP_INSTALLATION_ID`, `GITHUB_APP_PRIVATE_KEY` | Server token for anonymous builds (private key as PEM or base64) | (anonymous builds off) |
| `GITHUB_TOKEN` | Local-dev alternative to the App credentials | |
| `SESSION_SECRET` | Signs OAuth state and the owner cookie, salts IP hashes | required |
| `STORAGE_CONNECTION_STRING` | Azure Storage for snapshots and counters | local `.data/` |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Optional bot check on anonymous builds | off |
| `ANON_BUILDS_PER_IP_PER_HOUR` | Per-IP anonymous build limit | 10 |
| `ANON_BUILDS_PER_HOUR` | Global anonymous build cap | 300 |
| `MIN_GRAPHQL_REMAINING` | Pause anonymous builds below this GraphQL budget | 500 |
| `CURRENT_YEAR_TTL_HOURS` | With anonymous builds on: how long a current-year city is served before a visit rebuilds it (signing in always rebuilds) | 720 (30 days) |

## Privacy

- Sign-in requests **no permissions**: the app cannot read code or private repositories. Private contributions appear only as a count, and only if the user enabled *Include private contributions on my profile* on GitHub.
- User tokens are used once to build the snapshot and then **revoked**. Nothing but the public snapshot is stored.
- **Remove my city** (`/api/auth/login?action=delete`) deletes all stored snapshots and preview images for the signed-in user and keeps the city from being rebuilt until they sign in again.
- After sign-in, a `rw_owner` cookie (signed, HttpOnly, valid for a day, sent only to `/api/card`) lets the owner's browser upload the city's link-preview image. It holds the login, not a GitHub token.
- Client IPs are only stored as salted hashes in hourly rate-limit counters.

## In the city

- **Layout:** each month is one district, a block on the city's 30-unit road grid, with January–April nearest the plaza. Inside a district, weeks are columns and weekdays are rows, with the weekend across a narrow street. A rain-soaked pedestrian plaza in front of the city mirrors the skyline and the neon repo billboards; the starter screen looks across it. The tour mixes street-level drives, drone shots and a top-down map.
- **Soundtrack:** `app/assets/music.js` synthesizes an original deep-house track with the Web Audio API (four-on-the-floor kick with sidechain pump, claps, offbeat hats, a bassline, ninth-chord stabs and pads, a breakdown and a drop), so there are no audio files to host or license. Music is on by default: browsers only allow sound after a user gesture, so the music button pulses until the first click, tap or key press, then a lobby loop plays. Starting the tour (or unmuting during it) cues the tour arrangement on the next bar line. At 120 BPM each mission is exactly 3 bars (6 s), so mission changes land on the downbeat. Toggle with the music button or **M**; muting is remembered, and the music pauses in background tabs.
- **Repo billboards** stutter like failing neon tubes, twice every 2.5 s (not with *reduce motion*).
- **Screens:** CSS sizes are in `rem`. The root size stays 16px up to 1920×1080 and grows with the viewport beyond that (2× on 4K). On phones, mission intel is shown by default (hide it with **Intel**), and in landscape the sign-in form uses a single row.

## Sharing

**Save card** opens the export dialog:

| Format | Size | Notes |
| --- | --- | --- |
| Animated GIF (default) | 960 × 540 (16:9), 5 s loop | Rendered from a fixed camera, so only the lights, signs, billboards, traffic and rain move; all the blinking repeats within 5 s, so it loops cleanly. Typically 1–3.5 MB. |
| Landscape PNG | 1600 × 900 (16:9) | Shows uncropped on X, LinkedIn, Bluesky and Facebook. The player and numbers sit on the left. |
| Portrait PNG | 1080 × 1350 (4:5) | For feeds that favour tall images (Instagram, LinkedIn mobile). |

- Every card is a fresh, clean render (no tour highlights). It opens on the starter screen's view across the wet plaza, framed the same way; **New angle** picks a different one of nine shots each time, without repeats until all have been used (landscape cards shift those right, to make room for the numbers).
- The GIF is rendered in the browser: frames come from the WebGL scene and stream to a Web Worker that encodes them with [gifenc](https://github.com/mattdesl/gifenc), loaded from jsDelivr like Three.js. It uses one palette, ordered dithering, and stores only pixels that visibly change between frames.
- All cards carry "BUILT BY @AZUREKID" and the city's link.
- **Post on X, LinkedIn, Bluesky, Threads, Facebook, Reddit or WhatsApp:** the post text is written for you: *"🌆 Your GitHub year, rebuilt as a neon cyberpunk skyline. Every day you code raises a tower in Commit City. Build yours, walk its rain-soaked streets and show it off with #CommitCity 👉 https://commit-city.azurewebsites.net #GitHubRewind #azurekid"*. The numbers are already on the card, so the text leaves them out. It is not shown. **Copy link** still copies the city's own link. A share link can only carry text, never a file, so:
  - on phones and tablets, the button opens the system share sheet with the card *and* the text; pick the app and the card is attached;
  - on computers, the button opens the site's composer with the text filled in (Facebook and Reddit only take the link, so the text is also copied) and downloads the card at the same moment, ready to drag into the post.
- **Share…** sends the card and text through the system share sheet wherever the browser supports it.

**Link previews (SEO):** `index.html` is served as an app shell whose `<!-- meta:start -->` block the server replaces per page (`api/src/handlers/page.js`). City pages get a title like *@octocat's Commit City 2026*, a description with the year's numbers, a canonical URL, and Open Graph and Twitter card tags. The preview image is `assets/og.jpg` (the starter screen's view), or for a city whose owner signed in, that city's own entrance shot: after sign-in the browser renders it (1200 × 630 JPEG) and uploads it to `PUT /api/card/{login}/{year}`. Uploads are owner-only, JPEG-only, at most 600 KB and rate-limited. Removed cities fall back to the defaults with `noindex`. `robots.txt` keeps crawlers out of `/api/`. Only stored data is read: rendering meta tags never calls GitHub.

## What the numbers mean

- **Contributions, commits, PRs, reviews, issues** come from GitHub's contribution graph (`contributionsCollection`), the same data as your profile.
- **Coding hours, commit messages and AI signals** come from up to 1,000 of your commits on the default branch of your 10 most-contributed public repositories, using each commit's local time.
- **AI share** is a lower bound: Git only shows AI when it leaves a trace (`Co-authored-by` trailers or Copilot coding-agent pull requests). Inline completions are invisible.
- **Open source** counts public repositories not owned by your personal account (including organization repositories) that you committed to, opened PRs or issues in, or reviewed PRs for: up to 100 repositories of each kind.
- **Stars and forks** are summed over your 100 most-starred public repositories. Your **landmark** is the most-starred of them.
- **Repos founded** counts repositories you created during the year; only public ones are named. **Lines added and removed** are summed over the sampled commits whose diff stats GitHub returned in time.
- **Most talked-about PR** is GitHub's `popularPullRequestContribution` for the year (public repositories only). **Crews** are your public organization memberships, followed by the organizations whose public repositories you contributed to that year (busiest first). Private repositories and private memberships are never shown; **answers accepted** counts discussion comments marked as the answer.
- **Last call** is your latest commit between midnight and 05:00 local time in the sample.

Unofficial. Not affiliated with GitHub.
