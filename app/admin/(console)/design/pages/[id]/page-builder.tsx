"use client";

import { ArrowDown, ArrowUp, Copy, Eye, EyeOff, ImagePlus, Plus, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import {
  type Field,
  newSection,
  type PageSection,
  SECTION_TYPES,
  SECTIONS,
  type SectionType,
} from "@/content/sections";
import { Button } from "@/ui/button";
import { cn } from "@/ui/cn";
import { Input, Select, Textarea } from "@/ui/form";
import { saveDraftAction, uploadSectionImageAction } from "../../actions";

interface Ctx {
  collections: { id: string; title: string }[];
  thumbs: Record<string, string>;
  addThumb: (id: string, src: string) => void;
}

const typeOf = (s: PageSection) => s.type as SectionType;
const summary = (s: PageSection) => {
  const v = s.settings;
  const t = (v.heading || v.text || v.eyebrow || "") as string;
  return t.length > 48 ? `${t.slice(0, 46)}...` : t;
};

export function PageBuilder({
  pageId,
  initialSections,
  token: initialToken,
  collections,
  thumbs: initialThumbs,
  livePath,
}: {
  pageId: string;
  initialSections: PageSection[];
  token: string;
  collections: { id: string; title: string }[];
  thumbs: Record<string, string>;
  livePath: string;
}) {
  const router = useRouter();
  const [sections, setSections] = useState(initialSections);
  const [selected, setSelected] = useState<string | null>(initialSections[0]?.id ?? null);
  const [adding, setAdding] = useState(initialSections.length === 0);
  const [dirty, setDirty] = useState(false);
  const [token, setToken] = useState(initialToken);
  const [thumbs, setThumbs] = useState(initialThumbs);
  const [errors, setErrors] = useState<Record<string, Record<string, string>>>({});
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();

  // A restored version replaces the draft from the server. Keyed on the draft's content token, so
  // saving page details or publishing never throws away edits in progress.
  // biome-ignore lint/correctness/useExhaustiveDependencies: initialSections changes exactly when initialToken does
  useEffect(() => {
    setSections(initialSections);
    setToken(initialToken);
    setDirty(false);
  }, [initialToken]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const ctx: Ctx = useMemo(
    () => ({ collections, thumbs, addThumb: (id, src) => setThumbs((t) => ({ ...t, [id]: src })) }),
    [collections, thumbs],
  );

  const change = (next: PageSection[]) => {
    setSections(next);
    setDirty(true);
    setStatus(null);
  };
  const update = (id: string, key: string, value: unknown) =>
    change(sections.map((s) => (s.id === id ? { ...s, settings: { ...s.settings, [key]: value } } : s)));
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= sections.length) return;
    const next = [...sections];
    [next[i], next[j]] = [next[j]!, next[i]!];
    change(next);
  };
  const add = (type: SectionType) => {
    const s = newSection(type);
    const at = selected ? sections.findIndex((x) => x.id === selected) + 1 : sections.length;
    change([...sections.slice(0, at), s, ...sections.slice(at)]);
    setSelected(s.id);
    setAdding(false);
  };

  const save = (publish: boolean, then?: () => void) =>
    start(async () => {
      const r = await saveDraftAction(pageId, sections, token, publish);
      setErrors(r.sectionErrors ?? {});
      setStatus({ ok: r.ok, message: r.message });
      if (r.ok) {
        if (r.token) setToken(r.token);
        setDirty(false);
        then?.();
        router.refresh();
      } else if (r.sectionErrors) {
        const first = sections.find((s) => r.sectionErrors?.[s.id]);
        if (first) setSelected(first.id);
      }
    });

  const current = sections.find((s) => s.id === selected) ?? null;

  return (
    <div className="space-y-4">
      <div className="sticky top-0 z-20 -mx-2 flex flex-wrap items-center gap-3 rounded-[var(--radius-lg)] border border-line bg-paper/95 px-4 py-3 backdrop-blur">
        <p
          className={cn(
            "mr-auto text-sm",
            status ? (status.ok ? "text-success" : "text-danger") : "text-muted",
          )}
          role="status"
        >
          {status?.message ?? (dirty ? "Unsaved changes" : "All changes saved")}
        </p>
        <Button variant="secondary" disabled={pending || !dirty} onClick={() => save(false)}>
          Save draft
        </Button>
        <Button
          variant="secondary"
          disabled={pending}
          onClick={() => {
            // Open the tab now (a later window.open is blocked as a pop-up), then load it once saved.
            const tab = window.open("about:blank", "_blank");
            save(false, () => {
              if (tab) tab.location.href = `/preview/${pageId}`;
            });
          }}
        >
          Preview
        </Button>
        <Button
          variant="gold"
          disabled={pending}
          onClick={() => {
            if (window.confirm(`Publish this page? It goes live at ${livePath}.`)) save(true);
          }}
        >
          {pending ? "Working" : "Publish"}
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[340px_1fr]">
        <div className="space-y-3">
          <ol className="space-y-2" aria-label="Sections">
            {sections.map((s, i) => {
              const def = SECTIONS[typeOf(s)];
              const hasError = Boolean(errors[s.id]);
              return (
                <li
                  key={s.id}
                  className={cn(
                    "rounded-[var(--radius-md)] border bg-paper transition",
                    s.id === selected ? "border-ink shadow-sm" : "border-line hover:border-ink/30",
                    hasError && "border-danger",
                    s.hidden && "opacity-60",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelected(s.id);
                      setAdding(false);
                    }}
                    className="block w-full px-4 pt-3 pb-1 text-left"
                  >
                    <span className="flex items-center gap-2 text-[14px] font-medium">
                      {def?.label ?? s.type}
                      {s.hidden ? <span className="text-[12px] font-normal text-muted">Hidden</span> : null}
                      {hasError ? (
                        <span className="text-[12px] font-normal text-danger">Needs attention</span>
                      ) : null}
                    </span>
                    <span className="block truncate text-[12px] text-muted">
                      {summary(s) || def?.description}
                    </span>
                  </button>
                  <div className="flex gap-0.5 px-2 pb-2">
                    <IconBtn label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                      <ArrowUp size={15} />
                    </IconBtn>
                    <IconBtn
                      label="Move down"
                      disabled={i === sections.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      <ArrowDown size={15} />
                    </IconBtn>
                    <IconBtn
                      label={s.hidden ? "Show" : "Hide"}
                      onClick={() =>
                        change(sections.map((x) => (x.id === s.id ? { ...x, hidden: !x.hidden } : x)))
                      }
                    >
                      {s.hidden ? <Eye size={15} /> : <EyeOff size={15} />}
                    </IconBtn>
                    <IconBtn
                      label="Duplicate"
                      onClick={() => {
                        const copy = { ...structuredClone(s), id: crypto.randomUUID() };
                        change([...sections.slice(0, i + 1), copy, ...sections.slice(i + 1)]);
                        setSelected(copy.id);
                      }}
                    >
                      <Copy size={15} />
                    </IconBtn>
                    <IconBtn
                      label="Remove"
                      className="ml-auto hover:text-danger"
                      onClick={() => {
                        if (!window.confirm(`Remove the ${def?.label ?? "section"} section?`)) return;
                        change(sections.filter((x) => x.id !== s.id));
                        if (selected === s.id)
                          setSelected(sections[i + 1]?.id ?? sections[i - 1]?.id ?? null);
                      }}
                    >
                      <Trash2 size={15} />
                    </IconBtn>
                  </div>
                </li>
              );
            })}
          </ol>
          <Button variant="secondary" className="w-full" onClick={() => setAdding(true)}>
            <Plus size={16} /> Add a section
          </Button>
        </div>

        <div className="rounded-[var(--radius-lg)] border border-line bg-paper">
          {adding ? (
            <div className="p-6">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-[17px] font-semibold">Add a section</h2>
                {sections.length ? (
                  <IconBtn label="Close" onClick={() => setAdding(false)}>
                    <X size={16} />
                  </IconBtn>
                ) : null}
              </div>
              <p className="mb-5 text-sm text-muted">
                It is added after the selected section. You can move it afterwards.
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {SECTION_TYPES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => add(t)}
                    className="rounded-[var(--radius-md)] border border-line p-4 text-left transition hover:border-ink"
                  >
                    <span className="block text-[14px] font-medium">{SECTIONS[t].label}</span>
                    <span className="mt-1 block text-[13px] text-muted">{SECTIONS[t].description}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : current ? (
            <SectionForm
              key={current.id}
              section={current}
              errors={errors[current.id] ?? {}}
              ctx={ctx}
              onChange={(k, v) => update(current.id, k, v)}
            />
          ) : (
            <p className="p-10 text-center text-sm text-muted">Choose a section to edit, or add one.</p>
          )}
        </div>
      </div>
    </div>
  );
}

function IconBtn({
  label,
  onClick,
  disabled,
  className,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] text-muted transition hover:bg-mist hover:text-ink disabled:opacity-30",
        className,
      )}
    >
      {children}
    </button>
  );
}

function SectionForm({
  section,
  errors,
  ctx,
  onChange,
}: {
  section: PageSection;
  errors: Record<string, string>;
  ctx: Ctx;
  onChange: (key: string, value: unknown) => void;
}) {
  const def = SECTIONS[section.type as SectionType];
  if (!def)
    return <p className="p-6 text-sm text-danger">This section type is no longer available. Remove it.</p>;
  const values = { ...def.defaults, ...section.settings } as Record<string, unknown>;
  return (
    <div className="p-6">
      <h2 className="text-[17px] font-semibold">{def.label}</h2>
      <p className="mt-1 mb-6 text-sm text-muted">{def.description}</p>
      <div className="space-y-5">
        {def.fields.map((f) => (
          <FieldInput
            key={f.key}
            id={`${section.id}-${f.key}`}
            field={f}
            value={values[f.key]}
            error={errors[f.key] ?? Object.entries(errors).find(([k]) => k.startsWith(`${f.key}.`))?.[1]}
            ctx={ctx}
            onChange={(v) => onChange(f.key, v)}
          />
        ))}
      </div>
    </div>
  );
}

function FieldInput({
  id,
  field: f,
  value,
  error,
  ctx,
  onChange,
}: {
  id: string;
  field: Field;
  value: unknown;
  error?: string;
  ctx: Ctx;
  onChange: (v: unknown) => void;
}) {
  const label = (
    <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium text-ink-soft">
      {f.label}
    </label>
  );
  const foot = error ? (
    <p className="mt-1 text-[13px] text-danger">{error}</p>
  ) : f.help ? (
    <p className="mt-1 text-[13px] text-muted">{f.help}</p>
  ) : null;
  const invalid = error ? true : undefined;

  switch (f.type) {
    case "text":
    case "url":
      return (
        <div>
          {label}
          <Input
            id={id}
            value={String(value ?? "")}
            maxLength={f.type === "text" ? f.max : 500}
            placeholder={f.placeholder ?? (f.type === "url" ? "/shop" : undefined)}
            aria-invalid={invalid}
            onChange={(e) => onChange(e.target.value)}
          />
          {foot}
        </div>
      );
    case "textarea":
    case "richtext":
      return (
        <div>
          {label}
          <Textarea
            id={id}
            rows={f.rows ?? 4}
            maxLength={f.max}
            value={String(value ?? "")}
            aria-invalid={invalid}
            className={f.type === "richtext" ? "font-mono text-[13px] leading-relaxed" : undefined}
            onChange={(e) => onChange(e.target.value)}
          />
          {foot ??
            (f.type === "richtext" ? (
              <p className="mt-1 text-[13px] text-muted">
                ## heading, - list, **bold**, *italics*, [link](/page)
              </p>
            ) : null)}
        </div>
      );
    case "number":
      return (
        <div>
          {label}
          <Input
            id={id}
            type="number"
            min={f.min}
            max={f.max}
            value={Number(value ?? f.min)}
            aria-invalid={invalid}
            className="w-32"
            onChange={(e) =>
              onChange(Math.max(f.min, Math.min(f.max, Math.round(Number(e.target.value) || f.min))))
            }
          />
          {foot}
        </div>
      );
    case "boolean":
      return (
        <label className="flex items-center gap-2.5 text-[15px]">
          <input
            type="checkbox"
            checked={Boolean(value)}
            onChange={(e) => onChange(e.target.checked)}
            className="size-4 accent-ink"
          />
          {f.label}
        </label>
      );
    case "select":
      return (
        <div>
          {label}
          <Select
            id={id}
            value={String(value ?? "")}
            onChange={(e) => onChange(e.target.value)}
            aria-invalid={invalid}
          >
            {f.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
          {foot}
        </div>
      );
    case "collection":
      return (
        <div>
          {label}
          <Select
            id={id}
            value={String(value ?? "")}
            onChange={(e) => onChange(e.target.value)}
            aria-invalid={invalid}
          >
            <option value="">Choose a collection</option>
            {ctx.collections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </Select>
          {foot}
        </div>
      );
    case "image":
      return (
        <ImageInput
          id={id}
          label={f.label}
          value={String(value ?? "")}
          ctx={ctx}
          onChange={onChange}
          foot={foot}
        />
      );
    case "list":
      return (
        <ListInput
          id={id}
          field={f}
          value={Array.isArray(value) ? value : []}
          error={error}
          ctx={ctx}
          onChange={onChange}
        />
      );
  }
}

function ImageInput({
  id,
  label,
  value,
  ctx,
  onChange,
  foot,
}: {
  id: string;
  label: string;
  value: string;
  ctx: Ctx;
  onChange: (v: unknown) => void;
  foot: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  return (
    <div>
      <p className="mb-1.5 text-[13px] font-medium text-ink-soft">{label}</p>
      <div className="flex items-center gap-4">
        <div className="flex h-20 w-28 items-center justify-center overflow-hidden rounded-[var(--radius-md)] border border-line bg-mist">
          {value && ctx.thumbs[value] ? (
            // biome-ignore lint/performance/noImgElement: admin thumbnail
            <img src={ctx.thumbs[value]} alt="" className="h-full w-full object-cover" />
          ) : (
            <ImagePlus size={20} className="text-muted" aria-hidden />
          )}
        </div>
        <div className="space-y-2">
          <label
            htmlFor={id}
            className="inline-flex cursor-pointer items-center rounded-[var(--radius-button)] border border-line px-3 py-1.5 text-[13px] hover:border-ink"
          >
            {busy ? "Uploading" : value ? "Replace" : "Upload"}
            <input
              id={id}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/avif"
              className="sr-only"
              disabled={busy}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                setBusy(true);
                setErr("");
                const fd = new FormData();
                fd.set("file", file);
                const r = await uploadSectionImageAction(fd);
                setBusy(false);
                if (!r.ok) return setErr(r.message);
                ctx.addThumb(r.id, r.src);
                onChange(r.id);
              }}
            />
          </label>
          {value ? (
            <button
              type="button"
              onClick={() => onChange("")}
              className="block text-[13px] text-muted hover:text-danger"
            >
              Remove image
            </button>
          ) : null}
        </div>
      </div>
      {err ? <p className="mt-1 text-[13px] text-danger">{err}</p> : foot}
    </div>
  );
}

function ListInput({
  id,
  field: f,
  value,
  error,
  ctx,
  onChange,
}: {
  id: string;
  field: Extract<Field, { type: "list" }>;
  value: Record<string, unknown>[];
  error?: string;
  ctx: Ctx;
  onChange: (v: unknown) => void;
}) {
  const blank = () =>
    Object.fromEntries(f.fields.map((x) => [x.key, x.type === "select" ? x.options[0]?.value : ""]));
  const set = (i: number, key: string, v: unknown) =>
    onChange(value.map((item, j) => (j === i ? { ...item, [key]: v } : item)));
  return (
    <fieldset>
      <legend className="mb-2 text-[13px] font-medium text-ink-soft">{f.label}</legend>
      <div className="space-y-3">
        {value.map((item, i) => (
          <div key={i} className="rounded-[var(--radius-md)] border border-line p-4">
            <div className="mb-3 flex items-center gap-1">
              <span className="mr-auto text-[13px] text-muted">
                {f.itemLabel[0]?.toUpperCase()}
                {f.itemLabel.slice(1)} {i + 1}
              </span>
              <IconBtn label="Move up" disabled={i === 0} onClick={() => onChange(swap(value, i, i - 1))}>
                <ArrowUp size={14} />
              </IconBtn>
              <IconBtn
                label="Move down"
                disabled={i === value.length - 1}
                onClick={() => onChange(swap(value, i, i + 1))}
              >
                <ArrowDown size={14} />
              </IconBtn>
              <IconBtn
                label={`Remove ${f.itemLabel}`}
                onClick={() => onChange(value.filter((_, j) => j !== i))}
              >
                <Trash2 size={14} />
              </IconBtn>
            </div>
            <div className="space-y-3">
              {f.fields.map((sub) => (
                <FieldInput
                  key={sub.key}
                  id={`${id}-${i}-${sub.key}`}
                  field={sub}
                  value={item[sub.key]}
                  ctx={ctx}
                  onChange={(v) => set(i, sub.key, v)}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
      {value.length < f.max ? (
        <button
          type="button"
          onClick={() => onChange([...value, blank()])}
          className="mt-3 inline-flex items-center gap-1.5 text-[13px] text-gold-deep hover:underline"
        >
          <Plus size={14} /> Add a {f.itemLabel}
        </button>
      ) : null}
      {error ? (
        <p className="mt-1 text-[13px] text-danger">{error}</p>
      ) : f.help ? (
        <p className="mt-1 text-[13px] text-muted">{f.help}</p>
      ) : null}
    </fieldset>
  );
}

function swap<T>(arr: T[], i: number, j: number): T[] {
  const next = [...arr];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}
