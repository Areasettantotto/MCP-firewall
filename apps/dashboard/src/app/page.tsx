"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, Clock3, Copy, ShieldCheck, Terminal, X } from "lucide-react";
import { useData } from "@/components/Nav";
import Timeline, { Badge } from "@/components/Timeline";
import { api, message, type RequestRow } from "@/lib/supabase";

function Empty() {
  const [copied, setCopied] = useState(false);
  return (
    <div className="panel empty">
      <div className="radar" aria-hidden>
        <span>
          <ShieldCheck size={36} strokeWidth={1.7} />
        </span>
      </div>
      <h2>Coda libera</h2>
      <p>Le chiamate che richiedono il tuo consenso appariranno qui.</p>
      <button
        className="command"
        title="Copia il comando di prova"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText("npm run demo");
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          } catch {
            window.prompt("Copia il comando", "npm run demo");
          }
        }}
      >
        <Terminal size={16} />
        <code>npm run demo</code>
        {copied ? <Check className="success" size={15} /> : <Copy size={15} />}
      </button>
    </div>
  );
}

function filesystemReview(item: RequestRow) {
  const read = item.tool_name === "filesystem__read_text_file";
  const data = item.arguments_json;
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const { collection, revision, file_id, bytes } = data as Record<string, unknown>;
  if (collection !== "demo-v1" || typeof revision !== "string" ||
      !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(revision)) return null;
  if (read && (typeof file_id !== "string" || !/^[a-z0-9][a-z0-9_-]{0,47}[.](txt|md)$/.test(file_id)
      || typeof bytes !== "number" || !Number.isInteger(bytes) || bytes < 0 || bytes > 65536)) return null;
  if (!read && item.tool_name !== "filesystem__list_directory") return null;
  if (Object.keys(data).length !== (read ? 4 : 2)) return null;
  return (
    <div className="file-review">
      <strong>{read ? "Lettura di un documento" : "Elenco dei documenti"}</strong>
      {read && <p><code>{String(file_id)}</code> · {Number(bytes).toLocaleString("it-IT")} byte</p>}
      <p>Raccolta <code>{collection}</code> · Revisione <code>{revision}</code></p>
      <p>{read ? "Il client riceverà il testo completo una sola volta." :
        "Il client riceverà i nomi pubblici e le dimensioni dei documenti."}</p>
    </div>
  );
}

function Card({
  item,
  decide,
}: {
  item: RequestRow;
  decide: (decision: string, reason?: string) => void;
}) {
  const filesystem = item.tool_name.startsWith("filesystem__");
  const review = filesystem ? filesystemReview(item) : null;
  const [reason, setReason] = useState("");
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.min(
    90,
    Math.max(0, Math.ceil((Date.parse(item.created_at) + 90000 - now) / 1000)),
  );
  return (
    <article className="panel request stack">
      <div className="row">
        <div className="flex items-center gap-3 flex-wrap">
          <Badge value="ask" />
          <code>{item.tool_name}</code>
        </div>
        <span className={"duration " + (seconds < 16 ? "failure" : "")}>
          <Clock3 size={16} />
          {seconds} s
        </span>
      </div>
      <progress max={90} value={seconds} aria-label="Secondi residui" />
      {filesystem ? review ?? <p role="alert">Dati non validi. Puoi solo rifiutare la richiesta.</p> :
        <pre>{JSON.stringify(item.arguments_json, null, 2)}</pre>}
      <div className="flex flex-wrap gap-3">
        {!filesystem && <input
          className="flex-1 min-w-48"
          maxLength={500}
          placeholder="Motivo del rifiuto (facoltativo)"
          aria-label="Motivo del rifiuto"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />}
        <button
          className="reject"
          disabled={!seconds}
          onClick={() => decide("rejected", reason.trim() || undefined)}
        >
          <X size={17} />
          Rifiuta
        </button>
        <button className="approve" disabled={!seconds || (filesystem && !review)} onClick={() => decide("approved")}>
          <Check size={17} />
          Approva
        </button>
      </div>
    </article>
  );
}

export default function Home() {
  const { queue, audit, refresh } = useData();
  const [error, setError] = useState("");
  const [hidden, setHidden] = useState<string[]>([]);
  useEffect(() => setHidden((ids) => ids.filter((id) => queue.some((q) => q.id === id))), [queue]);
  const visible = queue.filter((q) => !hidden.includes(q.id));
  async function decide(id: string, decision: string, reason?: string) {
    setError("");
    setHidden((ids) => [...ids, id]);
    try {
      await api("approvals/" + id + "/decide", "POST", { decision, reason });
    } catch (e) {
      setHidden((ids) => ids.filter((x) => x !== id));
      setError(message(e));
    } finally {
      refresh();
    }
  }
  return (
    <>
      <div className="heading">
        <div>
          <h1>
            Approvazioni <small>{visible.length}</small>
          </h1>
          <p>Controlla le richieste dei tool prima dell’esecuzione.</p>
        </div>
        <span className="duration">
          <Clock3 size={16} /> Timeout 90 s
        </span>
      </div>
      {error && (
        <div role="alert" className="notice">
          {error}
          <button onClick={() => setError("")}>Chiudi</button>
        </div>
      )}
      <div className="stack">
        {visible.length ? (
          visible.map((item) => (
            <Card item={item} key={item.id} decide={(d, r) => decide(item.id, d, r)} />
          ))
        ) : (
          <Empty />
        )}
      </div>
      <div className="row mt-10 mb-4">
        <h2>Attività recente</h2>
        <Link className="more" href="/audit">
          Vai all’audit <ArrowRight size={15} />
        </Link>
      </div>
      <Timeline logs={audit.slice(0, 5)} />
    </>
  );
}
