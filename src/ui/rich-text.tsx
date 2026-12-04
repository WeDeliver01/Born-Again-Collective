import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "./cn";

/**
 * A small, safe text format for page content: "## " and "### " headings, "- " lists, blank lines
 * between paragraphs, **bold**, *italics* and [text](link). Output is React elements, never raw
 * HTML, and links are limited to site paths, https, mailto and tel.
 */
const SAFE_HREF = /^(\/(?!\/)|https:\/\/|mailto:|tel:|#)/;

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|\*(.+?)\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  // biome-ignore lint/suspicious/noAssignInExpressions: standard regex loop
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${i++}`;
    if (m[1] !== undefined) out.push(<strong key={k}>{m[1]}</strong>);
    else if (m[2] !== undefined) out.push(<em key={k}>{m[2]}</em>);
    else if (m[3] !== undefined && m[4] !== undefined) {
      const href = m[4];
      if (!SAFE_HREF.test(href)) out.push(m[3]);
      else if (href.startsWith("/"))
        out.push(
          <Link key={k} href={href} className="underline underline-offset-2 hover:text-gold-deep">
            {m[3]}
          </Link>,
        );
      else
        out.push(
          <a
            key={k}
            href={href}
            className="underline underline-offset-2 hover:text-gold-deep"
            {...(href.startsWith("https://") ? { target: "_blank", rel: "noopener noreferrer" } : {})}
          >
            {m[3]}
          </a>,
        );
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

type Block = { kind: "h2" | "h3" | "p"; lines: string[] } | { kind: "ul"; lines: string[] };

/** Headings are single lines; consecutive "- " lines form a list; other lines join into paragraphs. */
function parse(text: string): Block[] {
  const blocks: Block[] = [];
  const state: { current: Block | null } = { current: null };
  const flush = () => {
    if (state.current) blocks.push(state.current);
    state.current = null;
  };
  for (const raw of text.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      flush();
      continue;
    }
    if (line.startsWith("### ") || line.startsWith("## ")) {
      flush();
      blocks.push({ kind: line.startsWith("### ") ? "h3" : "h2", lines: [line.replace(/^#{2,3} /, "")] });
      continue;
    }
    const item = /^\s*[-*] /.test(line);
    const kind = item ? "ul" : "p";
    const open = state.current;
    const block: Block = open && open.kind === kind ? open : { kind, lines: [] };
    if (block !== open) {
      flush();
      state.current = block;
    }
    block.lines.push(item ? line.replace(/^\s*[-*] /, "") : line);
  }
  flush();
  return blocks;
}

export function RichText({ text, className }: { text: string; className?: string }) {
  const nodes = parse(text).map((b, i) => {
    const k = String(i);
    switch (b.kind) {
      case "h2":
        return (
          <h2 key={k} className="pt-4 font-display text-[28px] leading-tight font-medium text-ink">
            {inline(b.lines[0]!, k)}
          </h2>
        );
      case "h3":
        return (
          <h3 key={k} className="pt-2 text-[18px] font-semibold tracking-[-0.01em] text-ink">
            {inline(b.lines[0]!, k)}
          </h3>
        );
      case "ul":
        return (
          <ul key={k} className="list-disc space-y-1.5 pl-5 marker:text-gold">
            {b.lines.map((l, j) => (
              <li key={`${k}-${j}`}>{inline(l, `${k}-${j}`)}</li>
            ))}
          </ul>
        );
      default:
        return (
          <p key={k}>
            {b.lines.flatMap((l, j) =>
              j ? [<br key={`${k}-br${j}`} />, ...inline(l, `${k}-${j}`)] : inline(l, `${k}-${j}`),
            )}
          </p>
        );
    }
  });
  return <div className={cn("space-y-4 text-[16px] leading-relaxed text-ink-soft", className)}>{nodes}</div>;
}
