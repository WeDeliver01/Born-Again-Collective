import { z } from "zod";

/**
 * The section library. Each section has a schema, defaults and the fields its settings form shows.
 * Shared by the admin builder (client) and the storefront renderer (server), so it holds no
 * database or server code.
 */

const href = z
  .string()
  .trim()
  .max(500)
  .refine(
    (v) => v === "" || /^(\/|https:\/\/|mailto:|tel:|#)/.test(v),
    "Start with /, https://, mailto: or tel:",
  );
const text = (max: number) => z.string().trim().max(max);
const media = z.union([z.uuid(), z.literal("")]);
const tone = z.enum(["light", "mist", "ink", "gold"]);

export const TRUST_ICONS = ["truck", "lock", "gift", "heart", "refresh", "cross", "star", "message"] as const;

export type Field =
  | { key: string; label: string; type: "text" | "url"; help?: string; max?: number; placeholder?: string }
  | { key: string; label: string; type: "textarea" | "richtext"; help?: string; rows?: number; max?: number }
  | { key: string; label: string; type: "image"; help?: string }
  | {
      key: string;
      label: string;
      type: "select";
      options: readonly { value: string; label: string }[];
      help?: string;
    }
  | { key: string; label: string; type: "boolean"; help?: string }
  | { key: string; label: string; type: "number"; min: number; max: number; help?: string }
  | { key: string; label: string; type: "collection"; help?: string; allowEmpty?: boolean }
  | {
      key: string;
      label: string;
      type: "list";
      fields: Field[];
      max: number;
      itemLabel: string;
      help?: string;
    };

const opts = <T extends string>(pairs: [T, string][]) => pairs.map(([value, label]) => ({ value, label }));
const TONES = opts([
  ["light", "White"],
  ["mist", "Soft grey"],
  ["ink", "Black"],
  ["gold", "Gold tint"],
]);

interface Def<S extends z.ZodType> {
  label: string;
  description: string;
  schema: S;
  defaults: z.infer<S>;
  fields: Field[];
}
const def = <S extends z.ZodType>(d: Def<S>) => d;

export const SECTIONS = {
  hero: def({
    label: "Hero",
    description: "A large opening statement with buttons, on white or over a photo.",
    schema: z.object({
      eyebrow: text(60),
      heading: text(120).min(1, "Required"),
      headingSecond: text(120),
      body: text(400),
      primaryLabel: text(40),
      primaryHref: href,
      secondaryLabel: text(40),
      secondaryHref: href,
      imageId: media,
      align: z.enum(["center", "left"]),
    }),
    defaults: {
      eyebrow: "",
      heading: "Made new.",
      headingSecond: "Worn with purpose.",
      body: "Christian apparel, personalised baptism shirts and gift boxes, made with care.",
      primaryLabel: "Shop the collection",
      primaryHref: "/shop",
      secondaryLabel: "",
      secondaryHref: "",
      imageId: "",
      align: "center",
    },
    fields: [
      { key: "eyebrow", label: "Small line above", type: "text", max: 60 },
      { key: "heading", label: "Heading", type: "text", max: 120 },
      { key: "headingSecond", label: "Second line (in italics)", type: "text", max: 120 },
      { key: "body", label: "Text", type: "textarea", rows: 3, max: 400 },
      { key: "primaryLabel", label: "Main button", type: "text", max: 40 },
      { key: "primaryHref", label: "Main button link", type: "url", placeholder: "/shop" },
      { key: "secondaryLabel", label: "Second button", type: "text", max: 40 },
      { key: "secondaryHref", label: "Second button link", type: "url" },
      {
        key: "imageId",
        label: "Background photo (optional)",
        type: "image",
        help: "Wide photos work best. Text turns white over a photo.",
      },
      {
        key: "align",
        label: "Alignment",
        type: "select",
        options: opts([
          ["center", "Centred"],
          ["left", "Left"],
        ]),
      },
    ],
  }),
  product_grid: def({
    label: "Products",
    description: "A grid or scrolling row of products: featured, newest, or from a collection.",
    schema: z.object({
      heading: text(80),
      source: z.enum(["featured", "newest", "collection"]),
      collectionId: media,
      limit: z.number().int().min(2).max(12),
      layout: z.enum(["grid", "row"]),
      viewAllHref: href,
    }),
    defaults: {
      heading: "Featured",
      source: "featured",
      collectionId: "",
      limit: 8,
      layout: "grid",
      viewAllHref: "/shop",
    },
    fields: [
      { key: "heading", label: "Heading", type: "text", max: 80 },
      {
        key: "source",
        label: "Show",
        type: "select",
        options: opts([
          ["featured", "Featured products"],
          ["newest", "Newest products"],
          ["collection", "A collection"],
        ]),
      },
      {
        key: "collectionId",
        label: "Collection",
        type: "collection",
        help: "Used when Show is A collection.",
      },
      { key: "limit", label: "How many", type: "number", min: 2, max: 12 },
      {
        key: "layout",
        label: "Layout",
        type: "select",
        options: opts([
          ["grid", "Grid"],
          ["row", "Scrolling row"],
        ]),
      },
      { key: "viewAllHref", label: "View all link", type: "url" },
    ],
  }),
  collection_grid: def({
    label: "Collections",
    description: "Tiles linking to your collections, with their banner images.",
    schema: z.object({ heading: text(80), limit: z.number().int().min(1).max(9) }),
    defaults: { heading: "Collections", limit: 6 },
    fields: [
      { key: "heading", label: "Heading", type: "text", max: 80 },
      { key: "limit", label: "How many", type: "number", min: 1, max: 9 },
    ],
  }),
  split: def({
    label: "Image and text",
    description: "A photo beside a heading, text and a button.",
    schema: z.object({
      imageId: media,
      heading: text(120),
      body: text(2_000),
      buttonLabel: text(40),
      buttonHref: href,
      imageSide: z.enum(["left", "right"]),
      tone,
    }),
    defaults: {
      imageId: "",
      heading: "Our story",
      body: "Every piece is made to remind you who you are in Christ.",
      buttonLabel: "",
      buttonHref: "",
      imageSide: "left",
      tone: "light",
    },
    fields: [
      { key: "imageId", label: "Photo", type: "image" },
      { key: "heading", label: "Heading", type: "text", max: 120 },
      { key: "body", label: "Text", type: "richtext", rows: 5, max: 2_000 },
      { key: "buttonLabel", label: "Button", type: "text", max: 40 },
      { key: "buttonHref", label: "Button link", type: "url" },
      {
        key: "imageSide",
        label: "Photo side",
        type: "select",
        options: opts([
          ["left", "Left"],
          ["right", "Right"],
        ]),
      },
      { key: "tone", label: "Background", type: "select", options: TONES },
    ],
  }),
  verse: def({
    label: "Verse or quote",
    description: "A scripture or quote set large, with its reference.",
    schema: z.object({ text: text(400).min(1, "Required"), reference: text(80), tone }),
    defaults: {
      text: "Therefore, if anyone is in Christ, the new creation has come: the old has gone, the new is here!",
      reference: "2 Corinthians 5:17",
      tone: "ink",
    },
    fields: [
      { key: "text", label: "Verse or quote", type: "textarea", rows: 3, max: 400 },
      { key: "reference", label: "Reference", type: "text", max: 80 },
      { key: "tone", label: "Background", type: "select", options: TONES },
    ],
  }),
  baptism_cta: def({
    label: "Baptism call to action",
    description: "Invite customers to personalise a baptism shirt.",
    schema: z.object({
      heading: text(120),
      body: text(600),
      buttonLabel: text(40),
      buttonHref: href,
      imageId: media,
    }),
    defaults: {
      heading: "Getting baptised?",
      body: "Mark the day with a shirt made for you: your name, your date and the verse that brought you here.",
      buttonLabel: "Personalise a baptism shirt",
      buttonHref: "",
      imageId: "",
    },
    fields: [
      { key: "heading", label: "Heading", type: "text", max: 120 },
      { key: "body", label: "Text", type: "textarea", rows: 3, max: 600 },
      { key: "buttonLabel", label: "Button", type: "text", max: 40 },
      {
        key: "buttonHref",
        label: "Button link",
        type: "url",
        help: "Leave blank to go to the baptism shirt on sale (or the baptism collection when there are several).",
      },
      {
        key: "imageId",
        label: "Photo (optional)",
        type: "image",
        help: "Leave blank to use the baptism shirt's own photo.",
      },
    ],
  }),
  gift_boxes: def({
    label: "Gift boxes",
    description: "Show your gift boxes with a short introduction.",
    schema: z.object({ heading: text(120), body: text(600), limit: z.number().int().min(1).max(8) }),
    defaults: {
      heading: "Gifts with meaning",
      body: "Curated boxes for baptisms, birthdays and new believers. Choose the contents and add a message card.",
      limit: 4,
    },
    fields: [
      { key: "heading", label: "Heading", type: "text", max: 120 },
      { key: "body", label: "Text", type: "textarea", rows: 3, max: 600 },
      { key: "limit", label: "How many", type: "number", min: 1, max: 8 },
    ],
  }),
  testimonials: def({
    label: "Testimonials",
    description: "Customer words: your latest published 4 and 5 star reviews, or ones you type in.",
    schema: z.object({
      heading: text(80),
      source: z.enum(["reviews", "manual"]),
      limit: z.number().int().min(1).max(6),
      items: z
        .array(z.object({ quote: text(400).min(1, "Required"), name: text(60), detail: text(80) }))
        .max(6),
    }),
    defaults: { heading: "Kind words", source: "reviews", limit: 3, items: [] },
    fields: [
      { key: "heading", label: "Heading", type: "text", max: 80 },
      {
        key: "source",
        label: "Show",
        type: "select",
        options: opts([
          ["reviews", "Latest reviews (4 and 5 stars)"],
          ["manual", "The quotes below"],
        ]),
      },
      { key: "limit", label: "How many reviews", type: "number", min: 1, max: 6 },
      {
        key: "items",
        label: "Quotes",
        type: "list",
        max: 6,
        itemLabel: "quote",
        fields: [
          { key: "quote", label: "Quote", type: "textarea", rows: 3, max: 400 },
          { key: "name", label: "Name", type: "text", max: 60 },
          { key: "detail", label: "Detail", type: "text", max: 80, placeholder: "Pretoria" },
        ],
      },
    ],
  }),
  trust_bar: def({
    label: "Trust bar",
    description:
      "Short reassurances (delivery, secure payment, returns) shown along the top of the footer on every page. Set them on the home page.",
    schema: z.object({
      items: z
        .array(z.object({ icon: z.enum(TRUST_ICONS), title: text(40).min(1, "Required"), text: text(120) }))
        .min(1)
        .max(4),
      tone,
    }),
    defaults: {
      items: [
        {
          icon: "truck",
          title: "Delivered nationwide",
          text: "The Courier Guy to your door or a Pudo locker.",
        },
        { icon: "lock", title: "Secure payment", text: "Card through Yoco or BobPay, or EFT." },
        { icon: "gift", title: "Made to give", text: "Gift boxes with a handwritten message card." },
      ],
      tone: "mist",
    },
    fields: [
      {
        key: "items",
        label: "Points",
        type: "list",
        max: 4,
        itemLabel: "point",
        fields: [
          {
            key: "icon",
            label: "Icon",
            type: "select",
            options: opts([
              ["truck", "Delivery"],
              ["lock", "Secure"],
              ["gift", "Gift"],
              ["heart", "Heart"],
              ["refresh", "Returns"],
              ["cross", "Cross"],
              ["star", "Star"],
              ["message", "Message"],
            ]),
          },
          { key: "title", label: "Title", type: "text", max: 40 },
          { key: "text", label: "Text", type: "text", max: 120 },
        ],
      },
      { key: "tone", label: "Background", type: "select", options: TONES },
    ],
  }),
  rich_text: def({
    label: "Text",
    description: "Headings, paragraphs, lists and links. Used for policy pages too.",
    schema: z.object({ heading: text(120), body: text(20_000), width: z.enum(["narrow", "wide"]) }),
    defaults: { heading: "", body: "Write something here.", width: "narrow" },
    fields: [
      { key: "heading", label: "Heading", type: "text", max: 120 },
      {
        key: "body",
        label: "Text",
        type: "richtext",
        rows: 14,
        max: 20_000,
        help: "## for a heading, - for a list, **bold**, *italics*, [link text](/page). A blank line starts a new paragraph.",
      },
      {
        key: "width",
        label: "Width",
        type: "select",
        options: opts([
          ["narrow", "Narrow (easy reading)"],
          ["wide", "Wide"],
        ]),
      },
    ],
  }),
  faq: def({
    label: "FAQ",
    description: "Questions and answers from Design, FAQs. Pick a group or show them all.",
    schema: z.object({ heading: text(80), group: text(60) }),
    defaults: { heading: "Questions", group: "" },
    fields: [
      { key: "heading", label: "Heading", type: "text", max: 80 },
      { key: "group", label: "Group", type: "text", max: 60, help: "Leave empty to show every group." },
    ],
  }),
  contact: def({
    label: "Contact",
    description: "How to reach you, from your store details in Settings.",
    schema: z.object({
      heading: text(80),
      body: text(600),
      showEmail: z.boolean(),
      showPhone: z.boolean(),
      showWhatsApp: z.boolean(),
      showAddress: z.boolean(),
    }),
    defaults: {
      heading: "Get in touch",
      body: "We usually reply within one working day.",
      showEmail: true,
      showPhone: true,
      showWhatsApp: true,
      showAddress: false,
    },
    fields: [
      { key: "heading", label: "Heading", type: "text", max: 80 },
      { key: "body", label: "Text", type: "textarea", rows: 3, max: 600 },
      { key: "showEmail", label: "Show email", type: "boolean" },
      { key: "showPhone", label: "Show phone", type: "boolean" },
      { key: "showWhatsApp", label: "Show WhatsApp", type: "boolean" },
      { key: "showAddress", label: "Show address", type: "boolean" },
    ],
  }),
} as const;

export type SectionType = keyof typeof SECTIONS;
export const SECTION_TYPES = Object.keys(SECTIONS) as SectionType[];
export type SectionSettings<T extends SectionType> = z.infer<(typeof SECTIONS)[T]["schema"]>;

export interface PageSection {
  id: string;
  type: string;
  hidden?: boolean;
  settings: Record<string, unknown>;
}

export const isSectionType = (t: string): t is SectionType => Object.hasOwn(SECTIONS, t);

export function newSection(type: SectionType): PageSection {
  return {
    id: crypto.randomUUID(),
    type,
    settings: structuredClone(SECTIONS[type].defaults) as Record<string, unknown>,
  };
}

/** Check every section. Returns clean sections, or errors keyed by section id then field. */
export function validateSections(
  raw: unknown,
): { ok: true; sections: PageSection[] } | { ok: false; errors: Record<string, Record<string, string>> } {
  const list = z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        type: z.string(),
        hidden: z.boolean().optional(),
        settings: z.record(z.string(), z.unknown()),
      }),
    )
    .max(40)
    .safeParse(raw);
  if (!list.success)
    return { ok: false, errors: { page: { sections: "The page could not be read. Reload and try again." } } };
  const errors: Record<string, Record<string, string>> = {};
  const sections: PageSection[] = [];
  for (const s of list.data) {
    if (!isSectionType(s.type)) {
      errors[s.id] = { type: "Unknown section" };
      continue;
    }
    const parsed = (SECTIONS[s.type].schema as z.ZodType).safeParse({
      ...SECTIONS[s.type].defaults,
      ...s.settings,
    });
    if (!parsed.success) {
      errors[s.id] = Object.fromEntries(parsed.error.issues.map((i) => [i.path.join("."), i.message]));
      continue;
    }
    sections.push({
      id: s.id,
      type: s.type,
      ...(s.hidden ? { hidden: true } : {}),
      settings: parsed.data as Record<string, unknown>,
    });
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, sections };
}

/** Every media id the sections refer to, for loading images in one query. */
export function sectionMediaIds(sections: PageSection[]): string[] {
  const ids = new Set<string>();
  for (const s of sections)
    for (const [k, v] of Object.entries(s.settings))
      if (k.endsWith("Id") && k !== "collectionId" && typeof v === "string" && v) ids.add(v);
  return [...ids];
}
