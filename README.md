# GitHub Rewind: Commit City

A year-in-review for developers, rendered as a 3D cyberpunk city. Every day you contributed becomes a skyscraper; the busier the day, the taller the tower. Ten cinematic "missions" walk through your year: peak day, coding rhythm, languages, human vs AI commits, open-source work, streaks, and a developer class. Ends with a shareable PNG card and a link like `/u/<handle>/<year>`.

## Architecture

```
Browser (app/)  ──►  Azure Static Web App
                     ├─ static site: index.html, assets/city.{js,css}  (Three.js, WebGL)
                     └─ managed Functions (api/)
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
| `app/` | Static site, `staticwebapp.config.json` (SPA rewrites, CSP), demo snapshot |
| `api/` | Azure Functions (Node 20, v4 model): handlers, GraphQL snapshot builder, storage, tests |
| `infra/main.bicep` | Static Web App (Free) + Storage account, wired via app settings |
| `.github/workflows/deploy.yml` | Runs API tests, deploys to Static Web Apps, PR preview environments |

## 1. Create the GitHub App

GitHub → Settings → Developer settings → GitHub Apps → **New GitHub App**:

- **Callback URL:** `https://<your-site>/api/auth/callback` (add `http://localhost:4280/api/auth/callback` for local development).
- **Expire user authorization tokens:** on. **Request user authorization during installation:** off.
- **Webhook:** off.
- **Permissions:** none. Leave all repository, organization and account permissions at *No access*. The app only reads public profile data and contribution counts.
- **Where can this GitHub App be installed:** *Any account*, so other people can sign in.

Then:

1. Generate a **client secret** and a **private key** (`.pem`).
2. **Install** the app on your own account (any repository selection; it has no permissions). The installation ID is the number at the end of the installation's settings URL. Anonymous lookups use this installation's token.

## 2. Deploy to Azure

```bash
az group create --name rg-github-rewind --location westeurope

az deployment group create --resource-group rg-github-rewind --template-file infra/main.bicep \
  --parameters githubClientId=<client-id> githubAppId=<app-id> githubAppInstallationId=<installation-id> \
               githubClientSecret=<client-secret> \
               githubAppPrivateKey="$(base64 < your-app.private-key.pem | tr -d '\n')" \
               sessionSecret="$(openssl rand -base64 32)"

# Deployment token for GitHub Actions
az staticwebapp secrets list --name github-rewind --query properties.apiKey -o tsv \
  | gh secret set AZURE_STATIC_WEB_APPS_API_TOKEN
```

Push to `main` and the workflow tests and deploys `app/` and `api/`. Set the GitHub App callback URL to the `siteUrl` output. With a custom domain, pass `publicBaseUrl=https://your.domain`.

## 3. Run locally

```bash
cd api
npm install
cp .env.example .env    # fill in values, see below
npm run dev             # http://localhost:4280
npm test
```

`npm run dev` serves `app/` with the same rewrites and CSP as Static Web Apps and routes `/api/*` to the handlers, so no Functions Core Tools are needed. Without `STORAGE_CONNECTION_STRING`, snapshots are stored in `api/.data/`. For anonymous lookups locally, set `GITHUB_TOKEN` to a fine-grained token with no extra permissions instead of the App credentials.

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
