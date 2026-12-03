# Born Again Collective: notes for Claude Code

Read `docs/ARCHITECTURE.md` before changing behaviour. It is the signed-off design; section 3 lists
the invariants and they are not negotiable:

- Money is integer cents. ZAR only. No floats.
- An order is paid only by a verified server-to-server notification or an admin confirming EFT.
- Webhooks are stored in `webhook_inbox` before processing and processed idempotently.
- Stock is reserved in the same transaction that creates the order.
- Prices, discounts and shipping are recalculated on the server.
- Order lines snapshot what was sold.
- Every admin change writes `audit_log` in the same transaction.
- A change and the job it needs are written in one transaction (`enqueue(tx, ...)`).

## Conventions

- Services take `db: DbOrTx` so callers control the transaction.
- Third-party credentials live in `integration_configs`, encrypted. Never read them from `process.env`, never log them, never send them to the browser. Add new integrations to `src/server/integrations/registry.ts`.
- Business rules live in `src/server/settings/registry.ts` (schema, default, description) with a form in `fields.ts`. Never hard-code a number a store owner might want to change.
- Every table has RLS enabled with no policies (`.enableRLS()`); `tests/rls.test.ts` enforces it.
- Server code that touches secrets or the DB imports `server-only` where it can be reached from a component.
- No em dashes or en dashes in UI copy or docs.

## Commands

`pnpm check` runs lint, typecheck, tests and build. Tests need Postgres at `TEST_DATABASE_URL`.
After a schema change: `pnpm db:generate --name <change>` and commit the SQL in `db/migrations`.
