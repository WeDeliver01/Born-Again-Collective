import type { Metadata } from "next";
import { ActionForm } from "@/admin/action-form";
import { Field, Input, Select } from "@/ui/form";
import { Card, PageHeader } from "@/ui/surface";
import { createProductAction } from "../actions";

export const metadata: Metadata = { title: "New product" };

export default function NewProduct() {
  return (
    <>
      <PageHeader
        title="New product"
        description="Start with the basics. Sizes, photos and the rest come next."
      />
      <Card className="max-w-2xl p-6">
        <ActionForm action={createProductAction} submitLabel="Create product">
          <Field label="Title" htmlFor="title">
            <Input id="title" name="title" required maxLength={120} autoFocus />
          </Field>
          <Field
            label="Type"
            htmlFor="kind"
            help="Baptism shirts let the customer choose a quote and enter a date. Add-ons can be added to gift boxes."
          >
            <Select id="kind" name="kind" defaultValue="standard">
              <option value="standard">Shirt / standard product</option>
              <option value="baptism">Baptism shirt (customised)</option>
              <option value="gift_box">Gift box</option>
              <option value="addon">Add-on for gift boxes</option>
            </Select>
          </Field>
          <Field label="Price (R)" htmlFor="price">
            <Input
              id="price"
              name="price"
              inputMode="decimal"
              required
              placeholder="350.00"
              className="max-w-40"
            />
          </Field>
        </ActionForm>
      </Card>
    </>
  );
}
