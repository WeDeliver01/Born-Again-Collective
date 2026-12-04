"use client";

import { useId, useState } from "react";
import { formatMoney } from "@/ui/format";

interface Day {
  day: string;
  revenueCents: number;
  orders: number;
}

const W = 720;
const H = 220;
const PAD = { top: 12, right: 8, bottom: 26, left: 52 };
const BAR_MAX = 24;

/** Round up to 1, 2 or 5 times a power of ten so the axis reads cleanly. */
function niceMax(v: number) {
  if (v <= 0) return 100_000; // R 1 000 when there are no sales yet
  const exp = 10 ** Math.floor(Math.log10(v));
  const f = v / exp;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * exp;
}

function axisRand(cents: number) {
  const r = cents / 100;
  if (r >= 10_000) return `R ${Math.round(r / 1000)}K`;
  return `R ${r.toLocaleString("en-ZA").replace(/,/g, " ")}`;
}

const dayLabel = (iso: string, opts: Intl.DateTimeFormatOptions) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString("en-ZA", opts);

/** Daily net sales as columns. One series, so no legend: the card title names it. */
export function RevenueChart({ data }: { data: Day[] }) {
  const [active, setActive] = useState<number | null>(null);
  const tableId = useId();
  const max = niceMax(Math.max(...data.map((d) => d.revenueCents)));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(max * f));
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const band = plotW / data.length;
  const barW = Math.min(BAR_MAX, Math.max(4, band - 6));
  const y = (v: number) => PAD.top + plotH - (v / max) * plotH;
  const a = active === null ? null : data[active];

  return (
    <div>
      <div className="relative">
        {/* biome-ignore lint/a11y/useSemanticElements: an SVG cannot be a fieldset; a group, not an image, because each day inside is focusable */}
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="block h-auto w-full"
          role="group"
          aria-label={`Net sales per day for the last ${data.length} days. The table below lists each day.`}
          onPointerLeave={() => setActive(null)}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line
                x1={PAD.left}
                x2={W - PAD.right}
                y1={y(t)}
                y2={y(t)}
                stroke="var(--color-line)"
                strokeWidth={1}
              />
              <text
                x={PAD.left - 8}
                y={y(t)}
                dy="0.32em"
                textAnchor="end"
                className="fill-muted text-[11px] tabular-nums"
              >
                {axisRand(t)}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const x = PAD.left + i * band + (band - barW) / 2;
            const h = Math.max(0, plotH - (y(d.revenueCents) - PAD.top));
            const top = PAD.top + plotH - h;
            const r = Math.min(4, h, barW / 2);
            // Rounded at the data end, square on the baseline.
            const path = h
              ? `M${x},${top + h}V${top + r}Q${x},${top} ${x + r},${top}H${x + barW - r}Q${x + barW},${top} ${x + barW},${top + r}V${top + h}Z`
              : "";
            // Weekly labels counted back from today, so the latest day is always named.
            const showLabel = (data.length - 1 - i) % 7 === 0;
            return (
              <g key={d.day}>
                {path ? (
                  <path d={path} fill={active === i ? "var(--color-ink)" : "var(--color-gold-deep)"} />
                ) : null}
                {/* The hit target is the whole column band, taller and wider than the mark. */}
                {/* biome-ignore lint/a11y/useSemanticElements: an SVG rect cannot be a button element */}
                <rect
                  x={PAD.left + i * band}
                  y={PAD.top}
                  width={band}
                  height={plotH}
                  fill="transparent"
                  tabIndex={0}
                  role="button"
                  aria-label={`${dayLabel(d.day, { weekday: "long", day: "numeric", month: "long" })}: ${formatMoney(d.revenueCents)}, ${d.orders} ${d.orders === 1 ? "order" : "orders"}`}
                  onPointerEnter={() => setActive(i)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  className="outline-none focus-visible:stroke-gold focus-visible:stroke-2"
                />
                {showLabel ? (
                  <text x={x + barW / 2} y={H - 8} textAnchor="middle" className="fill-muted text-[11px]">
                    {dayLabel(d.day, { day: "numeric", month: "short" })}
                  </text>
                ) : null}
              </g>
            );
          })}
          <line
            x1={PAD.left}
            x2={W - PAD.right}
            y1={PAD.top + plotH}
            y2={PAD.top + plotH}
            stroke="var(--color-muted)"
            strokeWidth={1}
          />
        </svg>
        {a && active !== null ? (
          <div
            className={`pointer-events-none absolute top-0 z-10 rounded-[var(--radius-md)] border border-line bg-paper px-3 py-2 text-[13px] whitespace-nowrap shadow-sm ${
              active > data.length * 0.7
                ? "-translate-x-full"
                : active < data.length * 0.3
                  ? ""
                  : "-translate-x-1/2"
            }`}
            style={{ left: `${((PAD.left + (active + 0.5) * band) / W) * 100}%` }}
          >
            <p className="font-semibold tabular-nums">{formatMoney(a.revenueCents)}</p>
            <p className="text-muted">
              {a.orders} {a.orders === 1 ? "order" : "orders"} ·{" "}
              {dayLabel(a.day, { weekday: "short", day: "numeric", month: "short" })}
            </p>
          </div>
        ) : null}
      </div>
      <details className="mt-3 text-[13px]">
        <summary className="cursor-pointer text-muted hover:text-ink" aria-controls={tableId}>
          Show as a table
        </summary>
        <div className="mt-2 max-h-64 overflow-auto">
          <table id={tableId} className="w-full text-left">
            <thead className="text-muted">
              <tr>
                <th className="py-1 font-medium">Day</th>
                <th className="py-1 text-right font-medium">Orders</th>
                <th className="py-1 text-right font-medium">Net sales</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {[...data].reverse().map((d) => (
                <tr key={d.day} className="border-t border-line">
                  <td className="py-1">
                    {dayLabel(d.day, { weekday: "short", day: "numeric", month: "short" })}
                  </td>
                  <td className="py-1 text-right">{d.orders}</td>
                  <td className="py-1 text-right">{formatMoney(d.revenueCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
