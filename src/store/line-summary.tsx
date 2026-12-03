import type { Personalisation } from "@/db/schema/commerce";

/** The customer's choices on a line, as shown in the bag, checkout, order page and admin. */
export function LineDetails({
  variantTitle,
  personalisation,
}: {
  variantTitle: string;
  personalisation: Personalisation;
}) {
  const b = personalisation.baptism;
  return (
    <div className="space-y-0.5 text-[13px] text-muted">
      {variantTitle ? <p>{variantTitle}</p> : null}
      {b ? (
        <p>
          <span className="font-display text-[15px] text-ink-soft italic">“{b.quoteText}”</span>
          <br />
          Date:{" "}
          {new Date(`${b.date}T12:00:00`).toLocaleDateString("en-ZA", {
            day: "numeric",
            month: "long",
            year: "numeric",
          })}
        </p>
      ) : null}
      {personalisation.giftMessage ? (
        <p className="whitespace-pre-line">Card: “{personalisation.giftMessage}”</p>
      ) : null}
    </div>
  );
}
