# MURIDEEN — deployment

One server, Docker Compose, no Kubernetes and no managed database. The same files run the
temporary Azure demonstration and the permanent Netcup server; only `deploy/.env`, the env files
and the edge mode differ. Production requirements (Saleor, e-mail, payments, staff) stay in
[PRODUCTION.md](PRODUCTION.md); channel provisioning is described in
[provisioning/README.md](../../provisioning/README.md).

## 1. Architecture

```
                 Azure (demonstration)                     Netcup (permanent)
Internet ──► :80 ACME + redirect, :443 nginx         Cloudflare edge ──► tunnel ──► cloudflared
                 access gate (password)                    Access JWT checked by cloudflared
                          │                                           │
                          └───────────────► nginx ◄───────────────────┘
                     shop.<host>  studio.<host>  api.<host> (+ /media)  mail.<host>  dashboard.<host>
                          │            │             │
                   storefront:3000  studio:3001   api:8000 (2 uvicorn workers)
                                                  worker (Celery, concurrency 2) · beat (PersistentScheduler)
                                                  PostgreSQL 15 · Valkey (AOF everysec, noeviction)
```

| Network                                    | Members                                                   | Purpose                                            |
| ------------------------------------------ | --------------------------------------------------------- | -------------------------------------------------- |
| `data` (internal, no route out)            | db, cache, api, worker, beat, migrate, mailpit            | PostgreSQL and Valkey are reachable only by Saleor |
| `egress`                                   | api, worker, beat, certbot                                | outbound SMTP and webhooks                         |
| `app` (172.30.10.0/24, nginx fixed at .10) | nginx, storefront, studio, api, tools, mailpit, dashboard | HTTP between nginx and the applications            |
| `edge` (Cloudflare only)                   | cloudflared, nginx                                        | the tunnel's only way in                           |

- **Only nginx publishes ports**, and only on Azure (80/443). With Cloudflare nothing is
  published: the origin cannot be reached around Cloudflare.
- **Docker and the host firewall:** Docker routes published ports before UFW sees them. On
  Netcup a `DOCKER-USER` rule (§4) drops every new connection from the internet to a container,
  so even an accidental `ports:` entry stays unreachable.
- **Server-side calls stay on the server.** The storefront and Studio resolve the public host
  names to nginx (`extra_hosts`) and call Saleor over TLS:
  - **Azure:** Let's Encrypt certificates, which are publicly trusted.
  - **Netcup:** a Cloudflare Origin CA certificate. Node trusts it through `NODE_EXTRA_CA_CERTS`
    (`deploy/certs/trust/extra-ca.pem`).
  - No TLS verification is disabled.
- **Saleor's webhooks go to the public storefront address,** with Saleor's IP filter on. On Azure
  they come back through the VM's public IP; on Netcup through Cloudflare.
- **Client IP:**
  - nginx overwrites `X-Forwarded-For` with the real client address for every public request.
    The address comes from `CF-Connecting-IP`, trusted only from cloudflared's network.
  - The applications' own server-side calls keep the IP they forward; Studio forwards the staff
    member's IP at sign-in.
  - "Own calls" means exactly the storefront, Studio and tools containers, recognised by their
    fixed addresses. It never means the whole Docker subnet, whose gateway can carry outside
    traffic through Docker's proxy (found and fixed during the local validation).
  - Saleor reads `REAL_IP_ENVIRON=HTTP_X_FORWARDED_FOR,REMOTE_ADDR`.
- **Rate limits (nginx, per client address):**
  - pages 20 requests/s (burst 150);
  - Saleor GraphQL 30 requests/s (burst 100);
  - sign-in POSTs 10 per minute;
  - 60 concurrent connections.
  - Static build files are never limited.
  - **Why the bursts are generous:** one Studio page prefetches every sidebar link, and
    Senegalese mobile carriers put many customers behind one shared address. Tighter limits
    broke Studio's scripts during the local validation.
  - The limits stop runaway scripts, tabs and crawlers; the applications' own calls are never
    limited.
- **Security headers** on every host: HSTS, `X-Content-Type-Options`, `Referrer-Policy`,
  `Permissions-Policy` and a frame policy. Studio keeps its own stricter headers.
- **Memory limits:** 5.2 GB in total for the containers, leaving about 2.8 GB of an 8 GB server
  for Ubuntu, Docker and the page cache.

| Container | db     | cache  | api      | worker   | beat   | storefront | studio | nginx  | mailpit |
| --------- | ------ | ------ | -------- | -------- | ------ | ---------- | ------ | ------ | ------- |
| Limit     | 768 MB | 256 MB | 1,280 MB | 1,024 MB | 384 MB | 768 MB     | 512 MB | 128 MB | 128 MB  |

### Access control

|                                    | Azure demonstration                                                                                                                                  | Netcup (permanent)                                                                                                                                                                        |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Storefront, API, media             | **Access gate:** one shared password (HTTP Basic on `/__access`), then a random-token cookie for every host. Webhook paths are exempt (HMAC-signed). | Public after launch. **Before launch:** Cloudflare Access on the storefront and `www`, with a Bypass for Saleor's signed webhook paths (§7). The API and media stay reachable.            |
| Studio                             | Access gate **and** Studio's own staff sign-in                                                                                                       | **Cloudflare Access**: cloudflared validates the Access JWT (signature, audience, expiry), and nginx accepts Studio only from cloudflared's network. Studio's staff sign-in also applies. |
| Mailpit                            | Access gate                                                                                                                                          | Not deployed                                                                                                                                                                              |
| Saleor Dashboard (`admin` profile) | Access gate **plus** the administrator IP allowlist (`ADMIN_ALLOW_CIDR`)                                                                             | **Not routed** through the tunnel. Started on demand and reached through SSH port forwarding only (§7).                                                                                   |
| SSH                                | Azure firewall (NSG): your IP only                                                                                                                   | Key only, root login off, one administration user. UFW allows SSH only (rate limited); Fail2ban.                                                                                          |

**Gate cookie:**

- `murideen_access`, set on the parent domain: `Secure`, `HttpOnly`, `SameSite=Lax`, 7 days.
- The merchant signs in once, from any network, mobile data included.
- Rotating `DEMO_ACCESS_TOKEN` and restarting nginx signs everyone out.

## 2. Images

| Image                                 | Tag                           | Built by                                                                                  |
| ------------------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------- |
| `ghcr.io/<owner>/murideen-studio`     | `<sha>`                       | `studio/Dockerfile` (environment-independent)                                             |
| `ghcr.io/<owner>/murideen-tools`      | `<sha>`                       | `studio/Dockerfile --target tools` (provisioning)                                         |
| `ghcr.io/<owner>/murideen-storefront` | `<sha>-azure`, `<sha>-netcup` | `deploy/ci/build-storefront.sh` (one per environment: `NEXT_PUBLIC_*` are fixed at build) |

- **Code generation** uses the pinned schema snapshot `schema/saleor-3.23.51.graphql`
  (`SALEOR_SCHEMA_FILE`). Re-export it on any Saleor upgrade.
- **The storefront build prerenders pages** that read the channel from Saleor.
  `build-storefront.sh` starts a throwaway Saleor (the pinned image), provisions the base
  `murideen` channel in it, and builds against it:
  - the environment's real API host name points at `127.0.0.1` for the build only;
  - TLS comes from a throwaway CA passed as a BuildKit secret, never stored in a layer.
- **`deploy.sh` purges the storefront cache after every deploy,** so build-time data is never
  served.
- **No secret is in any image.** Env files are mounted at runtime only.
- **Reproducible:** base images pinned by digest, `pnpm install --frozen-lockfile`, pinned schema,
  and the commit recorded in the `org.opencontainers.image.revision` label.

## 3. CI/CD

- `.github/workflows/ci.yml` runs the storefront and Studio verify suites on every push and pull
  request.
- `.github/workflows/images.yml` is started by hand (Actions › Images › environment) and pushes
  linux/amd64 images to GHCR.
  - Set `SHOP_HOST` and `API_HOST` as variables on the GitHub environments `azure` and `netcup`.
  - Check once that the three packages are **private** (GitHub › Packages › Package settings).
- **Deployment is manual on the server, and running the script is the approval.** GitHub has no
  SSH access to the server.

  ```bash
  cd /opt/murideen/deploy
  echo <read-only GHCR token> | docker login ghcr.io -u <github-user> --password-stdin   # once
  ./scripts/deploy.sh ghcr.io/<owner>/murideen-studio:<sha> ghcr.io/<owner>/murideen-storefront:<sha>-netcup
  ```

  `deploy.sh` proceeds in this order:
  1. migrations (a no-op while Saleor is pinned);
  2. Saleor;
  3. storefront;
  4. Studio is **stopped, then started** (never two Studio processes);
  5. nginx;
  6. cache purge;
  7. health checks.

  Every release is appended to `deploy/.release-history`.

- **Rollback:** `./scripts/rollback.sh` redeploys the previous line of the history, then records
  that as the newest line, so running it twice returns to the newer release. Saleor is pinned and
  the applications keep no database, so a rollback never touches data.
- **Removed upstream workflows:**

  | Workflow                      | Why it was removed                                                                              |
  | ----------------------------- | ----------------------------------------------------------------------------------------------- |
  | `check-licenses.yaml`         | Used Saleor's private action `saleor/saleor-internal-actions`, which this repository cannot run |
  | `e2e-preview.yml`, `lint.yml` | Triggered by Vercel deployments                                                                 |
  | `update_types.yml`            | Pulled Saleor's latest schema, which contradicts the pin                                        |
  | `build.yml`                   | Built against Saleor's public demo API                                                          |

  The license obligations are unchanged: `LICENSE` and its notice stay.
  `agent-skills.yml` is kept.

## 4. First installation (any server)

1. **Packages** (Ubuntu 24.04 on Azure, Debian 13 on Netcup): Docker Engine with the Compose
   plugin from Docker's official apt repository, `openssl`, `python3`. `/etc/docker/daemon.json`
   rotates logs (`json-file`, 10 MB × 5) and sets `live-restore` and `no-new-privileges`.
2. **Firewall:** 80/443 open only on Azure; nothing inbound on Netcup except SSH.
   - **Netcup server baseline:** security updates applied, a 2 GB swap file, an administration
     user with key-only SSH (root login and passwords off), `ufw limit 22/tcp`, Fail2ban (systemd
     backend) and `unattended-upgrades` for Debian security updates, without automatic reboots.
   - **Docker bypasses UFW for published ports.** Append this to `/etc/ufw/after.rules` and
     `/etc/ufw/after6.rules` (`eth0` = the uplink), then `sudo ufw reload`:

     ```
     *filter
     :DOCKER-USER - [0:0]
     -A DOCKER-USER -i eth0 -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
     -A DOCKER-USER -i eth0 -j DROP
     -A DOCKER-USER -j RETURN
     COMMIT
     ```

     Containers keep their outbound access (replies are `ESTABLISHED`). Check from outside with a
     throwaway `docker run -p 18081:80 nginx`: the port must stay closed, also after a reboot.

3. **Configuration:**
   - Clone the repository, or copy `deploy/` only, to `/opt/murideen`.
   - `cp deploy/.env.example deploy/.env`, then fill in the host names, edge mode and image tags.
   - `./scripts/generate-secrets.sh` creates every env file with fresh secrets and asks for the
     demonstration password on Azure.
   - `cp env/provisioning.env.example env/provisioning.env` (SMTP: Mailpit on Azure).
4. **Edge:**
   - **Azure:** `docker compose up -d nginx`, then `./scripts/azure-tls.sh`.
   - **Netcup:** `cloudflared/config.yml` and the tunnel credentials (§7), plus the Origin CA
     certificate in `certs/tls/origin.pem|key` and its root in `certs/trust/extra-ca.pem`.
     cloudflared runs as uid 65532 in its container: `chgrp 65532` and `chmod 640` its two files
     (the same trap as the Azure htpasswd file).
   - **Netcup e-mail:** `generate-secrets.sh` writes a Brevo `EMAIL_URL` placeholder in
     `env/saleor.env`: fill in the SMTP login (`@` may be written `%40`) and key.
   - **Brevo port 2525 (STARTTLS), not 587:** Netcup filters outbound SMTP on ports 25, 465 and
     587 (connections time out, whatever the destination; UFW allows all outbound traffic).
     Brevo also listens on 2525 with the same certificate and STARTTLS. `EMAIL_URL`
     (`…@smtp-relay.brevo.com:2525/?tls=True`) and `SMTP_PORT=2525` in `env/provisioning.env`
     both use it. Test without logging in or sending:
     `openssl s_client -starttls smtp -connect smtp-relay.brevo.com:2525 -verify_return_error -verify_hostname smtp-relay.brevo.com`.
5. **Deploy and create the owner:**
   - `./scripts/deploy.sh <studio-image> <storefront-image>`.
   - `docker compose run --rm api python manage.py createsuperuser` creates the owner (you type
     the password).
6. **Provision:**
   - `./scripts/provision.sh base --fresh-install`. It asks for the owner sign-in and creates and
     then deletes a temporary app token.
   - Copy the printed `STUDIO_PAYMENT_GROUP_IDS`, and the owner's user ID, into `env/studio.env`.
   - `docker compose up -d studio`.
7. **Check:** `./scripts/provision.sh verify` and `./scripts/healthcheck.sh`.
8. **Backups (Netcup):** `env/backup.env` (R2) and the password file, then
   `./scripts/install-backup-timers.sh` (§10).

## 5. Azure demonstration, then preparation, then migration

| Day | Step                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Demonstration.** Fresh install (§4) + `./scripts/provision.sh demo`: fictional products without photos, `@example.com` customers, delivery areas, pickup and payment details all labelled « démo » / « COMPTE FICTIF ». All e-mails go to Mailpit (`mail.<host>`, behind the gate). No real transaction is possible: the payment numbers are fictional and nothing reaches a real inbox.                                                                                                                                                                                                                                                     |
| 2   | **Clean preparation store** (if the merchant approves). `./scripts/reset-to-clean.sh --yes` backs up the demonstration, then replaces the database and media with an empty Saleor. Then `createsuperuser`, `deploy.sh`, `./scripts/provision.sh base --fresh-install` (no demo). Nothing fictional remains.                                                                                                                                                                                                                                                                                                                                    |
| 2–5 | **The merchant prepares the real store on Azure:** products, photos, prices, SKUs, **initial stock**, categories, collections, banners, About page, delivery areas and prices, pickup, free delivery threshold, contact details, payment numbers (her real numbers are typed only now and never used for a transaction on Azure), prepared promotions. No real sale: the gate keeps the site private. Avoid test orders. If any were placed, `./scripts/purge-test-data.sh --yes` removes orders, checkouts, payments, issued gift cards and customers with Saleor's own `clearorders` command. The catalogue, stock levels and settings stay. |
| 2–5 | **In parallel:** Netcup server installed (§4) with Cloudflare (§7), validated on an empty database.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 6   | **Migration** (§6).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

### Why a full database migration and not a selective export

The merchant's work spans Saleor's catalogue, stock, Studio's channel settings (delivery,
pickup, payment numbers, banners, About page, contact), promotions, media and the e-mail
configuration.

- **Selective export/import** would need custom code for each of those data types, and every
  gap would be lost work.
- **Moving the PostgreSQL dump and the media** carries everything, byte for byte, with
  Saleor's own tools (`pg_dump`/`pg_restore`).

Two things make that move safe:

- the preparation database starts clean on day 2, so no fictional data travels;
- environment-specific values (URLs, webhooks, SMTP, secrets) are re-applied on Netcup by the
  idempotent provisioning.

The selective export was therefore not built.

## 6. Migration Azure → Netcup (day 6)

1. **Announce a short maintenance window** (about 30 minutes). The merchant stops editing.
2. **Final backup on Azure:** `./scripts/backup.sh --final`. It stops Studio, the storefront,
   the worker and beat, then dumps the database, media and configuration into the encrypted
   restic repository. The applications stay stopped, so nothing can change after the dump.
3. **Copy the restic repository to Netcup** (`rsync -a`). It is encrypted, and the password
   travels separately through the password manager. Keep a copy on your Mac.
4. **Restore on Netcup** (already installed per §4):
   - `./scripts/restore.sh <snapshot> --yes`. **Do not** use `--with-config`: Netcup keeps its
     own URLs, secrets and SMTP settings.
   - `./scripts/provision.sh base` updates the webhooks to the Netcup URLs and secrets, and the
     e-mail plugin to Brevo with the templates rebuilt for the real domain. The merchant's
     settings are kept.
   - `./scripts/provision.sh rewrite-urls` with
     `REWRITE_ORIGINS="https://api.<azure-host>=>https://api.<domain>,https://shop.<azure-host>=>https://<domain>"`
     rewrites media URLs held in « Ma vitrine » settings.
   - `./scripts/provision.sh verify` fails if any setting or template still points at Azure,
     sslip.io or localhost.
5. **The merchant checks her store on Netcup:**
   - products, photos, prices, stock;
   - homepage and About page;
   - delivery areas, prices, pickup, free delivery;
   - contact details and payment numbers;
   - prepared promotions.
6. **Launch test:** PRODUCTION.md §8, the controlled Brevo send, DNS and Access checks.
7. **Rollback** (Netcup not validated): Azure is untouched. Start it again with
   `docker compose up -d` and fix Netcup. **Azure resources are deleted only after the merchant
   approves the Netcup store** (§8).

## 7. Cloudflare (permanent)

Your Cloudflare account handles:

- the registrar;
- DNS;
- Zero Trust (Tunnel and Access);
- Email Routing for incoming business mail.

Brevo SMTP sends the transactional e-mails (PRODUCTION.md §1).

1. **Tunnel:**
   - `cloudflared tunnel create murideen` gives you the credentials JSON; copy it to
     `deploy/cloudflared/`.
   - Write `config.yml` from the example: one ingress rule per host name, all pointing at
     `http://nginx:80`.
2. **Access first, DNS second.** Create the Access applications below before routing any host
   name, so nothing is ever reachable without them.
3. **Access:**
   - **Studio:** one self-hosted application for `studio.<domain>` (allowed e-mails: the team).
     Copy its AUD tag and your team name into `originRequest.access`: cloudflared then refuses
     any request without a valid Access token.
   - **Before launch:** one self-hosted application for `<domain>` and `www.<domain>` (same
     allowlist), plus a second application on the paths `<domain>/api/revalidate` and
     `<domain>/api/webhooks/*` with a **Bypass** policy (the more specific path wins). Saleor's
     worker calls those paths through Cloudflare, HMAC-signed; the delivery-area filter is
     synchronous, so blocking it breaks delivery at checkout. Delete the pre-launch application
     at launch.
   - `api.<domain>` stays outside Access: browsers load media from it, and the API needs a token
     for anything private.
4. **DNS:** route `<domain>`, `www.<domain>`, `api.<domain>` and `studio.<domain>` to the tunnel
   (`cloudflared tunnel route dns murideen <host>`). `www` is redirected to the apex by nginx
   (`WWW_HOST`).
   - **The Saleor Dashboard is never routed.** When needed, start it, reach it through SSH port
     forwarding, then stop it:

     ```bash
     docker compose --profile admin up -d dashboard
     docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' murideen-dashboard-1
     # on your Mac, with that address; then open http://localhost:9000
     ssh -N -L 9000:<dashboard-ip>:80 <admin>@<server>
     docker compose stop dashboard
     ```

5. **Origin certificate:** create a Cloudflare Origin CA certificate (RSA) covering `<domain>`
   and `*.<domain>`. Cloudflare shows the private key once: write it straight to the server.
   - Save it as `certs/tls/origin.pem` and its key as `certs/tls/origin.key`.
   - Save the Origin CA root as `certs/trust/extra-ca.pem`. `generate-secrets.sh` sets
     `NODE_EXTRA_CA_CERTS=/certs/trust/extra-ca.pem` in the storefront and Studio env files.
6. **SSL/TLS and WAF:**
   - SSL/TLS mode Full (strict), Always Use HTTPS, minimum TLS 1.2.
   - Skip WAF challenges for `/api/revalidate` and `/api/webhooks/*` on the storefront host.
     These are Saleor's HMAC-signed calls.
   - **Keep Bot Fight Mode off.** On the free plan it cannot be skipped for those paths.

## 8. Teardown checklist (Azure)

Only after the merchant has approved the Netcup store:

1. **Last backup:** `./scripts/backup.sh`, then copy the restic repository to your Mac and
   check it with `restic snapshots`.
2. **Delete the resource group:** Azure Portal › Resource groups › the MURIDEEN group ›
   **Delete resource group**. That removes the VM, OS disk, network interface, public IP,
   network security group and virtual network together.
3. **Look for leftovers:** search « All resources » for any disk, snapshot, public IP or
   Network Watcher left behind.
4. **Check costs:** Cost Management › Cost analysis the next day should show no running
   resources. Remove any budget alert.
5. **Revoke access:**
   - the GHCR token used on the VM;
   - the gate password, which is no longer valid;
   - the VM's SSH key, removed from your `~/.ssh/known_hosts`.

## 9. Azure VM used for the demonstration

**Standard_D2s_v4** (Spain Central): 2 vCPUs, **not burstable** (no CPU credits), 8 GiB,
x86_64, Ubuntu Server 24.04 LTS.

- **CPU:** the local measurements fit — 2.15 GB of container memory and about 2 cores for the
  storefront at saturation (30 simultaneous clients). Sustained load is limited by the 2 vCPUs,
  never throttled by credits.
- **Images:** still never built on the VM. GitHub Actions builds them for linux/amd64, the
  VM's architecture.
- **No local temporary disk on v4 sizes:** everything lives on the OS disk. Use at least 64 GiB
  (Ubuntu images default to 30 GiB). Add a 2 GiB swap file as a safety margin, since Azure's
  Ubuntu images ship without swap.
- **Public IP:** must be **static**. The sslip.io host names, the certificate and the storefront
  image all contain it.
- **TLS:** `sslip.io` is not on the Public Suffix List, so Let's Encrypt's weekly limit for it
  may be shared with other users. Always run `./scripts/azure-tls.sh --dry-run` first (staging).
  If production issuance is refused for rate limits, wait for the weekly window; or switch to
  another free ACME CA, which needs a free account, so ask first.

## 10. Backups and restore test (Netcup)

- **Target:** Cloudflare R2, through restic's S3 backend (`env/backup.env.example`): a private
  bucket and an API token limited to it (Object Read & Write). Restic encrypts everything before
  upload; the repository password lives in a file outside `deploy/`
  (`~/.config/murideen/restic-password`, 600) and in your password manager.
- **Schedule** (`./scripts/install-backup-timers.sh`, systemd timers run as the administration
  user):
  - database every 6 hours (00:15, 06:15, 12:15, 18:15 UTC): `backup.sh --scope db`;
  - media daily (03:45 UTC): `backup.sh --scope media`;
  - missed runs start at the next boot; runs never overlap (lock file).
  - Status: `systemctl list-timers 'murideen-backup*'`; logs: `journalctl -u 'murideen-backup@*'`.
- **Every snapshot carries the configuration** (env files, certificates, tunnel credentials): it
  is encrypted, small and deduplicated.
- **Retention**, per scope: the last 8 runs, then 14 daily, 8 weekly and 12 monthly snapshots;
  `final` snapshots are kept for good. Unused data is pruned on the daily runs.
- **Netcup's automatic snapshots** stay on as an extra recovery layer only: they copy a running
  database disk, so the restic dumps are the reliable restore point.
- **Integrity:** `./scripts/backup.sh --check` (repository structure plus 5% of the data).
- **Monthly, by hand (never scheduled): `./scripts/backup.sh --check`, then
  `./scripts/restore-test.sh`.** The restore test:
  - fetches the newest database snapshot (scope `db` or `full`) and the newest media snapshot
    (`media` or `full`) from R2, the same way `restore.sh` does;
  - restores them into a **separate, throwaway Compose project** (`murideen-rt`): its own
    PostgreSQL and volumes, an internal network (no internet, no published port), checked
    before anything is restored;
  - compares with the live system: row counts of every table, media file count, Saleor reading
    the restored database (migrations, staff, channel, app, webhooks, e-mail plugin and its 14
    templates) and the configuration files in the snapshot (checksums only);
  - deletes everything it created, also on failure. It fails when the restore itself fails,
    when Saleor cannot read the restored database, when the table lists differ or when the
    restore holds more media than live. Row counts changed by activity since the snapshot (new
    orders, sessions) are listed, not failed: judge them by hand.
  - **Isolation:** the live database, media and env files are only read; `restore.sh`, which
    replaces this server's data, is never called; the Saleor read-back uses throwaway secrets.
    Nothing secret is printed. Takes about 20 seconds on an empty store; plan a few minutes
    once the catalogue and photos are in.
  - Record the date and the result (PASSED, duration, snapshot dates) in the operations log.
- **A real restore** (`./scripts/restore.sh latest --yes`) replaces this server's database and
  media: only for an actual recovery, or on a server that holds no live data.
- **Before launch (done 2026-12-29):** first full backup, `--check` with a 100% read-back, and the
  isolated restore test passed (148 tables and 2,309 rows identical, 14 templates).
