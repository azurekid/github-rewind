# GitHub Rewind: Commit City

A year-in-review for developers, rendered as a 3D cyberpunk city. Every day you contributed becomes a skyscraper; the busier the day, the taller the tower. Ten cinematic "missions" walk through your year: peak day, coding rhythm, languages, human vs AI commits, open-source work, streaks, and a developer class. Ends with a shareable PNG card and a link like `/u/<handle>/<year>`.

## Architecture

```
Browser (app/)  ──►  Azure App Service (Linux, Node)   https://github-rewind.azurewebsites.net
                     ├─ static site: index.html, assets/city.{js,css}  (Three.js, WebGL)
                     └─ API (api/server.js)
                         ├─ GET /api/rewind/{login}/{year}   cached snapshot, or build one
                         ├─ GET /api/auth/login | callback   "Sign in with GitHub" (GitHub App)
                         └─ GET /api/config                  feature flags for the frontend
                               │
                               ├─► GitHub GraphQL API   (2 queries per city)
                               └─► Azure Storage        blobs: snapshots/<login>/<year>.json
                                                        table: ratelimits
```

**How it avoids GitHub rate limits**

| Who | Token used | Cost to the site |
| --- | --- | --- |
| Signed-in user building their own city | The user's own token (5,000 points/hour each), revoked right after | None |
| Anyone opening a share link | No GitHub call: served from the stored snapshot | None |
| Anonymous lookup of a handle | GitHub App installation token, then cached | One build per handle per 6 hours (past years: once) |

Anonymous builds are additionally protected by a per-IP limit (hashed IPs), a global hourly cap, a pause when the server's GraphQL budget runs low, and optionally [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/). When a limit is hit, an existing (stale) city is still served.

## Repository layout

| Path | Contents |
| --- | --- |
| `app/` | Static site and demo snapshot |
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

The **Client ID and client secret** enable the site's “Sign in with GitHub” flow. The **App ID, private key and installation ID** let the API mint short-lived installation tokens for anonymous lookups. Keep the private key and client secret out of source control; pass them to Azure as described below. Register the app before deploying Azure because the Bicep template requires these credentials. For local setup, use the same credentials in `api/.env` as listed in [Configuration](#configuration).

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

`npm run dev` runs the same `server.js` as production: it serves `app/` with the same rewrites and CSP and routes `/api/*` to the handlers. Without `STORAGE_CONNECTION_STRING`, snapshots are stored in `api/.data/`. For anonymous lookups locally, set `GITHUB_TOKEN` to a fine-grained token with no extra permissions instead of the App credentials.

## Configuration

| Setting | Purpose | Default |
| --- | --- | --- |
| `PUBLIC_BASE_URL` | Site origin, used for the OAuth callback | request origin |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | GitHub App sign-in | (sign-in hidden) |
| `GITHUB_APP_ID`, `GITHUB_APP_INSTALLATION_ID`, `GITHUB_APP_PRIVATE_KEY` | Server token for anonymous lookups (private key as PEM or base64) | (lookups disabled) |
| `GITHUB_TOKEN` | Local-dev alternative to the App credentials | |
| `SESSION_SECRET` | Signs OAuth state, salts IP hashes | required |
| `STORAGE_CONNECTION_STRING` | Azure Storage for snapshots and counters | local `.data/` |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Optional bot check on anonymous builds | off |
| `ANON_BUILDS_PER_IP_PER_HOUR` | Per-IP anonymous build limit | 10 |
| `ANON_BUILDS_PER_HOUR` | Global anonymous build cap | 300 |
| `MIN_GRAPHQL_REMAINING` | Pause anonymous builds below this GraphQL budget | 500 |
| `CURRENT_YEAR_TTL_HOURS` | Refresh interval for the current year's snapshots | 6 |

## Privacy

- Sign-in requests **no permissions**: the app cannot read code or private repositories. Private contributions appear only as a count, and only if the user enabled *Include private contributions on my profile* on GitHub.
- User tokens are used once to build the snapshot and then **revoked**. Nothing but the public snapshot is stored.
- **Remove my city** (`/api/auth/login?action=delete`) deletes all stored snapshots for the signed-in user and blocks anonymous rebuilds until they sign in again.
- Client IPs are only stored as salted hashes in hourly rate-limit counters.

## What the numbers mean

- **Contributions, commits, PRs, reviews, issues** come from GitHub's contribution graph (`contributionsCollection`), the same data as your profile.
- **Coding hours, commit messages and AI signals** come from up to 1,000 of your commits on the default branch of your 10 most-contributed public repositories, using each commit's local time.
- **AI share** is a lower bound: Git only shows AI when it leaves a trace (`Co-authored-by` trailers or Copilot coding-agent pull requests). Inline completions are invisible.
- **Open source** counts public repositories not owned by your personal account, which includes organization repositories.
- **Stars and forks** are summed over your 100 most-starred public repositories.

Unofficial. Not affiliated with GitHub.
