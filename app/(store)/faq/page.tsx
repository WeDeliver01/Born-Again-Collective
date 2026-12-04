import type { Metadata } from "next";
import { SECTIONS } from "@/content/sections";
import { ContactBlock, FaqList } from "@/store/sections/render";

export const metadata: Metadata = {
  title: "Questions",
  description: "Answers about orders, delivery, sizing, personalisation and returns.",
};

export default function FaqPage() {
  return (
    <div className="space-y-20">
      <FaqList heading="Questions" first />
      <ContactBlock s={{ ...SECTIONS.contact.defaults, heading: "Still need help?" }} />
    </div>
  );
}
