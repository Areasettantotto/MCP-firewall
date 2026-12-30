"use client";

import { useState } from "react";
import { Search } from "lucide-react";
import { outcomes } from "@/lib/audit";
import Timeline from "@/components/Timeline";
import { useData } from "@/components/Nav";

export default function Audit() {
  const { audit } = useData();
  const [term, setTerm] = useState("");
  const [filter, setFilter] = useState("");
  const [outcome, setOutcome] = useState("");
  const logs = audit.filter(
    (row) =>
      (!outcome || row.outcome === outcome) &&
      (!filter || row.decision === filter) &&
      row.tool_name.toLowerCase().includes(term.trim().toLowerCase()),
  );
  return (
    <>
      <div className="heading">
        <div>
          <h1>Audit log</h1>
          <p>Ultime 100 chiamate, dalla più recente. Apri una riga per leggere i dettagli dell’esito.</p>
        </div>
      </div>
      <div className="row filters mb-5">
        <label className="search">
          <Search size={16} />
          <input
            aria-label="Cerca tool"
            type="search"
            placeholder="Cerca tool…"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
          />
        </label>
        <select aria-label="Filtra per esito" value={outcome} onChange={(e) => setOutcome(e.target.value)}>
          <option value="">Tutti gli esiti</option>
          {Object.entries(outcomes).map(([key, [label]]) => (
            <option key={key} value={key}>{label}</option>
          ))}
        </select>
        <div className="flex gap-1 flex-wrap">
          {["", "allow", "ask", "block", "timeout"].map((action) => (
            <button key={action} aria-pressed={filter === action} onClick={() => setFilter(action)}>
              {action.toUpperCase() || "Tutte"}
            </button>
          ))}
        </div>
      </div>
      <Timeline logs={logs} />
    </>
  );
}
