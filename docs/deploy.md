# Deploying to a free VM

One free VM runs everything with `deploy/compose.prod.yml`: either a **Google Cloud e2-micro** (Always Free, x86, 1 GB) or an **Oracle Cloud Always Free** ARM VM (2 OCPU, 12 GB). Pick one in step 1; everything after it is the same except where marked. Caddy (HTTPS), api, worker, Postgres 18, Redis 8. Why this and not a platform: [ADR 14](decisions/0014-free-single-vm-hosting.md). Cost: $0. The price is that you operate it, and the providers can change their free tiers (see [Risks](#risks)).

```
GitHub (push to main) -> ci -> deploy workflow: build arm64 images -> ghcr.io -> ssh -> deploy.sh -> smoke test
                                                                                   |
 Internet :443 -> Caddy -> api :3000 (serves the dashboard too)                    v
                           worker, Postgres, Redis stay on the internal network    rollback on failure
 cron: backup.sh (age + rclone -> R2), keepalive.sh
```

## One-off setup

Needed: an account on the provider you pick (both ask for a card at sign-up), a free DuckDNS name (or a domain of your own), a Cloudflare account for R2 backups (free 10 GB), a machine to generate keys on.

### 1. The VM

Pick one.

#### 1a. Google Cloud e2-micro (1 GB, x86)

Google's [Always Free](https://cloud.google.com/free/docs/compute-getting-started) covers one e2-micro VM per month in a US region. The $300 trial credit on the sign-up page is a separate, time-limited offer; the e2-micro stays free after it as long as you stay inside the limits. Anything outside them is billed to your card.

1. Before creating anything, set a **budget alert** (Billing, Budgets) at about $1.
2. Compute Engine, create instance: region `us-central1`, `us-east1` or `us-west1`; machine type `e2-micro`; boot disk Ubuntu 24.04 LTS (x86/64), **Standard persistent disk, 30 GB or less**; tick **Allow HTTP traffic** and **Allow HTTPS traffic**. Keep the default *ephemeral* external IP and do not reserve a static one (a reserved address can be billed).
3. The ephemeral IP changes whenever the VM is stopped and started (not on reboot). `deploy/duckdns.sh` (step 2) keeps the DNS name correct.
4. Add the swap file; 1 GB is tight for two Node processes, Postgres and Redis:
   ```bash
   sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
   echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   echo 'vm.swappiness=20' | sudo tee /etc/sysctl.d/99-swap.conf && sudo sysctl --system
   ```
5. Memory limits: append [production-1gb.env.example](../deploy/production-1gb.env.example) to `.env` in step 3. Measured on the production stack under about 26 events/s for a minute: api ~110 MB, worker ~115 MB, Postgres ~55 MB, Redis 14 MB, Caddy 19 MB, about 330 MB together, with nothing OOM-killed or restarted. The limits in that file are the caps.
6. Set the repository variable `DEPLOY_PLATFORMS=linux/amd64` in step 4 (the default is arm64 for Oracle).
7. Your SSH user is not `ubuntu`: use the username the console shows, for `DEPLOY_USER` and in `cron.example`. Skip the keepalive cron line (that is an Oracle policy).
8. Install Docker and the tools:
   ```bash
   curl -fsSL https://get.docker.com | sudo sh
   sudo usermod -aG docker "$USER"         # log out and in again; docker group is root-equivalent
   sudo apt-get install -y age rclone unattended-upgrades
   sudo install -d -o "$USER" -g "$USER" /opt/webhook-lab
   ```

#### 1b. Oracle Cloud Always Free (ARM, 12 GB)

1. Create an instance: Ubuntu 24.04 (aarch64), shape `VM.Standard.A1.Flex`, 2 OCPU and 12 GB (the current Always Free ceiling; check [Oracle's page](https://docs.oracle.com/iaas/Content/FreeTier/resourceref.htm), the limits were halved in 2026). "Out of capacity" is common: retry later or try another availability domain. Sign-up card checks sometimes fail; see the troubleshooting notes in the project history if yours does.
2. In the subnet's security list allow ingress TCP 80 and 443 from anywhere, and 22 from your own address only.
3. Oracle's Ubuntu images also carry host firewall rules that block 80/443. If the site does not answer once the security list is open, add them:
   ```bash
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
   sudo netfilter-persistent save
   ```
4. Install Docker and the backup tools, and create the app directory:
   ```bash
   curl -fsSL https://get.docker.com | sudo sh
   sudo usermod -aG docker ubuntu          # log out and in again; docker group is root-equivalent
   sudo apt-get install -y age rclone unattended-upgrades
   sudo install -d -o ubuntu -g ubuntu /opt/webhook-lab
   ```
   Keep the keepalive cron line (see [Risks](#risks)); the default `DEPLOY_PLATFORMS` (arm64) is right.

### 2. DNS

Create `<name>.duckdns.org` pointing at the VM's public IP. Caddy gets the certificate itself on first start (port 80 must be reachable). On Google Cloud also put `DUCKDNS_DOMAIN` (the name without `.duckdns.org`) and `DUCKDNS_TOKEN` in `.env` and enable the `duckdns.sh` cron line, so the name follows the IP if the VM is ever stopped.

### 3. Secrets on the server

In `/opt/webhook-lab`, `.env` from [production.env.example](../deploy/production.env.example):

```bash
openssl rand -hex 24      # POSTGRES_PASSWORD
openssl rand -hex 32      # API_KEY_HASH_SECRET
openssl rand -base64 32   # ENCRYPTION_KEY: losing it makes every stored signing secret unreadable
chmod 600 .env
```

Set `DOMAIN`, `IMAGE_PREFIX=ghcr.io/adam-olser/webhook-lab` and leave `TAG=latest`. Keep a copy of `ENCRYPTION_KEY` and `API_KEY_HASH_SECRET` in a password manager: the database backup is useless without them.

### 4. GitHub

1. **Images.** Every push to `main` that passes CI publishes them (the `publish` job needs no setup), so they exist before the server does. The packages start private: for each of `webhook-lab-api` and `webhook-lab-worker` open Package settings and change visibility to public (the images contain no secrets). Otherwise run `docker login ghcr.io` on the VM with a read-only token.
2. **Deploy key.** `ssh-keygen -t ed25519 -f ~/.ssh/webhook-lab-deploy -N '' -C <linux-user>`; append the `.pub` line to `~/.ssh/authorized_keys` on the VM. On Google Cloud add it under Compute Engine, Metadata, SSH keys instead: Google creates the Linux user named in the key's **comment**, so a comment such as `webhook-lab-deploy` makes a new user without Docker access. End the line with your own username, and test with `ssh -i ~/.ssh/webhook-lab-deploy <user>@<host> docker ps`.
3. **Host key.** `ssh-keyscan -t ed25519 <host>` gives the line for `DEPLOY_KNOWN_HOSTS`. Compare its fingerprint with `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` run on the VM, so you pin the real key.
4. **Environment** `production` (Settings, Environments), secrets: `DEPLOY_HOST`, `DEPLOY_USER` (`ubuntu` on Oracle, your own user on Google Cloud), `DEPLOY_SSH_KEY` (contents of the private key file), `DEPLOY_KNOWN_HOSTS`. Optionally add yourself as a required reviewer.
5. **Repository variables:** `PUBLIC_URL` (`https://<name>.duckdns.org`), `DEPLOY_PLATFORMS=linux/amd64` on Google Cloud, and finally `DEPLOY_ENABLED=true`. If the images were already published as arm64, merge any change to `main` (or run the *deploy* workflow with an empty `tag`) after setting it so amd64 images exist before the first deploy.
6. Run the **deploy** workflow from the Actions tab (leave `tag` empty). It copies the compose file, Caddyfile and scripts, runs migrations, starts the stack, and smoke tests the public URL.

### 5. First use

```bash
cd /opt/webhook-lab
./create-key.sh <your-email> --new-user
```

`--new-user` is needed only the first time: it creates your user. Afterwards leave it off, so a mistyped email is refused instead of silently creating a second, empty user. The key is shown once; keep it in a password manager.

Open `https://<name>.duckdns.org/events` and paste the key. Create a source, and an endpoint with a public `https` URL (private destinations are refused in production). For a demo, use the built-in receiver: `https://<name>.duckdns.org/hooks/demo`. It verifies the delivery's signature with that endpoint's own secret and answers `200`, or `401` if the signature does not check out. About one delivery in five gets a `503` on its first two attempts, so retries and a recovery show up on the dashboard. It never logs or stores the body (`apps/api/src/demo-receiver.ts`). To show a source on the public page, put its id in `PUBLIC_SOURCE_IDS` in `.env` and `docker compose --env-file .env -f compose.prod.yml up -d`.

### 5b. Sign in with GitHub (optional)

Replaces pasting a key into the page. The design and the reasons are in [ADR 15](decisions/0015-dashboard-login-with-github-and-session-cookies.md); everything below is reversible by configuration alone.

1. **Create the OAuth app** (GitHub, Settings, Developer settings, OAuth Apps, New). Homepage `https://<name>.duckdns.org`. Callback URL exactly `https://<name>.duckdns.org/api/v1/auth/github/callback`, and **turn wildcard redirect matching off**. Request no scopes. Generate a client secret.
2. **Configure the server.** In `/opt/webhook-lab/.env` set `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` and `PUBLIC_URL=https://<name>.duckdns.org` (all three, or none), then `docker compose --env-file .env -f compose.prod.yml up -d`. Every deploy writes the deployed `TAG` into `.env`, so a hand-run compose starts the same version. (A server last deployed before that change has `TAG=latest` there, and `latest` can be stale: prefix the command with `TAG=$(cat .deployed-tag)` once.) Nobody can sign in yet: no GitHub account is linked.
3. **Link your account** (once, on the server). Find your numeric id (`https://api.github.com/users/<login>`, field `id`), then:
   ```bash
   ./link-github.sh <your-email> <github-numeric-id>
   # or let it look the id up: ./link-github.sh <your-email> --github-login <login>
   ```
   It fails if that user does not exist, never creates one, and refuses an account linked to someone else.
4. **Sign in** in a private window: Admin, Sign in with GitHub. Your sources and events must be there (the same user).
5. **Sign in from a second browser**, and only then set `ALLOW_KEY_LOGIN=false` in `.env` and restart the api to hide the key field. Keep an SSH session open until the second sign-in has worked.

API keys keep working throughout, for scripts and `curl`. The dashboard's **Access** page lists your browser sessions and API keys and can revoke either.

| Situation | What to do |
| --- | --- |
| GitHub is down, or you lost access to the account | `ALLOW_KEY_LOGIN=true` in `.env` and restart the api, then sign in with a key (`./create-key.sh <your-email>` if you need one). |
| You want a different GitHub account | Delete the old row (`DELETE FROM user_identities WHERE provider = 'github' AND subject = '<id>'`), run `./link-github.sh` with the new id, and revoke the old account's sessions on the Access page. |
| A browser session may be stolen | Revoke it on the Access page, or `UPDATE sessions SET revoked_at = now() WHERE revoked_at IS NULL` to sign everything out. |
| The client secret leaked | Generate a new one in GitHub, update `.env`, restart the api. Existing sessions are unaffected. |
| Another person needs their own dashboard | `./create-key.sh <their-email> --new-user`, then `./link-github.sh <their-email> <their-github-id>`. They see only their own data. |

**Rollback at any step:** unset the three GitHub variables, or set `ALLOW_KEY_LOGIN=true`. The new tables are additive and harmless when unused.

### Open sign-up (optional)

By default only GitHub accounts you linked can sign in. To let anyone make an account, add `SIGNUP=open` to `.env` and run `docker compose --env-file .env -f compose.prod.yml up -d` in `/opt/webhook-lab`. Each new account is limited (`LIMIT_*`: 5 sources, 5 endpoints, 5 API keys, 1000 events a day, 7 days of history). Also in `.env`, with their defaults: `SIGNUP_MIN_ACCOUNT_AGE_DAYS=30` (the GitHub account must be at least that old), `SIGNUP_MAX_ACCOUNTS=200` and `SIGNUP_PER_ADDRESS_PER_HOUR=5`. A successful sign-up simply signs the person in. A refusal lands on `/events?login=<reason>`, which the sign-in screen explains: `new` (GitHub account too young), `full` (account cap reached), `busy` (too many from one address), `denied` (not allowed to sign in), `failed` (GitHub's reply could not be used). Check the setting took effect with `docker compose --env-file .env -f compose.prod.yml exec api printenv SIGNUP`. To close it again, set `SIGNUP=closed`; existing accounts keep working.

### Watching it

- **Is it up?** `.github/workflows/uptime.yml` checks `/api/v1/health/ready` every ten minutes (it tries four times, 20 s apart, before it fails). A failed run is emailed by GitHub to the person who last edited the schedule. Check *Settings, Notifications* on that account if no mail comes. It uses the `PUBLIC_URL` repository variable.
- **Why is it slow?** On the VM, from `/opt/webhook-lab`, run `./diagnose.sh` and read the memory, swap and restart lines. It prints no secrets. A container with `oom_killed=true` or a swap that is always full means the machine is out of memory: lower `NODE_OPTIONS=--max-old-space-size` in `.env`, or add a swap file, before looking anywhere else.

### Delivery smoke test (optional)

Every deploy already checks the pages, the API and that `/hooks/demo` answers `401` to an unsigned request. To also send a real event through the public URL after each deploy: in the dashboard create a source `smoke`, an endpoint `https://<name>.duckdns.org/hooks/demo`, and subscribe it; create an API key named `smoke`. Put the source's ingest key in the `production` environment as the secret `SMOKE_INGEST_KEY` and the API key as `SMOKE_API_KEY`. The test sends one event, waits up to 60 s for the first attempt, and passes when that attempt got a 2xx or the demo receiver's deliberate 503. A `404` or `401` there fails the deploy and rolls it back. Without both secrets the step does nothing. Each run adds one event to that account.

### 6. Backups

```bash
age-keygen -pq=false -o age-identity.txt   # on YOUR machine; keep this file safe and off the server
cp backup.env.example backup.env     # in /opt/webhook-lab: paste the public key and the R2 credentials, chmod 600
./backup.sh                           # run once by hand and look at the bucket
sed -e 's/ ubuntu / <your-user> /' -e '/keepalive.sh/d' cron.example | sudo tee /etc/cron.d/webhook-lab   # drop keepalive off Oracle
sudo touch /var/log/webhook-lab-backup.log /var/log/webhook-lab-duckdns.log
sudo chown <your-user> /var/log/webhook-lab-backup.log /var/log/webhook-lab-duckdns.log
```

Create the two log files first: the jobs run as your user, which cannot create files in `/var/log`, and cron then skips the job silently when its redirect fails. Use `-pq=false` for the age key: age 1.3 and newer generate post-quantum keys by default, and the `age` that Ubuntu 24.04 installs with apt cannot encrypt to them.

(The deploy workflow copies `backup.env.example` and `cron.example` next to the scripts, so run this after the first deploy.) Practise a restore before you need one, on a spare machine or a scratch database: `rclone copyto "$BACKUP_REMOTE/<name>" b.dump.age`, then `CONFIRM=yes ./restore.sh b.dump.age age-identity.txt`. CI proves the scripts work against Postgres 18 on every change; it cannot prove your R2 credentials or your key custody.

## Day to day

| Task | How |
| --- | --- |
| Deploy | Merge to `main`. CI passes, then images are built and shipped. |
| Roll back | Run the **deploy** workflow with `tag` set to an older commit sha. Automatic if a deploy does not come up healthy or fails the smoke test. |
| Logs | `docker compose --env-file .env -f compose.prod.yml logs -f api worker` (kept to 3 x 10 MB per container). |
| Which version | `cat /opt/webhook-lab/.deployed-tag` |
| Migrations | Run on every deploy before the api starts. They are forward-only, so a rollback runs old code on the new schema: write migrations as expand/contract. |

## If the VM is lost

A free instance can be stopped, reclaimed or lose its disk. Recovery is this document again on a new VM: repeat setup steps 1 to 4 (same `.env` values, especially `ENCRYPTION_KEY`), start Postgres only (`docker compose ... up -d postgres`), restore the latest backup, then run the deploy workflow. Expect the api to need a new IP in DNS.

## Risks

- **Google Cloud:** anything outside the Always Free limits is billed (region, disk size, traffic beyond the free amount, a reserved static IP). Keep the budget alert, and look at the billing report after the first week. 1 GB RAM means swap under spikes; a slow standard disk makes swap slower still.
- **Oracle's free tier is not a contract.** Limits changed in 2026 and instances above them were stopped. The keepalive cron exists because an instance with 95th-percentile CPU under 20% for 7 days is treated as idle; delete it if you move to a paid account.
- **One server, one copy of the data.** Backups go to a different provider (R2) and are encrypted before they leave the VM; the private key is only useful to whoever holds it, so keep it.
- **Trust in the proxy.** `TRUST_PROXY=true` is only safe because nothing but Caddy can reach the api. Do not publish port 3000.
- **Not covered by CI:** real certificate issuance, the SSH transport, R2 credentials, cron on the VM. The first deploy is the test for those.

## Releasing the client package

`@webhook-lab/client` (in `packages/client`) is published to npm by `.github/workflows/publish-client.yml` when a tag `client-v<version>` is pushed. npm trusts the workflow itself (trusted publishing), so no token is stored in GitHub, and the package gets a provenance badge.

One-time setup, by the owner:

1. Make an npm account and turn on two-factor authentication.
2. Claim the name. Try an organisation called `webhook-lab` (npm, *Add Organization*, the free plan). If it is taken, change `name` in `packages/client/package.json` to `webhook-lab-client` (no organisation needed) and update the commands in `apps/web/docs/08-client-package.md`, `apps/web/src/CliHint.tsx` and the README.
3. Add the trusted publisher: on the package's page on npmjs.com, *Settings, Trusted Publisher, GitHub Actions*; repository `adam-olser/webhook-lab`, workflow file `publish-client.yml`, no environment. If npm will not let you do this before the package exists, publish `0.1.0` once by hand (`cd packages/client && pnpm build && npm publish --access public`), then add the publisher; every later release goes through the workflow.

To release: set the new `version` in `packages/client/package.json`, merge it, then `git tag client-v<version> && git push origin client-v<version>`. The workflow refuses a tag that does not match the version, runs the client's tests, builds, and publishes. After the first release set `CLIENT_PUBLISHED = true` in `apps/web/src/CliHint.tsx` so the dashboard starts pointing new accounts at the command line.

CI checks on every pull request that the package would contain only `dist/`, `package.json`, `README.md` and `LICENSE`.
