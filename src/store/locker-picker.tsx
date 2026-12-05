"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { LockerMatch } from "@/server/shipping/pudo";
import { searchLockersAction } from "./checkout-actions";

export interface PickedLocker {
  id: string;
  name: string;
  address: string;
  hours?: string;
}

const inputCls =
  "h-12 w-full rounded-[var(--radius-md)] border border-line bg-paper px-3.5 text-[15px] placeholder:text-muted/70 focus:border-ink focus:outline-none aria-[invalid=true]:border-danger";

/**
 * Pudo locker search for checkout: type a name, suburb or postal code, or use the phone's
 * location for the nearest lockers. The locker's code is what the order keeps; the server checks
 * it against Pudo's list again when the order is placed.
 */
export function LockerPicker({
  value,
  onChange,
  error,
}: {
  value: PickedLocker | null;
  onChange: (locker: PickedLocker | null) => void;
  error?: string;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<LockerMatch[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const seq = useRef(0);

  const run = useCallback(async (input: { query?: string; lat?: number; lng?: number }) => {
    const n = ++seq.current;
    setBusy(true);
    setMessage("");
    const res = await searchLockersAction(input).catch(() => ({
      ok: false,
      message: "Lockers could not be loaded. Please try again.",
      lockers: [] as LockerMatch[],
    }));
    if (n !== seq.current) return;
    setBusy(false);
    setResults(res.lockers);
    setMessage(
      res.ok
        ? res.lockers.length
          ? ""
          : "No lockers match. Try a suburb, town or postal code."
        : res.message,
    );
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      seq.current++;
      setResults([]);
      setMessage("");
      setBusy(false);
      return;
    }
    const t = setTimeout(() => run({ query: q }), 300);
    return () => clearTimeout(t);
  }, [query, run]);

  const nearMe = () => {
    if (!navigator.geolocation) {
      setMessage("Your browser cannot share your location. Search by suburb instead.");
      return;
    }
    setBusy(true);
    setMessage("");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setQuery("");
        run({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      },
      () => {
        setBusy(false);
        setMessage("We could not get your location. Search by suburb or postal code instead.");
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 },
    );
  };

  if (value) {
    return (
      <div className="flex items-start justify-between gap-4 rounded-[var(--radius-md)] border border-ink p-4 text-[14px]">
        <div>
          <p className="font-medium">{value.name}</p>
          {value.address ? <p className="mt-0.5 text-ink-soft">{value.address}</p> : null}
          {value.hours ? <p className="mt-0.5 text-[13px] text-muted">Open {value.hours}</p> : null}
        </div>
        <button type="button" className="shrink-0 text-[13px] underline" onClick={() => onChange(null)}>
          Change
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <label className="block">
        <span className="mb-1.5 block text-[13px] text-ink-soft">Find your Pudo locker</span>
        <input
          type="search"
          name="lockerSearch"
          autoComplete="off"
          placeholder="Suburb, town, postal code or locker name"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-invalid={error ? true : undefined}
          className={inputCls}
        />
      </label>
      <button type="button" onClick={nearMe} className="text-[13px] underline" disabled={busy}>
        Use my location
      </button>
      {error ? <p className="text-[12px] text-danger">{error}</p> : null}
      <div aria-live="polite">
        {busy ? <p className="text-[14px] text-muted">Finding lockers…</p> : null}
        {!busy && message ? <p className="text-[14px] text-muted">{message}</p> : null}
      </div>
      {!busy && results.length ? (
        <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-md)] border border-line">
          {results.map((l) => (
            <li key={l.code}>
              <button
                type="button"
                onClick={() => onChange({ id: l.code, name: l.name, address: l.address, hours: l.hours })}
                className="flex w-full items-start justify-between gap-4 p-3.5 text-left text-[14px] hover:bg-mist"
              >
                <span>
                  <span className="block font-medium">{l.name}</span>
                  <span className="block text-[13px] text-ink-soft">{l.address}</span>
                  {l.hours ? <span className="block text-[12px] text-muted">Open {l.hours}</span> : null}
                </span>
                {l.distanceKm !== null ? (
                  <span className="shrink-0 text-[13px] text-muted">{l.distanceKm} km</span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
