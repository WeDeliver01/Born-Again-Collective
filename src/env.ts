import { z } from "zod";

/**
 * Server environment. Deliberately small: only what is needed to reach the database and Supabase,
 * plus the master key that decrypts integration credentials. Every business setting and every
 * third-party credential lives in the admin (see docs/ARCHITECTURE.md section 5).
 */
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_URL: z.url().default("http://localhost:3000"),
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(10),
  DATABASE_URL: z.string().min(1),
  APP_ENCRYPTION_KEY: z.string().min(1),
  /** Comma-separated earlier master keys, kept only while credentials are re-encrypted. */
  APP_ENCRYPTION_KEYS_PREVIOUS: z.string().optional(),
  /** "off" while the store runs on a temporary address: robots.txt blocks crawlers and every response says noindex. */
  SITE_INDEXING: z.enum(["on", "off"]).default("on"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  SENTRY_DSN: z.string().optional(),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Server environment is incomplete or invalid: ${fields}. See .env.example.`);
  }
  cached = parsed.data;
  return cached;
}

/** For tests only. */
export function resetEnvCache(): void {
  cached = undefined;
}
