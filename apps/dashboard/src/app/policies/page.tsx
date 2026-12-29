"use client";

import { useRef, useState } from "react";
import { Pencil, Plus, Trash2, X } from "lucide-react";
import { requiresAsk } from "@/lib/publication";
import { useData } from "@/components/Nav";
import { Badge } from "@/components/Timeline";
import { message, writeRule, type Rule } from "@/lib/supabase";

const initial: Rule = { id: "", tool_pattern: "", action: "ask", max_calls_per_min: 30, enabled: true };
export default function Policies() {
  const { policies, refresh, runtime } = useData();
  const modal = useRef<HTMLDialogElement>(null);
  const [rule, setRule] = useState(initial);
  const restricted = requiresAsk(rule.tool_pattern.trim(), runtime);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  function open(row: Rule) {
    setRule(row);
    setError("");
    modal.current?.showModal();
  }
  async function save(id?: string, patch?: Partial<Rule>) {
    setSaving(true);
    setError("");
    try {
      await writeRule(id, patch);
      modal.current?.close();
      refresh();
    } catch (e) {
      setError(message(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <div className="heading">
        <div>
          <h1>Policy</h1>
          <p>Definisci le azioni consentite e i limiti per ciascun tool.</p>
        </div>
        <button className="primary" onClick={() => open(initial)}>
          <Plus size={18} />
          Nuova regola
        </button>
      </div>
      {error && !modal.current?.open && (
        <div role="alert" className="notice">
          {error}
        </div>
      )}
      <section className="panel">
        <div className="rule captions">
          <span>Pattern tool</span>
          <span>Azione</span>
          <span>Limite</span>
          <span>Attiva</span>
        </div>
        {policies.map((row) => (
          <div className="rule" key={row.id}>
            <code>{row.tool_pattern}</code>
            {requiresAsk(row.tool_pattern, runtime) && row.action === "allow" ?
              <span title="ALLOW salvato, ma questo tool richiede ASK"><Badge value="block" /></span> :
              <Badge value={row.action} />}
            <span>{row.max_calls_per_min} / min</span>
            <button
              className="switch"
              role="switch"
              aria-checked={row.enabled}
              disabled={saving}
              aria-label={"Attiva " + row.tool_pattern}
              onClick={() => save(row.id, { enabled: !row.enabled })}
            >
              <i />
            </button>
            <div className="flex gap-1">
              <button
                className="icon"
                aria-label={"Modifica " + row.tool_pattern}
                onClick={() => open(row)}
              >
                <Pencil size={16} />
              </button>
              <button
                className="icon delete"
                disabled={saving}
                aria-label={"Elimina " + row.tool_pattern}
                onClick={() => {
                  if (confirm("Eliminare la regola " + row.tool_pattern + "?")) void save(row.id);
                }}
              >
                <Trash2 size={16} />
              </button>
            </div>
          </div>
        ))}
        {!policies.length && <p className="blank">Nessuna regola configurata</p>}
      </section>
      <p className="hint">
        Il nome esatto ha precedenza sui pattern con *. A parità di specificità prevale la regola più
        recente. Senza regole attive applicabili, la chiamata viene bloccata. Limite predefinito di 30 chiamate al minuto.
        Time e Filesystem richiedono regole esatte. Per leggere un documento serve ASK.
        Una regola ALLOW sulla lettura viene trattata come BLOCK. Per le raccolte lab- anche l’elenco richiede ASK.
      </p>
      <dialog ref={modal} aria-label="Regola" onClose={() => setError("")}>
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            const { id, tool_pattern, action, enabled, max_calls_per_min } = rule;
            if (restricted && action === "allow") return;
            void save(id || undefined, {
              tool_pattern: tool_pattern.trim(),
              action,
              enabled,
              max_calls_per_min,
            });
          }}
        >
          <div className="row">
            <h2>{rule.id ? "Modifica regola" : "Nuova regola"}</h2>
            <button
              aria-label="Chiudi"
              type="button"
              className="icon"
              onClick={() => modal.current?.close()}
            >
              <X size={17} />
            </button>
          </div>
          <label>
            Pattern tool
            <input
              required
              maxLength={128}
              placeholder="es. verifica_*"
              value={rule.tool_pattern}
              onChange={(e) => setRule({ ...rule, tool_pattern: e.target.value })}
            />
          </label>
          <label>
            Azione
            <select
              value={rule.action}
              onChange={(e) => setRule({ ...rule, action: e.target.value as Rule["action"] })}
            >
              <option value="allow" disabled={restricted}>ALLOW · Consenti</option>
              <option value="ask">ASK · Chiedi conferma</option>
              <option value="block">BLOCK · Blocca</option>
            </select>
          </label>
          <label>
            Chiamate al minuto
            <input
              type="number"
              min={1}
              max={100000}
              required
              value={rule.max_calls_per_min || ""}
              onChange={(e) => setRule({ ...rule, max_calls_per_min: Number(e.target.value) })}
            />
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={rule.enabled}
              onChange={(e) => setRule({ ...rule, enabled: e.target.checked })}
            />
            Regola attiva
          </label>
          {restricted && <p className="hint">Per questa operazione scegli ASK o BLOCK. ALLOW blocca la chiamata.</p>}
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={saving || !rule.tool_pattern.trim() || (restricted && rule.action === "allow")}>
            Salva regola
          </button>
        </form>
      </dialog>
    </>
  );
}
