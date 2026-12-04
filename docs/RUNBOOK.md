# Runbook

## What runs where

| Piece              | Where                                                                                                                                                                         |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Database and auth  | Supabase project (hosted)                                                                                                                                                     |
| `web` container    | VPS, `127.0.0.1:3100`, behind the server's existing reverse proxy                                                                                                             |
| `worker` container | VPS, no port. Unpaid-order expiry, reminders, courier retries, log clean-up                                                                                                   |
| Secrets            | Server `.env` holds only the database URL, Supabase public values and `APP_ENCRYPTION_KEY`. Payment, courier, email and WhatsApp keys are entered in **Admin > Integrations** |

## First deploy

From PowerShell on your machine:

```powershell
ssh you@your-vps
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
ssh you@your-vps "cd /opt/born-again-collective && ./scripts/deploy.sh"
```

The script pulls `main`, builds the image, applies migrations, restarts `web` and `worker`, and
waits for `/api/health`.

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

## Rotating the encryption key

1. Generate a new key. Put the **old** one in `APP_ENCRYPTION_KEYS_PREVIOUS` and the new one in `APP_ENCRYPTION_KEY`.
2. Deploy. Everything still opens.
3. In Admin > Integrations, save each integration once (blank secret fields keep their values; saving re-encrypts with the new key).
4. Remove `APP_ENCRYPTION_KEYS_PREVIOUS` and deploy again.
