# Born Again Collective: Architecture and Build Plan

Status: **Approved** by Ashley, 2026-12-03. Phases 0 to 9 delivered by 2026-12-04 (section 10).
Brand: Born Again Collective. The store name is an admin setting (Settings > Store profile).

This is a single-brand e-commerce store with the functionality of Shopify or WooCommerce, built
in TypeScript on Next.js and Supabase. It sells standard Christian shirt designs, customisable
baptism shirts and fixed gift boxes with add-ons. Every business rule, integration credential,
design choice and report lives in the super admin.

Patterns are reused from `WeDeliver01/Delicate-Engine` where the problem is the same: the Yoco and
BobPay providers, integer-cents money, the transactional outbox, inbound webhook logging, the
audit log, system events and the integrations status page. They are re-implemented to fit this
codebase, not copied as-is, and each one gets its own tests here.

---

## 1. Decisions

| Topic           | Decision                                                                                                                                                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Scope           | **Single store.** No tenant column. Reuse for another brand means forking.                                                                                                                                                           |
| Architecture    | **One Next.js app + Supabase.** Storefront, account area, admin and webhook routes in one codebase. A second entrypoint in the same repo (`worker`) runs background jobs (see 2.2).                                                  |
| Hosting         | **Own VPS, Docker Compose**: `web` and `worker`, behind the VPS's existing reverse proxy (TLS). Supabase hosted.                                                                                                                     |
| Language        | TypeScript everywhere, strict mode.                                                                                                                                                                                                  |
| Catalogue       | Three product kinds: **standard** (not customisable), **baptism** (customer picks one of 2+ quotes and enters a date), **gift box** (fixed contents plus paid add-ons and a gift message card).                                      |
| Stock           | **Per product**: tracked stock with low-stock alerts, or "made to order" with a lead time.                                                                                                                                           |
| Baptism shirts  | Price set per product. Quote and date only. Any date allowed (no lead-time check). Customer confirms spelling and date at checkout. **No returns unless faulty.**                                                                    |
| Gift boxes      | Fixed boxes. Extras: gift message card, paid add-on items (stock-tracked).                                                                                                                                                           |
| Payments        | **Yoco, BobPay, manual EFT.** Each switchable in the admin. Credentials entered in the admin, encrypted at rest.                                                                                                                     |
| Refunds         | Full and partial, from the admin through the gateway API, with a manual fallback that records a reference.                                                                                                                           |
| Customers       | **Guest checkout** plus optional account. Sign-in by **email magic link** and **Google**.                                                                                                                                            |
| Account area    | Order history with tracking, saved addresses, wishlist, one-click reorder.                                                                                                                                                           |
| Bulk orders     | **Quantity price breaks** per product **and** a **quote request form** that the admin answers with a custom quote and payment link.                                                                                                  |
| Promotions      | **Coupon codes** and a **free-shipping threshold**.                                                                                                                                                                                  |
| Unpaid orders   | Card orders cancel and release stock after **30 minutes** (business rule). EFT has its own longer window.                                                                                                                            |
| Abandoned carts | **Email and WhatsApp** reminders, with opt-in recorded.                                                                                                                                                                              |
| Delivery        | **Pudo** only: to the customer's door or a Pudo locker, and **studio pickup**. Admin flat rates if Pudo's API is down. Waybill booked when the admin clicks **Book Pudo**.                                                           |
| Admin users     | **Super Admin only** at launch. Permissions are still checked per action so roles can be added later without a rewrite.                                                                                                              |
| Admin security  | **2FA optional** (Supabase TOTP). Changing payment or courier credentials always requires re-authentication.                                                                                                                         |
| Design control  | **Section builder**: brand tokens plus pages built from designed sections, with draft, preview, publish and version history.                                                                                                         |
| Analytics       | **Built-in dashboard** only. No GA4 or pixels at launch.                                                                                                                                                                             |
| Email           | **SMTP and Resend**, switchable in the admin.                                                                                                                                                                                        |
| Reviews         | Verified buyers, with photos, moderated before they show.                                                                                                                                                                            |
| Content         | Announcement bar, FAQ and policy pages. No blog and no newsletter at launch.                                                                                                                                                         |
| VAT             | **Not registered.** VAT support exists behind a business-rule switch, off.                                                                                                                                                           |
| Data            | Starting fresh. Products can be added in the admin or bulk-uploaded by CSV.                                                                                                                                                          |
| Brand           | White backgrounds, ink `#111111`, gold `#B8975A` used for accents only. Inter for body and UI, Cormorant Garamond for display headings and quotes. Apple-style: generous whitespace, large imagery, restrained motion, no gradients. |
| Repository      | Private repo under `WeDeliver01`. **One Supabase project, production.** Changes are proven locally and in CI, then deployed straight to production.                                                                                  |

---

## 2. Stack

| Layer              | Choice                                                                                                      | Why                                                                                             |
| ------------------ | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| App                | **Next.js 15** (App Router, React Server Components, Server Actions)                                        | One deployable for storefront, account, admin and API routes. Server rendering for SEO.         |
| Data               | **Supabase Postgres**, schema and migrations with **Drizzle**                                               | Typed queries and explicit SQL migrations. Required for money and stock.                        |
| Auth               | **Supabase Auth**: magic link and Google for customers, email and password with optional TOTP for the admin | No password storage in our code.                                                                |
| Row Level Security | Enabled on every table, default deny for `anon` and `authenticated`                                         | All reads and writes go through server code. RLS stops a leaked anon key from reading anything. |
| Validation         | **Zod** for every form, action, webhook and setting                                                         | One schema per shape, shared by server and client.                                              |
| Background jobs    | Postgres job table drained by the `worker` process (`FOR UPDATE SKIP LOCKED`, backoff, dead-letter)         | Reliable retries for webhooks, courier booking, emails and WhatsApp without Redis.              |
| Files              | **Supabase Storage** (product images, review photos, labels) + `next/image`                                 | One provider. Images resized on request and cached.                                             |
| UI                 | **Tailwind CSS 4**, Radix primitives, custom component kit                                                  | Accessible primitives, our own premium look.                                                    |
| Charts             | Recharts                                                                                                    | Admin dashboard.                                                                                |
| Email              | Nodemailer (SMTP) and Resend behind one interface                                                           | Switchable in the admin.                                                                        |
| WhatsApp           | Provider behind one interface (Meta WhatsApp Cloud API recommended)                                         | Needs approved templates and opt-in.                                                            |
| Tests              | **Vitest** (unit and integration against a local Postgres), **Playwright** (end to end)                     | Payments, stock and checkout are covered before anything goes live.                             |
| Observability      | pino structured logs, Sentry, health endpoints                                                              | We can see what happened and when.                                                              |
| CI                 | GitHub Actions: lint, typecheck, test, build, Docker image                                                  | Every push.                                                                                     |

### 2.1 Repository layout

```
app/
  (store)/            home, shop, collections, product, cart, checkout, pages, faq, search, bulk
                      quotes, order tracking, reviews, draft preview, bag recovery links
    account/          sign-in, orders, addresses, wishlist, your details, data download
  auth/callback       sign-in links and Google return here; links the customer, merges the bag
  admin/              super admin (see section 6)
  api/
    webhooks/[source] yoco, bobpay, whatsapp: stored first, verified, applied once
    events            page view beacon (rate limited)
    health
src/
  server/             services and data access, one folder per area: catalog, cart, orders,
                      payments, shipping, customers, promotions, quotes, reviews, content,
                      recovery, messaging (WhatsApp), notifications (email), analytics, media,
                      settings, integrations, jobs, crypto, auth; plus audit, rate-limit
  store/              storefront components and server actions
  admin/              admin shell, navigation, shared admin components
  content/            page builder section definitions (shared by admin and store)
  db/schema/          Drizzle tables
  ui/                 design system components
db/migrations/        SQL migrations
worker/               entrypoint: drains the job table, runs schedules
scripts/              deploy, backup, migrate, grant-admin
tests/                unit and integration tests against a real Postgres (Vitest)
e2e/                  smoke, accessibility and security header tests (Playwright)
docs/                 this file, runbook, go-live checklist
```

### 2.2 Why there is a worker in a "Next.js only" build

Next.js answers requests. Some work must happen without a request, or must be retried until it
succeeds:

- cancel unpaid orders after 30 minutes and release their stock
- send abandoned cart reminders at the right time
- retry a waybill booking when the courier API is down
- retry an email or WhatsApp message that failed
- poll courier tracking for parcels that have not reported

The worker is the same codebase with a different entrypoint (`node dist/worker/index.mjs`), sharing the
domain and integration code. It is one more container in the Compose file, not a second app.
The build bundles it with esbuild and aliases `server-only` to an empty module, since the worker
is server code by definition.

---

## 3. Money, stock and order rules (invariants)

1. **Money is integer cents** (`bigint`), ZAR only. No floats anywhere money is stored or summed.
2. **An order is paid only by a verified server-to-server notification** or an admin confirming
   an EFT. A browser landing on the success page proves nothing.
3. **Amounts are checked against our order**, never trusted from the notification.
4. **Every webhook is stored before it is processed** (`webhook_inbox`) and processed
   idempotently. A repeated notification never pays an order twice.
5. **Stock is reserved at checkout** in the same transaction that creates the order, with row
   locks, so two customers cannot buy the last item. Reservations expire with the unpaid order.
6. **Prices, promotions and shipping are recalculated on the server** at every step. The cart
   page's numbers are a display, never an input.
7. **An order line keeps a snapshot** of name, SKU, price, personalisation and add-ons as sold,
   so editing a product never changes a past order.
8. **Every admin change is audited**: who, what, before, after, when, from which IP.
9. **Each state change and its follow-up job are written in one transaction**, so a job is never
   lost and never runs for a change that rolled back.

---

## 4. Domain model

### 4.1 Catalogue

| Table                                      | Purpose                                                                                                                                                                                   |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `products`                                 | `kind` (`standard`, `baptism`, `gift_box`, `addon`), title, slug, description, status (draft, active, archived), SEO fields, `returnable` flag (false for baptism), weight and dimensions |
| `product_options`, `product_option_values` | Option types and values per product (Size: S to 3XL; Colour; Fit)                                                                                                                         |
| `variants`                                 | One row per sellable combination: SKU, price, compare-at price, stock mode, weight override                                                                                               |
| `inventory_levels`                         | `on_hand`, `reserved`, `low_stock_threshold` per variant                                                                                                                                  |
| `inventory_movements`                      | Append-only stock ledger: received, sold, reserved, released, adjusted, returned. `on_hand` is derived from it                                                                            |
| `price_breaks`                             | Per product: `min_qty`, `unit_price_cents` (for example 10+ and 50+)                                                                                                                      |
| `collections`, `collection_products`       | Manual collections plus rule-based (by kind or tag)                                                                                                                                       |
| `product_images`                           | Ordered images per product, optional per variant                                                                                                                                          |
| `baptism_quotes`                           | The 2+ quote options offered on a baptism product, ordered, each with display text and print text                                                                                         |
| `gift_box_contents`                        | The fixed items in a box (shown to the customer and to the packer)                                                                                                                        |
| `product_addons`                           | Which add-on products may be attached to a gift box, with optional max quantity                                                                                                           |
| `size_guides`                              | Reusable size charts linked to products                                                                                                                                                   |

**Stock modes per variant:** `tracked` (cannot oversell), `made_to_order` (unlimited, with
`lead_time_days` shown at the product page and checkout), `untracked`.

**Baptism line item:** the customer selects one quote and enters a date. The line stores
`{ quote_id, quote_text, baptism_date }`. At checkout the customer ticks a confirmation that the
spelling and date are correct, and that customised items cannot be returned unless faulty.

**Gift box line item:** the box variant plus child lines for each add-on (each with its own price
and stock), plus an optional gift message (max length a business rule, printed on the card and
the packing slip, never shown with prices).

### 4.2 Customers

`customers` (linked to a Supabase user when they have an account, otherwise guest by email),
`addresses`, `wishlists`, `consents` (WhatsApp opt-in, terms acceptance, with timestamp and
source, for POPIA).

### 4.3 Cart and checkout

- `carts` keyed by an http-only cookie token, merged into the customer's cart on sign-in.
- `cart_lines` with personalisation JSON and add-on children.
- Checkout steps: contact, delivery address, delivery method (live quotes), payment.
- **Place order** in one transaction: recalculate totals, validate coupon, lock and reserve stock,
  create `orders` in `pending_payment`, create the payment attempt, enqueue the 30-minute expiry
  job. Then redirect to Yoco or BobPay, or show EFT bank details and the order reference.

### 4.4 Orders

| Table             | Purpose                                                                                                                                                                                                |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `orders`          | Number (`ORD-YYMMDD-XXXX`), customer, email, phone, addresses snapshot, totals in cents (subtotal, discount, shipping, tax, total), status, payment status, fulfilment status, source (`web`, `quote`) |
| `order_lines`     | Snapshot of product, variant, quantity, unit price, price break applied, personalisation, parent line for add-ons                                                                                      |
| `order_events`    | Immutable timeline: placed, paid, cancelled, fulfilled, shipped, delivered, refunded, notes                                                                                                            |
| `payments`        | One row per attempt: provider, provider reference, amount, status, raw payload pointer                                                                                                                 |
| `refunds`         | Amount, reason, lines, provider reference or manual reference, who issued it                                                                                                                           |
| `fulfilments`     | Lines packed, packaging used, shipment link                                                                                                                                                            |
| `shipments`       | Provider (Pudo, manual; Courier Guy on old orders), service level, waybill, label file, tracking number, status, cost charged versus cost quoted                                                       |
| `shipment_events` | Tracking history from webhooks or polling                                                                                                                                                              |

**Order status machine**

```
pending_payment ──paid──► processing ──fulfil──► shipped ──► delivered
      │                       │                     │
      └─expired/cancel─► cancelled   refund (full/partial) at any paid state
awaiting_eft ──admin confirms──► processing
pickup orders: processing ──► ready_for_pickup ──► collected
```

### 4.5 Bulk quotes

`quote_requests` (contact, organisation, products, quantities, sizes breakdown, needed-by date,
notes). The admin turns a request into a **draft order** with custom prices, then sends a payment
link. Paying the link moves it through the normal order flow.

### 4.6 Promotions

`coupons`: code, type (percent or fixed), value, minimum spend, start and end, usage limit total
and per customer, eligible collections or products, excludes sale items flag.
`coupon_redemptions` record each use against an order. The **free-shipping threshold** is a
business rule (amount, eligible delivery methods). Discounts are applied by one pure function in
`src/domain/pricing` with unit tests for every combination.

### 4.7 Reviews

`reviews` (product, order line for verified purchase, rating, title, body, status pending,
approved or rejected), `review_photos`. The review request email goes out N days after delivery
(business rule).

### 4.8 Content and design

| Table              | Purpose                                                                                                                                             |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `settings`         | `design.theme` (colours with contrast checks, corners, button shape, heading font) and `design.brand` (logo, favicon), versioned like every setting |
| `pages`            | Home, landing and policy pages: slug, SEO, status                                                                                                   |
| `page_versions`    | JSON list of sections with their settings. Draft and published versions; publish and roll back                                                      |
| `announcements`    | Text, link, schedule, dismissible                                                                                                                   |
| `faqs`             | Grouped questions and answers                                                                                                                       |
| `navigation_menus` | Header and footer menus                                                                                                                             |

Policy pages (terms, returns, privacy, shipping) start published with starter wording written for
the Consumer Protection Act, ECTA and POPIA. The dashboard and the Design area flag them until the
owner has read and republished each one.

**Section library at launch:** hero (image or video), featured collection grid, product carousel,
split image and text, verse/quote banner, baptism call-to-action, gift box showcase, testimonials,
trust bar (delivery, secure payment), rich text, FAQ block, contact block.
Every section has a schema (Zod), a settings form generated from it in the admin, and a preview.

### 4.9 Business rules

One typed settings store (`settings` table, key plus Zod-validated JSON, versioned, audited).
Initial rules:

| Rule                           | Default                                              |
| ------------------------------ | ---------------------------------------------------- |
| Card order payment window      | 30 minutes                                           |
| EFT payment window             | 48 hours                                             |
| Free-shipping threshold        | Off, amount set in admin                             |
| Low-stock threshold (default)  | 5                                                    |
| Max quantity per order line    | 100                                                  |
| Minimum order value            | None                                                 |
| Gift message max length        | 250 characters                                       |
| Abandoned cart reminders       | Email at 1 h and 24 h, WhatsApp at 1 h (opt-in only) |
| Review request delay           | 7 days after delivery                                |
| Order number prefix            | `ORD`                                                |
| VAT                            | Off (15% when switched on, prices inclusive)         |
| Returns window                 | 30 days, standard products only                      |
| Store pickup address and hours | Set in admin                                         |
| Pudo flat rates                | Locker, and door per province                        |
| Default parcel packaging       | Set in the packaging table                           |

### 4.10 Platform tables

`jobs` (queue and schedule), `webhook_inbox`, `api_call_log` (outbound requests to payment,
courier, email, WhatsApp and reporting providers with status and latency, bodies redacted),
`notifications_log` (every email and WhatsApp message with status), `audit_log`,
`system_events` (errors and warnings worth an operator's attention), `integration_configs`
(section 5), `rate_limits` (fixed-window counters for public actions, pruned daily).

### 4.11 Recovery and messaging

- A bag qualifies for reminders once the shopper has typed an email at checkout and left items in
  it. The worker sweeps every five minutes and queues the email due at each configured delay
  (Business rules > Marketing); if several are due, only the latest is sent. One WhatsApp template
  message follows for shoppers who opted in, once the WhatsApp integration has an approved template.
- Reminders stop when the shopper orders (any order with that email since the bag was last
  touched), follows the signed "no more reminders" link, or the bag is a day past its last
  reminder. Each message is re-checked when it is sent.
- An unpaid card checkout that expires reopens its bag, so the shopper finds it again and is
  reminded from the moment they reached checkout.
- Reminder emails always carry the stop link, even if the owner edits it out of the template.
- Links are HMAC-signed with a key derived from `APP_ENCRYPTION_KEY`; rotating that key retires
  old reminder links, which only matter for a few days.
- WhatsApp replies of STOP (signed Meta webhook) opt the number out everywhere and record the
  withdrawal in `consents`. Shipping updates can also go by WhatsApp with their own template.
- Admin > Abandoned bags shows open, reminded, recovered and stopped bags, and recovered sales
  (paid orders placed after a reminder).

---

## 5. Integration credentials in the admin

Ashley's requirement: no API keys or passphrases in code or environment files; they are entered
in the super admin. `Delicate-Engine` keeps them in the environment instead. This build does what
was asked, with these safeguards:

- `integration_credentials` stores each secret encrypted with **AES-256-GCM**, a random IV per
  value, and a key version for rotation. Only the master key `APP_ENCRYPTION_KEY` lives in the
  server environment. A database backup alone cannot decrypt anything.
- Secret fields are **write-only**. After saving, the admin shows only the last 4 characters and
  when it was last changed. Secrets are never sent to the browser and never logged.
- Changing a credential requires **re-authentication** (password, plus TOTP if enrolled), and is
  written to the audit log without the value.
- Payment gateways have a **sandbox/live switch**. Email has a test send in Admin > Notifications.
- The integrations page shows for each provider: configured or not, on or off, last successful
  call, last error.

| Integration | Credentials entered in the admin                                                                                 |
| ----------- | ---------------------------------------------------------------------------------------------------------------- |
| Yoco        | Secret key, webhook signing secret (registered automatically from the admin)                                     |
| BobPay      | API token, account code, passphrase                                                                              |
| Pudo        | API key (live or sandbox). Without it, locker parcels are booked by hand in Pudo's app and the tracking recorded |
| Resend      | API key, from address                                                                                            |
| SMTP        | Host, port, username, password, from address                                                                     |
| WhatsApp    | Access token, phone number ID, approved template names and language, app secret and verify token for replies     |
| Operandis   | Orders ingest address (ends in `/ingest/orders`) and push key                                                    |

**Payment providers** follow the `Delicate-Engine` interface: `isEnabled`, `initiate` (create the
hosted checkout with our order id as the idempotency key), `verifyNotification` (raw body,
headers, source IP), `refund`. Known behaviour carried over:

- Yoco: Svix-style signed webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature`).
- BobPay: notifications come from fixed source IPs per environment; the production account does
  not send a `signature` value, so trust rests on the source IP plus calling BobPay's validate
  endpoint with the payload. A signature mismatch is logged, not enforced.

Both are covered by integration tests (success, decline, partial amounts, repeated and replayed
webhooks, wrong signatures). The owner has used both gateways live before; before launch, one
low-value live order and refund per gateway confirms the keys (docs/GO-LIVE.md).

**Operandis** (`src/server/analytics/operandis.ts`, business.operandis.co.za) receives orders and
products for reporting. We push; Operandis never calls us. `addOrderEvent` queues the order
(`operandis.orders`) in the same transaction as every order change, so a paid, cancelled or refunded
order is sent again within seconds; nothing is queued while the integration is off. Switching it on
queues `operandis.backfill`, which sends every past order in pages of 200 (Operandis's limit), and
`operandis.products`, which also runs hourly and sends one product per variant (id, name, SKU,
price, status, stock left for tracked stock) so order lines match by SKU. Order status is mapped to
Operandis's five: refunded and partly refunded first, then cancelled, then paid, otherwise
pending. Amounts are rand strings with VAT included. Operandis rejects a request with any field it
does not know, so the payloads hold exactly the fields it accepts. A failed request retries with
the job; records it refuses one by one come back with a 200 and are shown as the integration's
last error and in System events. A POPIA erasure re-sends the customer's orders so Operandis
holds the placeholder name and email.

**Shipping providers** share one interface: `quote(parcels, from, to)`, `book(shipment)`,
`label(shipment)`, `track(shipment)`, `cancel(shipment)`. Checkout asks every enabled provider in
parallel with a short timeout; if one fails, the admin flat rates for that method are shown so a
sale is never lost. Parcels are estimated from product weights and dimensions and the packaging
table.

**Pudo lockers** (`src/server/shipping/pudo.ts`, API at api-pudo.co.za). The customer picks a
locker from Pudo's list at checkout; the server checks the code against that list again when the
order is placed and takes the locker's name and address from Pudo, never from the browser. The
order is packed as usual; it must fit one parcel, and the price is Pudo's rate for the smallest
locker box that parcel fits (and that the chosen locker has). Pudo's rate includes VAT and its
fuel and currency charges. The customer pays that rate plus the **markup** in Business rules
(percentage, then a fixed amount, then rounded up to a tidy step). Pudo's cost is kept on the
checkout quote and the order (`costCents`), and the booking records what Pudo actually charged, so
the order page shows what the store kept. Parcels reach Pudo by courier collection from the store
address (door to locker) or by the store dropping them at a locker (locker to locker, with a PIN
per parcel shown on the order). If Pudo does not answer in time, the admin's flat Pudo rate is
charged and marked as a fallback. Without a Pudo API key the old flow stays: the customer types
the locker name and the admin books in the Pudo app.

**Pudo to the door** (`pudo_door`). Pudo is the store's only courier; The Courier Guy (ShipLogic)
was removed. The "To my door" tab at checkout shows Pudo priced live to the address the customer
typed (Pudo prices a door by service level, so up to three levels are offered, cheapest first; from
a drop-off locker it prices by box, as for a locker). The same markup applies. A locker price is
keyed to the locker and a door price to the address, so a quote is never claimed for the other.
Door prices are only asked for when no locker is chosen. If Pudo does not answer, the admin's flat
door rate for the province is charged and marked as a fallback; without a Pudo API key that flat
rate is the price. The checkout shows where each price is for ("Collect from Engen Hatfield", "To 8
Hope Road, Hatfield"). The free delivery rule lists lockers and the door separately. Booking sends
the customer's address as the delivery address and uses the service the customer chose, or the
cheapest if Pudo no longer offers it (always the cheapest for an order priced at the flat rate).
Orders and shipments made with The Courier Guy before it was removed still show, with their
tracking number; they are no longer tracked or cancelled with ShipLogic from here.

---

## 6. Super admin

| Area               | What it does                                                                                                                                                                                                    |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Dashboard**      | Revenue (today, 7 d, 30 d, custom), orders, AOV, conversion rate, returning customers, top products, abandoned carts and recovery rate, payment success rate per gateway, low stock, orders awaiting fulfilment |
| **Orders**         | List with filters and search; order detail with timeline, payments, refunds, notes; fulfil (book Pudo, print label and packing slip); mark EFT paid; cancel; resend emails; export CSV                          |
| **Quotes**         | Bulk quote requests, convert to draft order, send payment link                                                                                                                                                  |
| **Transactions**   | Every payment attempt and refund across gateways, with reconciliation status                                                                                                                                    |
| **Customers**      | Profiles, order history, lifetime value, addresses, consents; POPIA export and delete                                                                                                                           |
| **Products**       | Create and edit all three kinds, options and variants, images, price breaks, baptism quotes, gift box contents and allowed add-ons, SEO; CSV import and export                                                  |
| **Inventory**      | Levels, adjustments with reason, movement history, low-stock list                                                                                                                                               |
| **Collections**    | Manual and rule-based                                                                                                                                                                                           |
| **Promotions**     | Coupons, free-shipping threshold                                                                                                                                                                                |
| **Shipping**       | Providers, packaging table, flat rates, pickup location, shipments list and tracking                                                                                                                            |
| **Reviews**        | Moderation queue                                                                                                                                                                                                |
| **Design**         | Theme tokens, page builder with sections, menus, announcement bar, FAQs, policy pages; preview, publish, roll back                                                                                              |
| **Business rules** | The rules in 4.9, each with a description and audit history                                                                                                                                                     |
| **Integrations**   | Credentials and status (section 5)                                                                                                                                                                              |
| **Notifications**  | Email and WhatsApp templates with preview and test send                                                                                                                                                         |
| **Logs**           | Audit log, webhook inbox (with replay), outbound API log, notifications log, jobs (with retry of dead jobs), system events                                                                                      |
| **Settings**       | Store name, domain, contact details, bank details for EFT, legal pages, admin profile and 2FA                                                                                                                   |

---

## 7. Storefront

- **Home**: built in the page builder.
- **Collections**: filters by size, colour and price; sort.
- **Product page**: gallery with zoom, option pickers, stock or lead-time message, price breaks
  table, size guide. Baptism products show the quote picker with a live text preview and a date
  field. Gift boxes show their contents, add-ons and the message card field.
- **Cart drawer** and cart page; free-shipping progress bar when the threshold is on.
- **Checkout**: single page with steps, guest by default, live delivery quotes, Pudo locker
  picker (search by area or postal code, or nearest to the customer's location), payment choice.
- **Order confirmation and tracking page** (works for guests through a signed link).
- **Account**: orders, tracking, addresses, wishlist, reorder.
- **Search**: Postgres full-text search with prefix matching.
- **Quote request** page for churches and groups.
- **Static pages**: FAQ, shipping, returns, privacy, terms, size guide, contact.
- Performance budget: LCP under 2.5 s on 4G, images in AVIF/WebP, pages cached and revalidated
  on product or page changes.
- Accessibility: WCAG 2.2 AA. Gold `#B8975A` is 2.8:1 on white, so it is used for fills, rules,
  icons and text on black (6.8:1). Gold text on white uses `#8C6D32` (4.8:1).

---

## 8. Security and compliance

- Card details only ever entered on Yoco's and BobPay's hosted pages: lowest PCI scope (SAQ A).
- **Content Security Policy**: scripts, styles, fonts and frames from our own origin only; the
  browser may also call Supabase Auth. No third-party scripts. The site cannot be framed
  (`frame-ancestors 'none'`), plus HSTS, `nosniff` and a strict referrer policy. Next.js inlines
  its bootstrap scripts, so `script-src` allows inline scripts from our origin; moving to nonces
  would make every page dynamic and is not worth it while no third-party script is loaded.
- **Rate limits** per client IP, counted in Postgres so they hold across restarts: order lookup,
  coupons, checkout, delivery quotes, payment retries, quote requests, reviews, bag changes and
  the analytics beacon (`src/server/rate-limit.ts`). Failed attempts count. Sign-in and sign-in
  codes are limited by Supabase Auth itself.
- Server actions are protected against cross-site requests by Next.js (origin check); cookies
  are `httpOnly`, `secure` and `SameSite=Lax`.
- Webhooks verified as in section 5, stored before processing and applied once.
- Admin pages, actions and downloads check the session and the staff table on the server on
  every request. Changing credentials and erasing a customer need a recent password.
- Bulk customer and order exports are written to the audit log; CSV cells that could run as
  spreadsheet formulas are escaped.
- Logs redact every credential field name and sensitive headers; provider request and response
  bodies are redacted before they are stored.
- **POPIA**: consent records, privacy policy, customer data export and erasure from the admin and
  from the account area, minimum data kept, WhatsApp opt-in explicit and separate, STOP honoured.
  Abandoned bag emails go only to shoppers who typed their email at checkout and always carry a
  stop link.
- **Consumer Protection Act and ECTA**: returns, shipping, terms and privacy pages, personalised
  items excluded from change-of-mind returns, stated at checkout.
- **Accessibility**: WCAG 2.1 AA checked with axe on the storefront and every admin page; the
  Playwright smoke suite fails on serious or critical issues.
- **Backups**: `scripts/backup.sh` dumps the store's tables and migration history and archives the
  product photo volume nightly (runbook). A restore was rehearsed: data and migration history come
  back and migrations then run as a no-op. Supabase's own backups cover sign-in accounts.

---

## 9. Environments and deployment

| Environment | Database                                         | Domain      | Payments                  |
| ----------- | ------------------------------------------------ | ----------- | ------------------------- |
| Local       | Local Postgres (tests create their own database) | `localhost` | Tests stub provider calls |
| Production  | Supabase project                                 | `<domain>`  | Live                      |

Every push to `main` runs CI (lint, typecheck, tests against Postgres, build). Deploying is
`./scripts/deploy.sh` on the VPS: pull, build the image, apply migrations, restart `web` and
`worker`, wait for the health check. After a deploy, `pnpm e2e` against the live URL confirms the
storefront, accessibility and security headers without placing an order.

The server environment holds only: `APP_URL`, `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `DATABASE_URL`, `APP_ENCRYPTION_KEY` (and
`APP_ENCRYPTION_KEYS_PREVIOUS` while rotating), optionally `LOG_LEVEL`, `SENTRY_DSN`,
`SITE_INDEXING` (`off` on a temporary address: robots.txt blocks crawlers and every response
carries `X-Robots-Tag: noindex`) and `WEB_PORT`. Everything else is in the admin.

---

## 9a. Speed and responsiveness

The server is in Johannesburg and the database in Europe, so every database round trip costs
about 170 ms. The design keeps those trips off the shopper's path.

- **Read cache** (`src/server/cache`). Catalogue, settings, menus, pages and the store chrome are
  cached in each app process for up to a minute. Database triggers send `pg_notify('bac_cache', table)`
  on every change, each process listens, and only the entries built from that table are dropped,
  so a change shows everywhere at once. Transactions never read from the cache, so prices, stock
  and payments are always read fresh when an order is made. Redis is not used: one server, and
  Postgres already carries the job queue and the change notices.
- **Prepared statements** (`src/db/client.ts`). Queries run in one round trip instead of two. Turned
  off automatically on Supabase's Transaction pooler (port 6543), or with `DATABASE_PREPARE=false`.
- **Optimistic bag.** The bag count and cart quantities change the moment a button is pressed and
  fall back on their own if the server refuses. Nothing to do with money is optimistic: an order,
  payment or refund is shown only once the server has committed it.
- **Submit once** (`src/server/idempotency.ts`). Place order, pay, retry payment, quote payment,
  refund and EFT confirmation forms carry a one time key. A double click or resent request waits
  for the first and receives the same answer; nothing runs twice.
- **Live status** (`src/ui/live-refresh.tsx`). The order page watches a small status endpoint
  while it waits for a payment provider or an EFT, and the admin order screens watch for new
  orders and payments. When something changes the page re-renders in place.
- **Navigation.** Links start loading the whole next page when the pointer rests on them; visited
  pages are reused for 30 seconds; shop, search and admin show a skeleton straight away. Pages that
  can be "not found" have no skeleton so they still answer with a real 404.
- **Background work.** Emails, WhatsApp, label fetching and tracking run on the job worker.
  Live Pudo prices are reused for ten minutes for the same parcels and destination.

## 10. Build phases

Full scope was the target. Each phase ended with lint, typecheck, the full test suite against
Postgres and a production build passing, and a browser check of the new screens.

| Phase                         | Delivered                                                                                                                                                                                                                 | Status |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| **0. Foundation**             | Repo, CI, Docker, schema and migrations, auth (customer and admin), design system and brand tokens, admin shell, audit log, settings and encrypted credentials, job worker                                                | Done   |
| **1. Catalogue**              | Products (all three kinds), variants, inventory ledger, collections, images, price breaks, baptism quotes, gift box contents and add-ons, CSV import and export; storefront catalogue pages                               | Done   |
| **2. Cart and checkout**      | Cart, checkout, order creation with stock reservation, coupons, free-shipping threshold, manual EFT, order emails, unpaid-order expiry                                                                                    | Done   |
| **3. Payments**               | Yoco and BobPay providers, webhooks with replay, refunds, transactions page                                                                                                                                               | Done   |
| **4. Delivery**               | Pudo lockers and Pudo to the door, the only courier (API: locker search, live prices with markup, booking, labels, tracking; manual booking without a key); studio pickup; flat-rate fallback; fulfil flow; packing slips | Done   |
| **5. Customers**              | Accounts, magic link and code, Google, order history and tracking, addresses, wishlist, reorder; POPIA export and erasure                                                                                                 | Done   |
| **6. Admin depth**            | Dashboard analytics, quotes workflow, reviews moderation, logs, notification templates with preview and test send, business rules UI                                                                                      | Done   |
| **7. Design system in admin** | Page builder with draft, preview, publish and versions; theme and brand; menus; announcement bar; FAQs; policy pages                                                                                                      | Done   |
| **8. Recovery and messaging** | Abandoned bag email and WhatsApp with signed links and opt-out, bags reopened after expired card checkouts, WhatsApp shipping updates and STOP handling, review request emails, abandoned bags page                       | Done   |
| **9. Hardening and launch**   | Rate limits, CSP, security review, accessibility audit and fixes, Playwright smoke suite, load test, backup script with a rehearsed restore, go-live checklist                                                            | Done   |

---

## 11. Needed from Ashley

Everything is in `docs/GO-LIVE.md`, in order. In short:

1. On the VPS: the `.env` values in `docs/RUNBOOK.md`, including the Supabase database password
   (Supabase > Connect > Session pooler) and a newly generated `APP_ENCRYPTION_KEY`, kept offline.
2. The admin user created in Supabase Auth, then `grant-admin` run once (runbook).
3. Live keys entered in Admin > Integrations: Yoco, BobPay, Pudo, Resend
   or SMTP, and WhatsApp with its approved templates.
4. The nightly backup in cron, copied off the server.
5. Domain, logo and photos when ready; the policy pages read and republished.
