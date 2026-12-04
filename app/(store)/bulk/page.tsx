import type { Metadata } from "next";
import { getDb } from "@/db/client";
import { getSetting } from "@/server/settings/service";
import { QuoteForm } from "@/store/quote-form";

export const metadata: Metadata = {
  title: "Group and church orders",
  description: "Matching shirts for your church, small group, school or event. Ask for a quote.",
};

export default async function BulkPage() {
  const terms = await getSetting(getDb(), "quotes.terms");
  return (
    <div className="mx-auto max-w-6xl px-5 pt-14 sm:px-8">
      <div className="grid grid-cols-1 gap-14 lg:grid-cols-[minmax(0,1fr)_1.2fr]">
        <div>
          <p className="text-[12px] font-medium tracking-[0.18em] text-gold-deep uppercase">Group orders</p>
          <h1 className="mt-3 font-display text-4xl leading-tight font-medium sm:text-5xl">
            One body, one shirt
          </h1>
          <p className="mt-5 text-[16px] leading-relaxed text-ink-soft">
            Outreach weekends, baptism Sundays, youth camps and choirs. Tell us what you need and we send a
            quote within {terms.responseDays} working days, with a link to pay when you are ready.
          </p>
          <ul className="mt-8 space-y-4 text-[15px] text-ink-soft">
            <li>
              <span className="font-medium text-ink">Group pricing</span> from {terms.minimumQuantity} pieces,
              better the more you order.
            </li>
            <li>
              <span className="font-medium text-ink">Mixed sizes</span> on one order. Add the size split if
              you know it.
            </li>
            <li>
              <span className="font-medium text-ink">Your own wording or date</span> on baptism and event
              shirts.
            </li>
            <li>
              <span className="font-medium text-ink">Delivered</span> to your church or collected from our
              studio.
            </li>
          </ul>
        </div>
        <QuoteForm />
      </div>
    </div>
  );
}
