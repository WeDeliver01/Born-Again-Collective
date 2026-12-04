import { templateDef } from "@/server/notifications/templates";
import { formatDateTime } from "@/ui/format";
import { Badge } from "@/ui/surface";
import { DataTable, Td } from "@/ui/table";

interface Row {
  id: number;
  channel: string;
  template: string;
  recipient: string;
  subject: string | null;
  status: "queued" | "sent" | "failed";
  provider: string | null;
  error: string | null;
  createdAt: Date;
}

export function NotificationLog({ rows, showTemplate = true }: { rows: Row[]; showTemplate?: boolean }) {
  return (
    <DataTable head={["Sent", ...(showTemplate ? ["Email"] : []), "To", "Subject", "Result"]}>
      {rows.map((r) => (
        <tr key={r.id}>
          <Td className="whitespace-nowrap text-muted">{formatDateTime(r.createdAt)}</Td>
          {showTemplate ? <Td>{templateDef(r.template)?.name ?? r.template}</Td> : null}
          <Td className="max-w-56 truncate">{r.recipient}</Td>
          <Td className="max-w-72 truncate">{r.subject}</Td>
          <Td>
            <Badge tone={r.status === "sent" ? "success" : r.status === "failed" ? "danger" : "neutral"}>
              {r.status === "sent"
                ? `Sent${r.provider ? ` via ${r.provider}` : ""}`
                : r.status === "failed"
                  ? "Failed"
                  : "Queued"}
            </Badge>
            {r.error ? <div className="mt-1 max-w-72 text-[12px] text-danger">{r.error}</div> : null}
          </Td>
        </tr>
      ))}
    </DataTable>
  );
}
