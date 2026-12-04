import {
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export interface Section {
  id: string;
  type: string;
  hidden?: boolean;
  settings: Record<string, unknown>;
}

/** Pages built from sections. The live page is the published version; edits go to the draft. */
export const pages = pgTable(
  "pages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    kind: text("kind", { enum: ["home", "landing", "policy"] })
      .notNull()
      .default("landing"),
    seoTitle: text("seo_title").notNull().default(""),
    seoDescription: text("seo_description").notNull().default(""),
    draft: jsonb("draft").$type<Section[]>().notNull().default([]),
    published: jsonb("published").$type<Section[]>(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("pages_slug_idx").on(t.slug)],
).enableRLS();

export const pageVersions = pgTable(
  "page_versions",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    pageId: uuid("page_id")
      .notNull()
      .references(() => pages.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    sections: jsonb("sections").$type<Section[]>().notNull(),
    actorEmail: text("actor_email"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("page_versions_page_idx").on(t.pageId, t.createdAt)],
).enableRLS();

/** A line of text across the top of the store. The first active one in its schedule is shown. */
export const announcements = pgTable(
  "announcements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    text: text("text").notNull(),
    linkLabel: text("link_label").notNull().default(""),
    linkUrl: text("link_url").notNull().default(""),
    active: boolean("active").notNull().default(true),
    dismissible: boolean("dismissible").notNull().default(true),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    position: integer("position").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("announcements_position_idx").on(t.position)],
).enableRLS();

/** Questions and answers, grouped, for the FAQ page and the FAQ section. */
export const faqs = pgTable(
  "faqs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    group: text("group").notNull().default("General"),
    question: text("question").notNull(),
    answer: text("answer").notNull(),
    published: boolean("published").notNull().default(true),
    position: integer("position").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("faqs_group_idx").on(t.group, t.position)],
).enableRLS();

export const MENU_KEYS = ["header", "footer_shop", "footer_help"] as const;
export type MenuKey = (typeof MENU_KEYS)[number];
export interface MenuItem {
  label: string;
  href: string;
}

/** Header and footer menus. A menu with no row uses the store's built-in links. */
export const navigationMenus = pgTable("navigation_menus", {
  key: text("key", { enum: MENU_KEYS }).primaryKey(),
  items: jsonb("items").$type<MenuItem[]>().notNull().default([]),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}).enableRLS();
