import { setTimeout as sleep } from "node:timers/promises";
import { readPins } from "../rc45/pins.mjs";
import { buildId } from "../rc45/history.mjs";
import { historyRows, isProjectRecord, matchesBuildView, removeVerified } from "../rc54/history.mjs";

function check(ok, reason) {
  if (!ok) throw Error(reason);
}

const engine = ["info","--format","{{.ID}}"];
const names = ["desktop-linux","default"];
const lines = text => new Set(text.split(/\r?\n/).filter(Boolean));
const same = (left,right) => left.size === right.size && [...left].every(id => right.has(id));

export function identity(cli) {
  const current = cli(["context","show"]);
  check(names.includes(current), "Selezionare Docker Desktop locale");
  for (const context of names) {
    const host = cli(["context","inspect",context,"--format","{{.Endpoints.docker.Host}}"]);
    check(host.startsWith("unix://"), "Contesto Docker non locale");
  }
  const id = cli(engine);
  check(id && cli(["info","--format","{{.OperatingSystem}}"]) === "Docker Desktop" &&
    names.every(context => cli(["--context",context,...engine]) === id),
    "I contesti non corrispondono allo stesso Docker Desktop");
  return { current, id };
}

function idle(cli) {
  check(!cli(["container","ls","--quiet"]), "Container attivi. Scegliere una finestra di manutenzione");
}

// Six fresh host refs, in filesystem/proxy order for A, B and demo.
// Neither the table nor a previous run can supply deletion authority.
function sessionBuilds(report, initial) {
  check(report?.daemon === initial.id && Array.isArray(report.refs) && report.refs.length === 6,
    "Sessione BuildKit non confermata");
  const builds = new Map();
  for (const [index,pair] of report.refs.entries()) {
    check(Array.isArray(pair) && pair.length === 2, "Formato BuildKit inatteso");
    const [ref,name] = pair;
    const id = buildId({"buildx.build.ref":ref});
    check(ref.split("/")[0] === initial.current && !builds.has(id) &&
      initial.history.every(rows => !rows.has(id)) && typeof name === "string" &&
      (index % 2 ? name === "MCP-firewall" : /^rc41-[a-zA-Z0-9]{6}$/.test(name)),
      "Identità o origine build non confermata " + id);
    builds.set(id,name);
  }
  return builds;
}

function snapshot(cli, only, authorized) {
  const { current, id } = identity(cli);
  idle(cli);
  const views = [cli, ...names.map(context => args =>
    cli(["--context",context,...args,"--builder",context]))];
  let table;
  const history = views.map((view,i) => historyRows(args => {
    const text = view(args);
    if (i === 0) table = text;
    return text;
  }));
  const residual = new Set();
  const returned = new Map();
  for (const rows of history) for (const [ref,row] of rows) {
    check(row.status === "Completed", "Build attiva o stato non confermato " + ref);
    if (authorized?.has(ref)) {
      const expected = authorized.get(ref);
      check(matchesBuildView(expected,row.name), "Nome build cambiato " + ref);
      returned.set(ref,expected);
    } else if (isProjectRecord(row.name)) residual.add(ref);
  }
  check(!residual.size, "Build del progetto presenti " + [...residual].join(" "));
  const owner = history[1 + names.indexOf(current)];
  for (const [ref,name] of returned) {
    check(owner.get(ref)?.name === name, "Build non confermata sul builder di origine " + ref);
    // Compare every other record, including the protected build, against the baseline.
    for (const rows of history) rows.delete(ref);
  }
  const containers = lines(cli(["container","ls","--all","--quiet","--no-trunc"]));
  if (containers.size) {
    check([...containers].every(value => /^[a-f0-9]{64}$/.test(value)), "ID container non valido");
    const policies = cli(["container","inspect","--format","{{.HostConfig.RestartPolicy.Name}}",...containers]);
    const values = policies.split("\n");
    check(values.length === containers.size && values.every(value => ["no","unless-stopped","on-failure"].includes(value)),
      "Politica di riavvio automatica o sconosciuta");
  }
  const volumes = lines(cli(["volume","ls","--quiet"]));
  const images = lines(cli(["image","ls","--all","--quiet","--no-trunc"]));
  if (only) {
    const ref = history[0].keys().next().value;
    check(history.every(rows => rows.size === 1 && rows.get(ref)?.name === only),
      "Controllare la build da preservare");
  }
  return { current, id, history, containers, volumes, images, returned, table };
}

function compare(before, after, baseId) {
  check(before.current === after.current && before.id === after.id, "Motore o contesto Docker cambiato");
  before.history.forEach((rows,index) => {
    const current = after.history[index];
    check(current.size === rows.size && [...rows].every(([id,row]) =>
      current.get(id)?.name === row.name), "Cronologia Buildx modificata");
  });
  check(same(before.containers,after.containers), "Inventario container modificato");
  check(same(before.volumes,after.volumes), "Inventario volumi modificato");
  check([...before.images].every(id => after.images.has(id)) &&
    [...after.images].every(id => before.images.has(id) || id === baseId), "Inventario immagini modificato");
}

async function restart(cli, baseline, wait) {
  check(identity(cli).id === baseline.id && cli(["context","show"]) === baseline.current, "Motore modificato");
  idle(cli);
  console.log("RC5.5 | Riavvio di Docker Desktop");
  cli(["desktop","restart","--timeout","180"],195000);

  let ready = false;
  for (let attempt=0; attempt<30; attempt++) {
    let id;
    try { id = cli(engine,5000); } catch { /* The socket can be temporarily unavailable. */ }
    if (id) {
      check(id === baseline.id, "Motore diverso dopo il riavvio");
      ready = true;
      break;
    }
    await wait(2000);
  }
  check(ready,"Docker Desktop non pronto dopo il riavvio");
}

// One batch on the issuing builder. Verify the complete inventory again at
// the point of mutation, including mirrors, protected IDs and container state.
function recoverOnce(cli, baseline, targets, inspect) {
  const context = baseline.current;
  const removed = removeVerified(args => {
    if (args[2] === "rm") {
      const fresh = inspect().returned;
      check(fresh.size === targets.size && args.length === targets.size + 3 &&
        args.slice(3).every(id => targets.has(id) && fresh.get(id) === targets.get(id)),
        "Build cambiate prima del recupero");
      check(cli(["--context",context,...engine]) === baseline.id, "Motore cambiato");
      idle(cli);
    }
    return cli(["--context",context,...args,"--builder",context]);
  },targets);
  check(removed === targets.size,"Recupero BuildKit incompleto");
  console.log("BuildKit | Record verificati rimossi",removed);
}

export async function desktopCheck({ cli, validate, only, recover = false, wait = sleep }) {
  const initial = snapshot(cli,only);
  console.log("RC5.5 | Docker Desktop locale verificato. Avvio della suite");
  const report = await validate(recover);
  const builds = recover ? sessionBuilds(report,initial) : undefined;
  const baseline = snapshot(cli,only);
  // A fresh installation can legitimately gain the pinned Node base.
  const baseId = baseline.images.size > initial.images.size
    ? cli(["image","inspect","--format","{{.Id}}",readPins("scripts/rc41")]) : undefined;
  compare(initial,baseline,baseId);

  function inspect(authorized) {
    const state = snapshot(cli,only,authorized);
    compare(baseline,state);
    return state;
  }
  return verifyRestarts(cli,baseline,inspect,builds,wait);
}

async function verifyRestarts(cli,baseline,inspect,builds,wait,version = "RC5.5.1") {
  const recover = !!builds;
  const delays = recover ? [2000,5000,10000,30000,30000,30000,13000] : [2000,5000,10000];
  for (let pass=1; pass <= (recover ? 2 : 1); pass++) {
    await restart(cli,baseline,wait);
    console.log("RC5.5 | Motore disponibile. Controllo",pass,"| finestra di verifica",delays.reduce((a,b)=>a+b)/1000,"s");
    // A second restart is always read-only. Never start the suite again.
    const authorized = pass === 1 ? builds : undefined;
    let state;
    for (const delay of delays) {
      await wait(delay);
      state = inspect(authorized);
      if (state.returned.size) break;
    }
    if (!state.returned.size) {
      console.log(state.table);
      console.log(recover ? version + " | 120 s OK" : "RC5.5 OK", "| verifiche nelle tre viste", delays.length, "| riavvii",pass,
        "| build",state.history[0].size,"| immagini",state.images.size,
        "| container",state.containers.size,"| volumi",state.volumes.size);
      return;
    }
    // Allow delayed records to appear before selecting the single batch.
    await wait(5000);
    const targets = inspect(authorized).returned;
    check(targets.size > 0,"Cronologia BuildKit instabile");
    recoverOnce(cli,baseline,targets,() => inspect(authorized));
    await wait(2000);
    inspect();
  }
  throw Error("Pulizia Docker non confermata");
}

// The interactive launcher keeps private host receipts across processes.
// Restart checks reuse the stricter maintenance gates of the release suite.
export function interactiveRecovery(cli, {daemon, builder, builds}, {
  restartDesktop = false, only, protectedId, wait = sleep,
} = {}) {
  const baseline = snapshot(cli,only,builds);
  check(baseline.id === daemon && baseline.current === builder, "Origine Docker diversa");
  if (protectedId) check(baseline.history.every(rows => rows.get(protectedId)?.name === only),
    "Build protetta diversa");
  function inspect(authorized) {
    const state = snapshot(cli,only,authorized);
    compare(baseline,state);
    return state;
  }
  if (baseline.returned.size)
    recoverOnce(cli,baseline,baseline.returned,() => inspect(builds));
  const clean = inspect();
  console.log("RC5.5.3 | cronologia verificata | rimosse",baseline.returned.size,
    "| volumi invariati",clean.volumes.size);
  if (restartDesktop) return verifyRestarts(cli,baseline,inspect,builds,wait,"RC5.5.3");
}
