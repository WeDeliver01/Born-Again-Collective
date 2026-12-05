# Runbook

## What runs where

| Piece              | Where                                                                                                                                                                         |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Database and auth  | Supabase project (hosted)                                                                                                                                                     |
| `web` container    | VPS, `127.0.0.1:3100`, behind the server's existing reverse proxy                                                                                                             |
| `worker` container | VPS, no port. Unpaid-order expiry, emails and WhatsApp, abandoned bag reminders, review requests, courier tracking, log clean-up                                              |
| Secrets            | Server `.env` holds only the database URL, Supabase public values and `APP_ENCRYPTION_KEY`. Payment, courier, email and WhatsApp keys are entered in **Admin > Integrations** |

## First deploy

From PowerShell on your machine:

```powershell
ssh root@bornagaincollective.co.za
```

Then on the VPS:

```bash
sudo mkdir -p /opt/born-again-collective && sudo chown $USER /opt/born-again-collective
git clone https://github.com/WeDeliver01/Born-Again-Collective.git /opt/born-again-collective
cd /opt/born-again-collective
cp .env.example .env
nano .env
```

Fill in `.env`:

| Variable                               | Where to find it                                                                                                                       |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_URL`                              | The store's public URL                                                                                                                 |
| `NEXT_PUBLIC_SUPABASE_URL`             | Supabase > Settings > API > Project URL                                                                                                |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase > Settings > API Keys > Publishable key                                                                                       |
| `DATABASE_URL`                         | Supabase > Connect > Session pooler connection string (port 5432), with your database password                                         |
| `APP_ENCRYPTION_KEY`                   | Run `openssl rand -base64 32` once. **Store a copy offline.** Without it, saved integration keys cannot be read and must be re-entered |
| `SITE_INDEXING`                        | `off` while the store runs on a temporary address (search engines told to stay away). `on` or absent for the real domain               |
| `WEB_PORT`                             | Optional. Local port for the web container, default 3100                                                                               |

Then:

```bash
chmod 600 .env
./scripts/deploy.sh
```

### Point the domain at it

The web container listens on `127.0.0.1:3100`. Add a site in the server's existing reverse proxy
(CloudPanel: _Add Site > Create a Reverse Proxy_ with `http://127.0.0.1:3100`; plain nginx: a
`proxy_pass http://127.0.0.1:3100;` server block) and issue the TLS certificate there.
If Cloudflare is in front, set SSL to _Full (strict)_.

The proxy must pass the original host name and the real client address. Without the host name,
every form on the site fails with an "invalid origin" error. CloudPanel's reverse proxy template
already sends these; on plain nginx the `location /` block needs:

```nginx
proxy_set_header Host $host;
proxy_set_header X-Forwarded-Host $host;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
client_max_body_size 40m;
```

The proxy must pass the real client address in `X-Real-IP`. BobPay payment notifications are
accepted only from BobPay's published address, so without this header every BobPay payment is
rejected. CloudPanel and most nginx templates already do this; check for these lines in the site's
`location /` block:

```nginx
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
```

If Cloudflare proxies the domain, `$remote_addr` is a Cloudflare address. Either set the BobPay
notification URL to bypass Cloudflare, or enable nginx's `real_ip` module with Cloudflare's ranges
and `real_ip_header CF-Connecting-IP;` so `$remote_addr` is the true sender.

### Running on a temporary address first

The store's domain is `bornagaincollective.co.za`. Before it was connected the store ran on `shop.operandis.co.za`;
these steps apply to any temporary address used the same way. Nothing in the code names a domain: everything follows `APP_URL`.

1. **DNS**: an `A` record for the temporary host pointing at the VPS IP.
2. **Reverse proxy**: a site for the temporary host forwarding to `http://127.0.0.1:3100`, with a
   TLS certificate (see above).
3. **`.env`**:

   ```bash
   APP_URL=https://shop.operandis.co.za
   SITE_INDEXING=off
   ```

   `SITE_INDEXING=off` makes `robots.txt` block all crawlers and adds `X-Robots-Tag: noindex` to
   every response, so search engines do not list the temporary address.
4. `./scripts/deploy.sh`.
5. **Supabase > Authentication > URL Configuration**: Site URL is the temporary address; add
   `https://shop.operandis.co.za/**` to Redirect URLs.
6. **Admin > Integrations**: press _Register with Yoco_; set the WhatsApp
   notification URL from its card (they show the temporary address).

The site is fully live on the temporary address: real payments, real emails. Links in emails sent
from it point at the temporary address.

### Moving to the real domain

1. DNS for `bornagaincollective.co.za` and `www.bornagaincollective.co.za` points at the VPS; add a reverse proxy site for it with TLS
   covering both names. `www` redirects to `bornagaincollective.co.za`.
2. `.env`: `APP_URL=https://bornagaincollective.co.za`, and `SITE_INDEXING=on` (or delete the line).
3. `./scripts/deploy.sh`.
4. Supabase URL Configuration: Site URL becomes the real domain; add `https://bornagaincollective.co.za/**`
   to Redirect URLs. Keep the temporary entry for a week, then remove it.
5. **Admin > Integrations > Yoco**: press _Register with Yoco_ again. This registers the new
   address and removes the old registration.
6. Update the notification URL in the Meta app (WhatsApp) to the one now shown on its card.
7. Change the temporary site in the reverse proxy to send visitors to the real domain, so links in
   emails already sent keep working. In CloudPanel, replace its vhost `location /` with, or on plain
   nginx use:

   ```nginx
   location / { return 301 https://bornagaincollective.co.za$request_uri; }
   ```

   Do this after steps 5 and 6, so no payment notification is still addressed to the old host.
   Reminder and review links carry their own signature, so they keep working on the new domain.
   Sign-ins and bags are tied to the address, so anyone signed in on the temporary address signs in
   again, and a bag left there comes back through its reminder link.
8. Run the smoke test against the real domain (see below).

### Payment gateways

Keys are entered in **Admin > Integrations**, never in `.env`.

- **Yoco**: save the secret key, then press _Register with Yoco_. That registers
  `APP_URL/api/webhooks/yoco` and stores the signing secret Yoco returns. `APP_URL` must be https.
- **BobPay**: save the account code, API token and passphrase. The notification URL
  (`APP_URL/api/webhooks/bobpay`) is sent with each payment; nothing to register.
- Before taking real orders, place one low value live order with each gateway, check it turns
  paid in **Admin > Orders**, then refund it (Yoco from the order page; BobPay by hand from the
  BobPay dashboard, then record it as a manual refund).

Every notification is stored in **Admin > Logs > Webhooks** before it is processed. A rejected or
failed one (for example while the signing secret was wrong) can be replayed from there after the
cause is fixed.

### Delivery

Pudo is the only courier, to the customer's door or a Pudo locker. The Courier Guy was removed;
its old orders still show, but are tracked on The Courier Guy's own site. To rewrite store copy that
still names The Courier Guy (policy pages, home page, FAQs, announcements, message templates), run
once on the server; each live page changed gets a new version you can restore from Pages, and
anything it cannot rewrite safely is listed for you to edit:

```bash
docker compose -f compose.prod.yml run --rm migrate node dist/scripts/pudo-copy.mjs --dry-run
docker compose -f compose.prod.yml run --rm migrate node dist/scripts/pudo-copy.mjs
```

- **Settings > Store profile**: the store address and phone. A Pudo courier collects from this
  address (unless you drop parcels at a locker), so Pudo quotes and bookings need it.
- **Admin > Business rules > Shipping**: studio pickup address and hours, and Pudo flat rates:
  the locker price and the door price per province (used when Pudo does not answer, and as the
  prices without a Pudo API key).
- **Admin > Integrations > Pudo**: the Pudo API key. Sandbox mode uses Pudo's sandbox and
  needs a sandbox key. With it on, customers search Pudo's lockers at checkout and pay Pudo's live
  price plus your markup.
- **Admin > Business rules > Shipping > Pudo**: switch Pudo delivery on, choose whether a courier
  collects from the store address or you drop parcels at a locker (enter its code), and set the
  markup: a percentage, a fixed amount per order, and the step to round up to. The markup applies
  to locker and door prices.
- **Booking Pudo**: on a paid locker or Pudo door order, _Book Pudo_ shows Pudo's price now against what the
  customer paid, then books it. Print the waybill or sticker from the shipment. For drop-off, the
  PIN to open the locker door is shown on the shipment. Tracking is checked on the courier schedule.
- **Without a Pudo API key**, book orders in the Pudo app, then use _Mark shipped_ on the
  order with Pudo's tracking number. The customer is emailed.

### Email

Set up **Resend** (recommended) or **SMTP** in **Admin > Integrations**, then open **Admin >
Notifications**, open any template and press _Send a test_. The test goes to the support email in
**Settings > Store profile**. With no email provider, orders still work but customers get no
emails, and **Admin > Logs** shows a warning for each one.

### WhatsApp (optional)

1. In Meta Business, create the app and a system user token with `whatsapp_business_messaging`.
2. Submit message templates and wait for approval:
   - bag reminder, body with `{{1}}` the first name and `{{2}}` the bag link;
   - order shipped (optional), body with `{{1}}` first name, `{{2}}` order number, `{{3}}` tracking
     link.
3. **Admin > Integrations > WhatsApp**: phone number ID, token, the template names and their
   language code, the app secret, and a verify token you make up. Switch it on.
4. In the Meta app, _WhatsApp > Configuration_: paste the notification URL shown on the
   integration card as the callback URL, with the same verify token, and subscribe to `messages`.
   Customers who reply STOP are then opted out.

Only customers who ticked the WhatsApp box at checkout are messaged.

### Before opening

- **Admin > Design > Pages**: read the terms, returns, privacy and shipping pages, change what
  does not fit, and publish each one. The dashboard checklist marks them done.
- **Admin > Business rules > Marketing**: abandoned bag reminders are on by default (email after
  1 hour and 1 day, WhatsApp after 1 hour). Turn them off there if you prefer.
- Work through `docs/GO-LIVE.md`.

### Supabase settings

- **Authentication > URL Configuration**: Site URL = `APP_URL`; add `APP_URL/**` to Redirect URLs.
- **Authentication > Sign In / Providers**: Email on. Turn off _Allow new users to sign up_ only
  if you want accounts by invitation; customers need it on.
- **Authentication > Multi-Factor**: TOTP enabled.
- **Authentication > Emails > Magic Link**: customers sign in with a link or a code from this
  email. Replace the body so it carries both, and so the link works on any device:

```html
<h2>Sign in to Born Again Collective</h2>
<p><a href="{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=email&next=/account">Sign in</a></p>
<p>Or enter this code: <strong>{{ .Token }}</strong></p>
<p>If you did not ask for this, ignore this email.</p>
```

Use the same body for _Confirm signup_ with `type=signup` in the link.

- **Authentication > SMTP Settings**: set up your own SMTP sender. The built-in sender only
  delivers to team members and a few emails an hour.
- **Google sign-in** (optional): create an OAuth client in Google Cloud (Web application, redirect
  URI `https://YOUR-PROJECT.supabase.co/auth/v1/callback`), paste the client id and secret in
  Supabase under _Sign In / Providers > Google_, then switch on _Show Sign in with Google_ in
  **Admin > Business rules > Customers**.

### Customer data (POPIA)

- **Admin > Customers > a customer > Privacy** downloads everything held about them (an access
  request) and erases their personal details. Erasing needs your password again and is refused
  while one of their orders is still in progress. Order numbers, items and amounts stay for the
  accounting records the tax law requires; names, contact details, addresses, wishlist, message
  recipients and review names are removed.
- Customers can download their own data and delete their account from **Account > Your details**.
- Erasing also deletes their Supabase sign-in through the database connection. If that is not
  allowed, **Admin > Logs** shows a warning: delete the user by hand in Supabase, Authentication,
  Users.

### Create the admin account

1. Supabase > Authentication > Users > _Add user_: your email and a strong password, _Auto confirm_.
2. On the VPS:

```bash
docker compose -f compose.prod.yml run --rm migrate node dist/scripts/grant-admin.mjs you@example.com
```

3. Sign in at `APP_URL/admin`, then **Settings > Two-factor authentication**.

## Every deploy after that

```powershell
ssh root@bornagaincollective.co.za "cd /opt/born-again-collective && ./scripts/deploy.sh"
```

The script pulls `main`, builds the image, applies migrations, restarts `web` and `worker`, and
waits for `/api/health`.

Then, from your machine, run the smoke tests against the live site. They browse, fill a bag and open
checkout, check accessibility and the security headers, and never place an order. First time only:

```powershell
pnpm install
pnpm exec playwright install chromium
```

Each time:

```powershell
$env:E2E_BASE_URL = "https://bornagaincollective.co.za"; pnpm e2e
```

## Day to day

| Task            | Command (on the VPS, in `/opt/born-again-collective`)                                                                |
| --------------- | -------------------------------------------------------------------------------------------------------------------- |
| Status          | `docker compose -f compose.prod.yml ps`                                                                              |
| Web logs        | `docker compose -f compose.prod.yml logs -f --tail=100 web`                                                          |
| Worker logs     | `docker compose -f compose.prod.yml logs -f --tail=100 worker`                                                       |
| Restart         | `docker compose -f compose.prod.yml restart web worker`                                                              |
| Roll back       | Revert the bad commit on `main` (`git revert <commit>`), push, then run the deploy                                   |
| Remove an admin | `docker compose -f compose.prod.yml run --rm migrate node dist/scripts/grant-admin.mjs someone@example.com --revoke` |

Failed background jobs, webhook history, provider API calls and the audit trail are all in
**Admin > Logs**. Dead jobs can be retried from there.

## Backups

`scripts/backup.sh` writes two files to `/opt/backups/bac` (change with `BACKUP_DIR`) and keeps 14
days (`BACKUP_KEEP_DAYS`):

- `db-<time>.dump`: the store's tables and migration history (`pg_dump` custom format);
- `media-<time>.tar.gz`: the product photo volume.

Supabase's own daily backups cover sign-in accounts; check they are on for the project's plan.

Run it nightly from cron on the VPS (`crontab -e`):

```bash
17 2 * * * cd /opt/born-again-collective && ./scripts/backup.sh >> /var/log/bac-backup.log 2>&1
```

Copy the folder off the server too (for example `rclone` to cloud storage, or pull it to your
machine with `scp`): a backup on the same disk does not survive losing the disk.

### Restoring

Into an empty database (a new Supabase project, or after a disaster):

```bash
docker run --rm -i --network host -e DATABASE_URL postgres:17-alpine \
  pg_restore --dbname "$DATABASE_URL" --no-owner --no-privileges < /opt/backups/bac/db-<time>.dump
docker compose -f compose.prod.yml run --rm migrate
```

One error, `schema "public" already exists`, is expected. The migrate step should report nothing to
apply. Photos:

```bash
docker run --rm -v born-again-collective_media:/media -v /opt/backups/bac:/in alpine \
  tar -xzf /in/media-<time>.tar.gz -C /media
```

If the restore went into a new Supabase project, create your admin user again and run
`grant-admin`; customers simply sign in again with their email and are linked to their history.
Integration keys open only with the same `APP_ENCRYPTION_KEY`.

## Rotating the encryption key

1. Generate a new key. Put the **old** one in `APP_ENCRYPTION_KEYS_PREVIOUS` and the new one in `APP_ENCRYPTION_KEY`.
2. Deploy. Everything still opens.
3. In Admin > Integrations, save each integration once (blank secret fields keep their values; saving re-encrypts with the new key).
4. Remove `APP_ENCRYPTION_KEYS_PREVIOUS` and deploy again.
