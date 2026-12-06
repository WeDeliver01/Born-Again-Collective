# Go-live checklist

Work down the list in order. Each step says where to do it. The runbook (`docs/RUNBOOK.md`) has
the detail behind each one.

## 1. Server

- [ ] `.env` filled in on the VPS, `chmod 600 .env`. A copy of `APP_ENCRYPTION_KEY` stored offline.
- [ ] `./scripts/deploy.sh` ends with "Healthy".
- [ ] Reverse proxy site for the domain points at `http://127.0.0.1:3100`, TLS issued.
- [ ] The proxy sends `X-Real-IP` (needed for BobPay). With Cloudflare in front, its real IP
      setup is done (runbook, "Point the domain at it").
- [ ] `curl -sI https://bornagaincollective.co.za` shows `content-security-policy` and `strict-transport-security`.
- [ ] On the real domain, `SITE_INDEXING` is `on` (or absent) and `https://bornagaincollective.co.za/robots.txt`
      lists a sitemap. On a temporary address it is `off` (runbook, "Running on a temporary address
      first").

## 2. Supabase

- [ ] Authentication > URL Configuration: Site URL and `APP_URL/**` redirect.
- [ ] Authentication > Emails > Magic Link (and Confirm signup): the template from the runbook.
- [ ] Authentication > SMTP Settings: your own sender.
- [ ] Authentication > Multi-Factor: TOTP on.
- [ ] Google sign-in, if wanted, then switch it on in Admin > Business rules > Customers.
- [ ] Database backups are on for the project's plan.

## 3. Admin account

- [ ] Admin user added in Supabase, `grant-admin` run, signed in at `/admin`.
- [ ] Settings > Two-factor authentication: enrolled.
- [ ] Settings > Store profile: name, support email, phone, WhatsApp number, **address** (a Pudo
      courier collects from it, unless you drop parcels at a locker).
- [ ] Settings > EFT bank details.

## 4. Integrations (Admin > Integrations)

- [ ] Yoco: secret key saved, _Register with Yoco_ pressed, switched to live and on.
- [ ] BobPay: account code, API token, passphrase; live and on.
- [ ] Pudo: live API key saved, switched to live and on.
- [ ] Resend or SMTP, then Admin > Notifications > any template > _Send a test_ arrives.
- [ ] WhatsApp (optional): templates approved by Meta, details saved, webhook verified in the Meta
      app.
- [ ] Operandis (optional): orders ingest address and push key saved, switched on. Within a few
      minutes the card shows a last successful call and the orders appear in Operandis. Content >
      Privacy policy names Operandis under "Who we share it with".

## 5. Catalogue and content

- [ ] Products with photos, prices, weights, stock or lead times; baptism quotes; gift box
      contents and add-ons.
- [ ] Collections and the size guide.
- [ ] Admin > Design > Theme: logo, browser icon, colours if they change.
- [ ] Admin > Design > Pages: home page built and published.
- [ ] Terms, returns, privacy and shipping pages read, adjusted and published (the dashboard
      checklist stops flagging them).
- [ ] Menus, announcement bar and FAQs.

## 6. Business rules (Admin > Business rules)

- [ ] Orders: unpaid order windows for card and EFT, order limits.
- [ ] Shipping: free-shipping threshold, studio pickup address and hours, Pudo flat rates
      (locker, and door per province), Pudo markup and how parcels reach Pudo.
- [ ] Marketing: abandoned bag reminders (on by default), review request delay.
- [ ] Returns window, gift message length, VAT (off unless registered).

## 7. Live test orders

Use your own email and a low value. Delete nothing afterwards: the history is useful.

- [ ] Yoco: order, pay, order turns paid, confirmation email arrives; refund from the order page.
- [ ] BobPay: order, pay, order turns paid; refund in the BobPay dashboard, then record it on the
      order as a manual refund.
- [ ] EFT: order, bank details email arrives, _Confirm EFT payment_ on the order in the admin.
- [ ] Pudo: search a locker at checkout, check the price includes your markup, pay, _Book Pudo_
      on the order, print the label, tracking appears on the customer's order page.
- [ ] Pudo to the door: on the "To my door" tab, check the Pudo price changes when you change the
      address, pay, _Book Pudo_ on the order and check the waybill shows your address.
- [ ] Pickup: mark ready, customer email arrives, mark collected.
- [ ] Abandoned bag: start checkout with your email, leave; the reminder arrives after an hour, its
      link restores the bag, its stop link works.
- [ ] Review request arrives after the set days; the review appears in Admin > Reviews.

## 8. Checks

- [ ] From your machine: `$env:E2E_BASE_URL = "https://bornagaincollective.co.za"; pnpm e2e` passes.
- [ ] Backups: cron line installed, first `./scripts/backup.sh` run ends with "Backed up to", the
      folder is copied off the server.
- [ ] Admin > Logs: no errors or warnings left unexplained.

## 9. Launch day

- [ ] Announcement bar on, if you want one.
- [ ] Watch Admin > Dashboard and Admin > Logs for the first orders.
