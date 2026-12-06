import { newSection, type PageSection, SECTIONS, type SectionType } from "@/content/sections";

/** Pages the store needs from day one. Policy wording is a starting point to review, not legal advice. */

const section = (type: SectionType, settings: Record<string, unknown> = {}): PageSection => {
  const s = newSection(type);
  return { ...s, settings: { ...s.settings, ...settings } };
};

const text = (heading: string, body: string) =>
  section("rich_text", { heading, body: body.trim(), width: "narrow" });

export const STARTER_ACTOR = "starter";

export interface DefaultPage {
  slug: string;
  title: string;
  kind: "home" | "policy" | "landing";
  seoDescription: string;
  sections: () => PageSection[];
}

export const DEFAULT_PAGES: DefaultPage[] = [
  {
    slug: "home",
    title: "Home",
    kind: "home",
    seoDescription:
      "Christian apparel, personalised baptism shirts and gift boxes, made with care in South Africa.",
    sections: () => [
      section("hero"),
      section("product_grid"),
      section("verse"),
      section("collection_grid"),
      section("baptism_cta"),
      section("gift_boxes"),
      section("testimonials"),
      section("trust_bar", { ...SECTIONS.trust_bar.defaults }),
    ],
  },
  {
    slug: "terms",
    title: "Terms and conditions",
    kind: "policy",
    seoDescription: "The terms that apply when you buy from us.",
    sections: () => [
      text(
        "Terms and conditions",
        `
These terms apply to every order placed on this website. By placing an order you accept them.

## Orders and prices
Prices are in South African rand and include VAT where we are registered for VAT. We confirm your order by email once payment is received. If an item turns out to be unavailable after you have paid, we tell you and refund you in full.

## Payment
You can pay by card through Yoco or BobPay, or by EFT. Card payments are processed by the payment provider; we never see or store your card details. EFT orders are held for the time shown at checkout and cancelled if payment does not reflect.

## Personalised items
Baptism shirts and other personalised items are made to your instructions. Please check names, dates and wording carefully before you pay: we print exactly what you enter.

## Delivery
Delivery times and costs are shown at checkout. See our [shipping policy](/pages/shipping) for details.

## Returns
See our [returns policy](/pages/returns). Nothing in these terms limits your rights under the Consumer Protection Act or the Electronic Communications and Transactions Act.

## Privacy
We handle your personal information as described in our [privacy policy](/pages/privacy).

## Contact
Questions about an order? Use the details on our [contact page](/faq) or reply to your order email.
`,
      ),
    ],
  },
  {
    slug: "returns",
    title: "Returns and refunds",
    kind: "policy",
    seoDescription: "How to return an item and how refunds work.",
    sections: () => [
      text(
        "Returns and refunds",
        `
We want you to love what you ordered. If something is not right, we will make it right.

## Change of mind
You may cancel an online order and return unused items in their original condition within 7 days of delivery. Email us first with your order number. You pay the cost of returning the item; we refund the purchase price within 30 days of receiving it.

## Personalised items
Items made to your instructions, such as baptism shirts with a name or date, cannot be returned for a change of mind. They are covered if they are faulty or we made a mistake.

## Faulty or incorrect items
If an item is faulty, damaged or not what you ordered, tell us within 6 months of delivery. We will repair, replace or refund it, and we pay for the return.

## Refunds
Refunds go back to the card or account you paid with. Card refunds can take 5 to 10 working days to reach your account, depending on your bank.
`,
      ),
    ],
  },
  {
    slug: "privacy",
    title: "Privacy policy",
    kind: "policy",
    seoDescription: "What personal information we collect, why, and your rights under POPIA.",
    sections: () => [
      text(
        "Privacy policy",
        `
We respect your privacy and handle your personal information in line with the Protection of Personal Information Act (POPIA).

## What we collect
- Your name, email address, phone number and delivery address when you order.
- Your order history, saved addresses and wishlist if you create an account.
- Anonymous browsing statistics, using a short-lived cookie that holds no personal information.

## Why we use it
To process and deliver your orders, to send order and delivery updates, to answer your questions, and, only if you agree, to send you WhatsApp messages.

## Who we share it with
Only with the companies needed to complete your order: our payment providers (Yoco, BobPay), our courier (Pudo), our email provider, and our reporting provider (Operandis), which receives order details such as your name, email address and what you bought so we can see how the shop is doing. We never sell your information.

## How long we keep it
Order records are kept for as long as tax law requires. Everything else is deleted when you ask us to, or when you delete your account.

## Your rights
You may ask what information we hold about you, ask us to correct it, or ask us to delete it. Signed-in customers can download their data and delete their account from the account page. You may also complain to the Information Regulator.
`,
      ),
    ],
  },
  {
    slug: "shipping",
    title: "Shipping",
    kind: "policy",
    seoDescription: "Delivery options, costs and times.",
    sections: () => [
      text(
        "Shipping",
        `
We deliver across South Africa with Pudo, to your door or to a Pudo locker near you.

## Options
- **Pudo to your door**. The cost is calculated at checkout from your address and parcel size.
- **Pudo locker** near you. Choose it at checkout; the price depends on the size of your parcel. Pudo sends you a collection code when your parcel is in the locker.
- **Collect** from our studio, free, where offered.

## Times
In-stock items usually leave within 2 working days of payment. Personalised items take longer to make; the time is shown on the product. Pudo delivery then takes 1 to 4 working days depending on where you are.

## Tracking
You receive a tracking link by email as soon as your parcel is booked, and you can follow your order from the link in your confirmation email.
`,
      ),
    ],
  },
];

export const POLICY_SLUGS = DEFAULT_PAGES.filter((p) => p.kind === "policy").map((p) => p.slug);
