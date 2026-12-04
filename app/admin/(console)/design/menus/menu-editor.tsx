"use client";

import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Input } from "@/ui/form";

/** Rows of link text and address. Posted as repeated "label" and "href" fields, in order. */
export function MenuRows({ initial }: { initial: { label: string; href: string }[] }) {
  const [rows, setRows] = useState(() => initial.map((r) => ({ ...r, key: crypto.randomUUID() })));
  const move = (i: number, j: number) =>
    setRows((r) => {
      const next = [...r];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-[minmax(0,1fr)_1.4fr_auto] gap-2 text-[12px] text-muted">
        <span>Link text</span>
        <span>Goes to</span>
        <span className="w-24" />
      </div>
      {rows.map((r, i) => (
        <div key={r.key} className="grid grid-cols-[minmax(0,1fr)_1.4fr_auto] items-center gap-2">
          <Input name="label" defaultValue={r.label} maxLength={40} aria-label={`Link ${i + 1} text`} />
          <Input
            name="href"
            defaultValue={r.href}
            maxLength={500}
            placeholder="/collections/tees"
            aria-label={`Link ${i + 1} address`}
          />
          <div className="flex w-24">
            <button
              type="button"
              aria-label="Move up"
              disabled={i === 0}
              onClick={() => move(i, i - 1)}
              className="flex h-8 w-8 items-center justify-center rounded text-muted hover:bg-mist disabled:opacity-30"
            >
              <ArrowUp size={14} />
            </button>
            <button
              type="button"
              aria-label="Move down"
              disabled={i === rows.length - 1}
              onClick={() => move(i, i + 1)}
              className="flex h-8 w-8 items-center justify-center rounded text-muted hover:bg-mist disabled:opacity-30"
            >
              <ArrowDown size={14} />
            </button>
            <button
              type="button"
              aria-label="Remove link"
              onClick={() => setRows((x) => x.filter((y) => y.key !== r.key))}
              className="flex h-8 w-8 items-center justify-center rounded text-muted hover:bg-mist hover:text-danger"
            >
              <Trash2 size={14} />
            </button>
          </div>
        </div>
      ))}
      {rows.length < 12 ? (
        <button
          type="button"
          onClick={() => setRows((r) => [...r, { label: "", href: "", key: crypto.randomUUID() }])}
          className="inline-flex items-center gap-1.5 text-[13px] text-gold-deep hover:underline"
        >
          <Plus size={14} /> Add a link
        </button>
      ) : null}
    </div>
  );
}
