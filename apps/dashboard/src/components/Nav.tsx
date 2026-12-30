"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  Inbox,
  KeyRound,
  LogOut,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { approvalStorageKey, endpoint, incomplete, message, readData, supabase, type Data } from "@/lib/supabase";

const empty: Data = { runtime: null, queue: [], audit: [], policies: [] };
const Context = createContext({ ...empty, refresh: () => {} });
export const useData = () => useContext(Context);
const pages = [
  { href: "/", label: "Approvazioni", Icon: Inbox },
  { href: "/audit", label: "Audit log", Icon: Activity },
  { href: "/policies", label: "Policy", Icon: SlidersHorizontal },
];

function Login({ denied }: { denied: boolean }) {
  const [error, setError] = useState("");
  return (
    <form
      className="panel stack login"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const { error } = await supabase!.auth.signInWithPassword({
          email: String(form.get("email")),
          password: String(form.get("password")),
        });
        setError(error ? "Accesso non riuscito. Verifica le credenziali e riprova." : "");
      }}
    >
      <h2>Accesso amministratore</h2>
      {denied ? (
        <>
          <p>Il tuo account non ha il ruolo firewall_admin.</p>
          <button type="button" onClick={() => supabase!.auth.signOut()}>
            Esci
          </button>
        </>
      ) : (
        <>
          <label>
            Email
            <input type="email" name="email" required />
          </label>
          <label>
            Password
            <input type="password" name="password" required />
          </label>
          {error && <p role="alert">{error}</p>}
          <button className="primary">Accedi</button>
        </>
      )}
    </form>
  );
}

export default function Nav({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const dialog = useRef<HTMLDialogElement>(null);
  const [role, setRole] = useState(supabase ? "loading" : "admin");
  const [data, setData] = useState<Data>(empty);
  const [status, setStatus] = useState("Connessione…");
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((i) => i + 1), []);
  const reload = useRef<() => void>(() => {});
  useEffect(() => {
    const listener = supabase?.auth.onAuthStateChange((_event, session) => {
      setRole(
        !session ? "login" : session.user.app_metadata.firewall_admin === true ? "admin" : "denied",
      );
      if (session?.user.app_metadata.firewall_admin !== true) {
        setData(empty);
        setLoaded(false);
        sessionStorage.removeItem(approvalStorageKey);
      }
    });
    return () => listener?.data.subscription.unsubscribe();
  }, []);
  useEffect(() => {
    if (role !== "admin" || incomplete) return;
    let active = true,
      busy = false,
      again = false;
    async function load() {
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      try {
        const next = await readData();
        if (active) {
          setData(next);
          setLoaded(true);
          setError("");
        }
      } catch (e) {
        if (active) {
          setData(previous => ({ ...previous, runtime: null }));
          setError(message(e));
        }
      } finally {
        busy = false;
        if (active && again) {
          again = false;
          void load();
        }
      }
    }
    reload.current = load;
    void load();
    const channel = supabase?.channel("firewall-" + crypto.randomUUID());
    if (channel) {
      // Listen to status changes too, so completed rows disappear on every device.
      for (const table of ["pending_approvals", "audit_logs", "policies"]) {
        channel.on("postgres_changes", { event: "*", schema: "public", table }, load);
      }
      channel.subscribe((state) => {
        if (!active) return;
        setStatus(state === "SUBSCRIBED" ? "Realtime" : "Sincronizzazione");
        void load();
      });
    } else setStatus("Locale");
    const interval = setInterval(load, supabase ? 10000 : 1500);
    return () => {
      active = false;
      clearInterval(interval);
      if (channel) void supabase!.removeChannel(channel);
    };
  }, [role]);
  useEffect(() => {
    if (revision) reload.current();
  }, [revision]);

  return (
    <Context.Provider value={{ ...data, refresh }}>
      <header>
        <div className="frame bar">
          <Link href="/" className="brand">
            <span>
              <ShieldCheck size={22} />
            </span>
            MCP Firewall
          </Link>
          <nav>
            {pages.map(({ href, label, Icon }) => (
              <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined}>
                <Icon size={17} />
                {label}
                {href === "/" && data.queue.length > 0 && <small>{data.queue.length}</small>}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-3 ml-auto">
            <span className="connection">
              <i className={error || !loaded ? "offline" : ""} />
              {error ? "Offline" : loaded ? status : "In attesa"}
            </span>
            <button
              className="icon"
              aria-label="Connessione"
              title="Connessione"
              onClick={() => dialog.current?.showModal()}
            >
              <KeyRound size={17} />
            </button>
            {supabase && role === "admin" && (
              <button className="icon" aria-label="Esci" onClick={() => supabase!.auth.signOut()}>
                <LogOut size={17} />
              </button>
            )}
          </div>
        </div>
      </header>
      <main className="frame">
        {error && (
          <div role="alert" className="notice">
            {error} <button onClick={refresh}>Riprova</button>
          </div>
        )}
        {incomplete ? (
          <p role="alert">Configurazione pubblica Supabase incompleta.</p>
        ) : role === "login" || role === "denied" ? (
          <Login denied={role === "denied"} />
        ) : loaded ? (
          <>
            {data.runtime?.publication ? (
              <section className="publication panel" aria-label="Raccolta attiva">
                <div>
                  <span className="publication-label">Filesystem · Sola lettura</span>
                  <h2>{data.runtime.publication.collection}</h2>
                  <p>{data.runtime.publication.count === 1 ? "1 documento" : data.runtime.publication.count + " documenti"}</p>
                </div>
                <div>
                  <p>Revisione attiva</p>
                  <code>{data.runtime.publication.revision}</code>
                  <p>{data.runtime.publication.collection === "demo-v1"
                    ? "Lettura con approvazione" : "Elenco e lettura con approvazione"}</p>
                </div>
              </section>
            ) : !data.runtime?.ready && (
              <p className="notice" role="status">Stato del proxy non disponibile. Controlla la connessione e la chiave amministrativa.</p>
            )}
            {children}
          </>
        ) : (
          !error && <p>Connessione in corso…</p>
        )}
      </main>
      <dialog ref={dialog} aria-label="Connessione">
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            sessionStorage.setItem(
              approvalStorageKey,
              String(new FormData(e.currentTarget).get("key")).trim(),
            );
            e.currentTarget.reset();
            dialog.current?.close();
            refresh();
          }}
        >
          <div className="row">
            <h2>Connessione</h2>
            <button
              className="icon"
              type="button"
              aria-label="Chiudi"
              onClick={() => dialog.current?.close()}
            >
              <X size={17} />
            </button>
          </div>
          <p className="flex gap-2 items-center">
            <Server size={16} />
            {endpoint}
          </p>
          <label>
            Chiave amministrativa
            <input name="key" type="password" placeholder="Bearer token" autoComplete="off" />
          </label>
          <p>
            Usa MCP_APPROVAL_KEY. La chiave resta in questa scheda. Lascia il campo vuoto
            per la demo locale o per rimuovere la chiave.
          </p>
          <button className="primary">Salva</button>
        </form>
      </dialog>
    </Context.Provider>
  );
}
