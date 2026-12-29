import { ChevronRight, Clock3 } from "lucide-react";
import type { Log } from "@/lib/supabase";

export function Badge({ value }: { value: string }) {
  return <span className={"badge " + value}>{value}</span>;
}
export default function Timeline({ logs }: { logs: Log[] }) {
  return (
    <section className="panel timeline">
      {logs.length === 0 && <p className="blank">Nessuna chiamata da mostrare</p>}
      {logs.map((log) => (
        <details key={log.id}>
          <summary>
            <span className="time" title={new Date(log.created_at).toLocaleString("it-IT")}>
              {new Date(log.created_at).toLocaleTimeString("it-IT")}
            </span>
            <code>{log.tool_name}</code>
            <Badge value={log.decision} />
            <span className={log.is_error ? "failure" : "success"}>
              {log.is_error ? "Errore" : "OK"}
            </span>
            <span className="duration">
              <Clock3 size={14} />
              {log.latency_ms} ms
            </span>
            <ChevronRight className="caret" size={16} />
          </summary>
          <div className="detail">
            <p>
              {new Date(log.created_at).toLocaleString("it-IT")} · {log.id}
            </p>
            {log.error_message && <p className="failure">{log.error_message}</p>}
            {log.tool_name.startsWith("filesystem__") ? (
              <p>Gli argomenti Filesystem sono esclusi dall’audit.</p>
            ) : <pre>{JSON.stringify(log.arguments_json, null, 2)}</pre>}
          </div>
        </details>
      ))}
    </section>
  );
}
