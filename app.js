/* SPITZ Debate - app page, phase 1. No key and no document is stored in this page or in GitHub. */
const LOCAL = ["127.0.0.1", "localhost"].includes(location.hostname);
const WORKER = LOCAL ? "http://127.0.0.1:8799" : "https://spitz-debate.urs-409.workers.dev";
const $ = s => document.querySelector(s);
const store = { get(k, d) { try { const v = localStorage.getItem("spitz.debate." + k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } }, set(k, v) { try { v == null ? localStorage.removeItem("spitz.debate." + k) : localStorage.setItem("spitz.debate." + k, JSON.stringify(v)); } catch (_) { /* private mode */ } } };
function h(tag, a, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(a || {})) { if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (k === "value" || k === "checked" || k === "disabled") e[k] = v; else if (v != null && v !== false) e.setAttribute(k, v === true ? "" : v); }
  for (const c of kids.flat(3)) if (c != null && c !== false) e.append(c.nodeType ? c : String(c));
  return e;
}
const toast = t => { const e = $("#toast"); e.textContent = t; e.style.display = "block"; clearTimeout(toast.t); toast.t = setTimeout(() => e.style.display = "none", 4500); };
const mmss = s => { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
const guard = f => async e => { const b = e && e.currentTarget; if (b) b.disabled = true; try { await f(e); } catch (x) { toast(x.message); } finally { if (b) b.disabled = false; } };
const btn = (t, f, c = "") => h("button", { class: "b " + c, type: "button", onclick: guard(f) }, t);

async function api(method, path, body, raw) {
  let r;
  try { r = await fetch(WORKER + path, { method, headers: { Authorization: "Bearer " + (store.get("token", "") || ""), ...(raw ? raw.headers : body ? { "Content-Type": "application/json" } : {}) }, body: raw ? raw.body : body ? JSON.stringify(body) : undefined }); }
  catch (_) { throw new Error("No connection to the server."); }
  if (r.status === 401) { store.set("token", null); S.status = null; show(); throw new Error("This device is not paired."); }
  if (raw && raw.blob && r.ok) return r.blob();
  const d = (r.headers.get("content-type") || "").includes("json") ? await r.json() : await r.text();
  if (!r.ok) throw new Error((d && d.error) || "Error " + r.status);
  return d;
}

const S = { tab: "new", status: null, docs: [], live: null, setup: null, issues: null };
const TABS = [["new", "New"], ["live", "Live"], ["archive", "Archive"], ["settings", "Settings"]];

/* ---------- pairing ---------- */
const pairCode = () => (location.hash.match(/pair=([\w-]+)/) || [])[1];
async function pair(code) {
  const r = await fetch(WORKER + "/pair", { method: "POST", body: JSON.stringify({ code: code.trim().replace(/^.*pair=/, ""), name: /iPhone/.test(navigator.userAgent) ? "iPhone" : /iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) ? "iPad" : /Android/.test(navigator.userAgent) ? "Android" : "PC" }) }).catch(() => { throw new Error("No connection to the server."); });
  const d = await r.json(); if (!r.ok) throw new Error(d.error);
  store.set("token", d.token); history.replaceState(null, "", location.pathname); await start();
}
function pairView() {
  const standalone = navigator.standalone || matchMedia("(display-mode: standalone)").matches, ios = /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const inp = h("input", { autocapitalize: "off", autocomplete: "off", spellcheck: "false", value: pairCode() || "", "aria-label": "Pairing code" });
  return h("div", { class: "card" }, h("h2", {}, "Pair this device"),
    ios && !standalone ? h("div", { class: "note" }, "On the iPhone, add the page to the Home Screen first: tap Share, then Add to Home Screen. Open the new icon and pair there. The code is valid once.") : null,
    h("p", {}, "The pairing code comes from a device that is already paired: Settings, Add a device."), h("label", {}, "Pairing code"), inp, h("div", { class: "bar" }, btn("Pair this device", () => pair(inp.value), "main")));
}

/* ---------- documents ---------- */
async function readDoc(file) {
  const ext = (file.name.split(".").pop() || "").toLowerCase(), buf = await file.arrayBuffer(), out = { name: file.name, pages: [], unread: [], file };
  if (ext === "pdf") {
    const pdf = await import("./lib/pdf.min.mjs"); pdf.GlobalWorkerOptions.workerSrc = new URL("lib/pdf.worker.min.mjs", location.href).href;
    const doc = await pdf.getDocument({ data: buf }).promise;
    for (let n = 1; n <= doc.numPages; n++) {
      const items = (await (await doc.getPage(n)).getTextContent()).items; let t = "", y = null, hgt = 0;
      for (const i of items) { if (i.str === undefined) continue; const ny = i.transform[5]; if (y !== null && Math.abs(ny - y) > 1) t += Math.abs(ny - y) > 1.7 * (hgt || 10) ? "\n\n" : "\n"; t += i.str; if (i.str.trim()) { y = ny; hgt = i.height || hgt; } }
      if (t.trim().length < 20) out.unread.push(n); if (t.trim()) out.pages.push({ n, text: t });
    }
  } else if (ext === "docx" || ext === "pptx") {
    const zip = await JSZip.loadAsync(buf), xml = async p => new DOMParser().parseFromString(await zip.file(p).async("string"), "application/xml");
    const paras = (x, ns) => [...x.getElementsByTagName(ns + ":p")].map(p => [...p.getElementsByTagName(ns + ":t")].map(t => t.textContent).join("")).filter(t => t.trim()).join("\n\n");
    if (ext === "docx") out.pages.push({ n: 1, text: paras(await xml("word/document.xml"), "w") });
    else { const sl = Object.keys(zip.files).map(f => f.match(/^ppt\/slides\/slide(\d+)\.xml$/)).filter(Boolean).sort((a, b) => a[1] - b[1]); for (const m of sl) { const n = Number(m[1]), t = paras(await xml(m[0]), "a"); if (t.trim()) out.pages.push({ n, text: t }); else out.unread.push(n); } }
  } else if (["txt", "md", "csv"].includes(ext)) out.pages.push({ n: 1, text: new TextDecoder().decode(buf) });
  else throw new Error(`${file.name}: this format cannot be read yet. PDF, Word, PowerPoint and text are possible.`);
  out.chars = out.pages.reduce((a, p) => a + p.text.length, 0);
  if (!out.chars) throw new Error(`${file.name}: no readable text. Scanned documents cannot be read yet.`);
  return out;
}
async function addFiles(files) { for (const f of files) { toast("Reading " + f.name); try { S.docs.push(await readDoc(f)); } catch (e) { toast(e.message); await new Promise(r => setTimeout(r, 3000)); } } $("#toast").style.display = "none"; show(); }

/* ---------- new debate ---------- */
function defaults() {
  const P = Object.entries(S.status.providers), pick = k => { const [p, v] = P[k % P.length]; return { provider: p, model: v.models[0] }; };
  return { topic: "", language: "en", minutes: 15, material: "internal", budget: 10, nda: false, mediator: 0, agents: [
    { name: "Mara", expertise: "", stance: "free", ...pick(0) }, { name: "Anna", expertise: "", stance: "for", ...pick(1) }, { name: "Bruno", expertise: "", stance: "against", ...pick(2) }, { name: "Clara", expertise: "", stance: "free", ...pick(3) }] };
}
function estimate(u) {
  const n = u.agents.length - 1, docs = Math.min(300000, S.docs.reduce((a, d) => a + d.chars, 0)) / 4, talk = u.minutes * 150 * 1.4 / 2, price = a => (S.status.providers[a.provider] || {}).prices?.[a.model] || [5, 25];
  const rounds = u.minutes * 60 * 0.85 / n / 41, one = (a, calls, tin) => { const [i, o] = price(a); return calls * (tin * i + 1500 * o) / 1e6; };
  let usd = 0; u.agents.forEach((a, i) => { usd += i === u.mediator ? one(a, 8, docs + talk + 1500) + one(a, n * (rounds + 1), 2500) : one(a, rounds + 3, docs + talk + 1500); });
  return usd;
}
function newView() {
  if (!Object.keys(S.status.providers).length) return h("div", { class: "card" }, h("h2", {}, "No AI provider yet"), h("p", {}, "No provider key is stored in the Worker."));
  const u = S.setup ||= store.get("setup", null) || defaults(), keep = () => store.set("setup", { ...u, topic: "", nda: false }), root = h("div", {});
  u.agents.forEach(a => { const p = S.status.providers[a.provider] ? a.provider : Object.keys(S.status.providers)[0]; if (p !== a.provider || !S.status.providers[p].models.includes(a.model)) { a.provider = p; a.model = S.status.providers[p].models[0]; } });
  const cost = h("p", { class: "small" }), upd = () => { const e = estimate(u); cost.textContent = `Estimated cost: approximately USD ${(e * 0.6).toFixed(2)} to ${(e * 1.6).toFixed(2)}. The debate moves to its close before the limit of USD ${u.budget} is reached.`; };
  const bind = (o, k, num) => ({ value: o[k], oninput: e => { o[k] = num ? Number(e.target.value) : e.target.value; keep(); upd(); } });
  const sel = (o, k, opts, f) => h("select", { onchange: e => { o[k] = e.target.value; keep(); upd(); if (f) f(); } }, opts.map(([v, t]) => h("option", { value: v, selected: String(o[k]) === String(v) }, t)));
  const id = (l, e) => { const n = "f" + (id.n = (id.n || 0) + 1); e.id = n; return [h("label", { for: n }, l), e]; };
  root.append(h("div", { class: "card" }, h("h2", {}, "Topic"), id("Question or proposition", h("textarea", { ...bind(u, "topic"), placeholder: "For example: SPITZ should invest in continuous glucose monitoring without a needle." })),
    h("div", { class: "row" }, h("div", {}, id("Duration in minutes", h("input", { type: "number", inputmode: "numeric", min: 4, max: 60, ...bind(u, "minutes", true) }))), h("div", {}, id("Language", sel(u, "language", [["en", "English"], ["de", "German"]]))), h("div", {}, id("Cost limit in USD", h("input", { type: "number", inputmode: "numeric", min: 1, max: 50, ...bind(u, "budget", true) }))))));
  const pickFile = h("input", { type: "file", multiple: true, accept: ".pdf,.docx,.pptx,.txt,.md,.csv", style: "display:none", onchange: e => addFiles([...e.target.files]) });
  root.append(h("div", { class: "card" }, h("h2", {}, "Documents"), S.docs.map((d, k) => h("div", { class: "file" }, h("div", {}, d.name, h("div", { class: "small" }, `${d.pages.length} ${d.pages.length === 1 ? "page" : "pages"} read, ${d.chars.toLocaleString("en-GB")} characters`), d.unread.length ? h("div", { class: "small err" }, `Not readable: page ${d.unread.join(", ")}`) : null), h("button", { type: "button", onclick: () => { S.docs.splice(k, 1); show(); } }, "Remove"))),
    S.docs.reduce((a, d) => a + d.chars, 0) > 300000 ? h("p", { class: "small err" }, "The documents exceed 300,000 characters. The text beyond this limit is left out.") : null, pickFile,
    h("div", { class: "bar" }, btn("Add files", () => pickFile.click()), S.status.dropbox ? btn("From Dropbox inbox", async () => { const r = await api("GET", "/inbox"); if (!r.files.length) return toast("The folder inbox is empty."); inbox.replaceChildren(...r.files.map(f => h("div", { class: "file" }, h("div", {}, f.name), h("button", { type: "button", style: "color:var(--ocean)", onclick: guard(async () => addFiles([new File([await api("GET", "/inbox/file?name=" + encodeURIComponent(f.name), null, { blob: true, headers: {} })], f.name)])) }, "Add")))); }) : null),
    ...[]));
  const inbox = h("div", {}); root.lastChild.append(h("div", {}, inbox, h("div", {}, id("Class of material", sel(u, "material", [["public", "Public"], ["internal", "Internal"], ["confidential", "Confidential"]], show))),
    u.material === "confidential" ? h("label", { class: "tick" }, h("input", { type: "checkbox", checked: u.nda, onchange: e => { u.nda = e.target.checked; } }), "No NDA forbids the processing of this material by AI.") : null, h("p", { class: "small", style: "margin-top:8px" }, "The text of the documents is sent to the AI providers of the agents below.")));
  const ag = h("div", { class: "card" }, h("h2", {}, "Agents")); root.append(ag);
  u.agents.forEach((a, i) => { const m = i === u.mediator; ag.append(h("div", { class: "agent" + (m ? " med" : "") }, h("label", { class: "tick", style: "margin-top:0" }, h("input", { type: "radio", name: "med", checked: m, onchange: () => { u.mediator = i; keep(); show(); } }), m ? "Mediator" : "Debater (select to make this agent the mediator)"),
    h("div", { class: "row" }, h("div", {}, id("Name", h("input", { maxlength: 40, ...bind(a, "name") }))), m ? null : h("div", {}, id("Side", sel(a, "stance", [["free", "Own view"], ["for", "For"], ["against", "Against"]])))),
    m ? null : id("Expertise (optional)", h("input", { maxlength: 300, placeholder: "clinician, investor, regulator", ...bind(a, "expertise") })),
    id("Model", h("select", { onchange: e => { [a.provider, a.model] = e.target.value.split("|"); keep(); upd(); } }, Object.entries(S.status.providers).flatMap(([p, v]) => v.models.map(x => h("option", { value: p + "|" + x, selected: a.provider === p && a.model === x }, `${v.label} · ${x}`))))),
    u.agents.length > 3 && !m ? h("div", { class: "bar" }, btn("Remove agent", () => { u.agents.splice(i, 1); if (u.mediator > i) u.mediator--; keep(); show(); }, "warn")) : null)); });
  if (u.agents.length < 5) ag.append(h("div", { class: "bar" }, btn("Add debater", () => { const names = ["Dario", "Elena", "Felix", "Greta"].filter(n => !u.agents.some(a => a.name === n)), P = Object.entries(S.status.providers), [p, v] = P[u.agents.length % P.length]; u.agents.push({ name: names[0], expertise: "", stance: "free", provider: p, model: v.models[0] }); keep(); show(); })));
  upd(); root.append(h("div", { class: "card" }, cost, h("div", { class: "bar" }, btn("Prepare the debate", async () => {
    if (u.material === "confidential" && !u.nda) throw new Error("Confirm first that no NDA forbids AI processing.");
    const r = await api("POST", "/debates", { ...u, docs: S.docs.map(({ name, pages, unread }) => ({ name, pages, unread })) });
    if (S.status.dropbox) for (const d of S.docs) { try { await api("PUT", `/debates/${r.id}/file`, null, { headers: { "X-File-Name": encodeURIComponent(d.name) }, body: d.file }); } catch (e) { toast(d.name + ": " + e.message); } }
    S.docs = []; u.topic = ""; u.nda = false; open(r.id);
  }, "main"))));
  return root;
}

/* ---------- live ---------- */
const PHASE = { preparing: "The mediator reads the documents and prepares the issues.", review: "Check the issues, then start.", private: "The debaters record their positions before the debate.", opening: "Opening statements", rounds: "Debate", closing: "Final statements", conclusion: "The mediator draws the conclusions.", saving: "The result is stored.", done: "Ended", failed: "Interrupted", cancelled: "Cancelled" };
const ACTIVE = ["preparing", "private", "opening", "rounds", "closing", "conclusion", "saving"];
function open(id) { S.live = { id, turns: [], d: null }; S.issues = null; store.set("last", id); S.tab = "live"; show(); poll(); }
async function poll() {
  clearTimeout(poll.t); const L = S.live; if (!L || S.tab !== "live") return;
  try {
    const d = await api("GET", `/debates/${L.id}?after=${L.turns.length}`); if (S.live !== L) return;
    const change = !L.d || d.turns.length || ["phase", "paused", "speaking", "stored", "error"].some(k => d[k] !== L.d[k]) || d.events.length !== L.d.events.length; L.turns.push(...d.turns); L.d = d; L.off = false;
    if (change) show();
  } catch (e) { if (S.live !== L) return; if (/does not exist/.test(e.message)) { S.live = null; store.set("last", null); show(); return; } if (!L.off) { L.off = true; toast(e.message + " The debate continues on the server."); } }
  if (S.live === L && (!L.d || ACTIVE.includes(L.d.phase))) poll.t = setTimeout(poll, L.d && L.d.paused ? 4000 : 1500);
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(); });
const act = (a, b) => async () => { await api("POST", `/debates/${S.live.id}/${a}`, b || {}); await poll(); };
const VIEW = { agree: "agrees", disagree: "disagrees", conditional: "agrees under a condition", insufficient: "finds the evidence insufficient" };
function liveView() {
  const L = S.live; if (!L) return h("div", { class: "card" }, h("h2", {}, "No debate is open"), h("p", {}, "Prepare a new debate or open one from the archive."));
  const d = L.d; if (!d) return h("div", { class: "card" }, h("p", {}, "Loading."));
  const A = i => d.agents[i].name, root = h("div", {});
  const used = Object.values(d.airtime).reduce((a, b) => a + b, 0), on = ACTIVE.includes(d.phase);
  root.append(h("div", { class: "card" }, h("h2", {}, d.topic), h("p", {}, d.paused ? "Paused" : d.phase === "rounds" ? `Issue ${d.issue + 1} of ${d.issues.length}: ${(d.issues[d.issue] || {}).title || ""}` : PHASE[d.phase]),
    d.error ? h("p", { class: "err" }, d.error) : null,
    d.count ? [h("div", { class: "clock" }, mmss(d.phase === "done" ? used : d.plan.total - used)), h("div", { class: "small" }, d.phase === "done" ? `speaking time used, ${d.minutes}:00 planned` : `speaking time left of ${d.minutes}:00`),
      h("div", { class: "air" }, d.agents.map((a, i) => { const max = i === d.mediator ? d.plan.medTotal : d.plan.each, x = d.airtime[i] || 0; return [h("span", {}, a.name), h("div", { class: "track" + (i === d.mediator ? " med" : "") }, h("i", { style: `width:${Math.min(100, 100 * x / max)}%` })), h("span", {}, mmss(x))]; }))] : null,
    h("p", { class: "small", style: "margin-top:10px" }, `Cost so far: approximately USD ${d.usd.toFixed(2)}`, d.stored ? ` · Stored in ${d.stored}` : ""),
    h("div", { class: "bar" }, d.phase === "failed" || d.paused ? btn("Resume", act("resume"), "main") : on ? btn("Pause", act("pause")) : null, ["opening", "rounds"].includes(d.phase) ? btn("Close early", async () => { if (confirm("Move to the final statements now?")) await act("stop")(); }) : null, on || ["review", "failed"].includes(d.phase) ? btn("Cancel", async () => { if (confirm("Cancel this debate? There will be no conclusions.")) await act("cancel")(); }, "warn") : null)));
  if (d.phase === "review") root.append(reviewCard(d));
  if (d.phase === "done") root.append(...conclusions(d));
  if (["private", "opening", "rounds"].includes(d.phase)) { const q = h("textarea", { value: L.q || "", "aria-label": "Question to the mediator", style: "min-height:60px", oninput: e => { L.q = e.target.value; } }); root.append(h("div", { class: "card" }, h("h2", {}, "Question to the mediator"), q, h("div", { class: "bar" }, btn("Send", async () => { await api("POST", `/debates/${L.id}/question`, { text: q.value }); L.q = q.value = ""; toast("The mediator will put the question to the debaters."); })))); }
  if (d.speaking != null && on) root.append(h("p", { class: "small", role: "status" }, `${A(d.speaking)} is preparing the next turn.`));
  let last = null; const list = [];
  for (const t of L.turns) {
    const part = []; if (t.issue && t.issue !== last) { last = t.issue; const q = d.issues.find(i => i.id === t.issue); part.push(h("div", { class: "issue" }, `${q.title}: ${q.statement}`)); }
    part.push(h("div", { class: "turn" + (t.agent === d.mediator ? " med" : "") }, h("div", { class: "who" }, h("b", {}, A(t.agent)), t.agent === d.mediator ? " · mediator" : d.agents[t.agent].stance !== "free" ? " · assigned side: " + d.agents[t.agent].stance : "", ` · ${t.id} · ${Math.round(t.seconds)} s`, t.answers ? ` · answers ${t.answers}` : ""), t.speech || "(turn forfeited)",
      t.cites.map(c => h("span", { class: "cite" }, `${d.docs[Number(c.id.slice(1).split(".")[0]) - 1]?.name || ""}, page ${c.page} [${c.id}]${c.quote ? ": “" + c.quote + "”" : ""}`)), t.agent !== d.mediator && !t.cites.length && t.kind === "round" ? h("span", { class: "cite", style: "color:var(--muted)" }, "No passage cited: opinion of the agent") : null, t.concession ? h("span", { class: "cite" }, "Concedes: " + t.concession) : null)); list.push(part);
  }
  if (on) list.reverse(); root.append(h("div", {}, list.length ? h("h2", {}, on ? "Transcript, latest turn first" : "Transcript") : null, list));
  if (d.events.length) root.append(h("div", { class: "card" }, h("h2", {}, "Remarks"), d.events.map(e => h("p", { class: "small" }, e.text))));
  return root;
}
function reviewCard(d) {
  const list = S.issues ||= d.issues.map(i => ({ title: i.title, statement: i.statement }));
  return h("div", { class: "card" }, h("h2", {}, "Issues"), h("p", {}, d.summary), d.missing && d.missing.length ? h("p", { class: "small" }, "Missing from the documents: " + d.missing.join("; ")) : null, d.cut ? h("p", { class: "small err" }, "Part of the documents exceeded the limit and was left out.") : null,
    list.map((q, k) => h("div", { class: "agent" }, h("label", { for: "it" + k, style: "margin-top:0" }, `Issue ${k + 1}`), h("input", { id: "it" + k, value: q.title, oninput: e => { q.title = e.target.value; } }), h("label", { for: "is" + k }, "Statement to accept or reject"), h("textarea", { id: "is" + k, value: q.statement, oninput: e => { q.statement = e.target.value; } }), list.length > 1 ? h("div", { class: "bar" }, btn("Remove issue", () => { list.splice(k, 1); show(); }, "warn")) : null)),
    h("div", { class: "bar" }, list.length < d.plan.maxIssues ? btn("Add issue", () => { list.push({ title: "", statement: "" }); show(); }) : null, btn("Start the debate", async () => { await api("POST", `/debates/${d.id}/start`, { issues: list }); S.issues = null; await poll(); }, "main")));
}
function conclusions(d) {
  const A = i => d.agents[i].name, tag = r => h("span", { class: "tag " + (r.startsWith("agreed") ? "agreed" : r === "disputed" ? "disputed" : "open") }, r[0].toUpperCase() + r.slice(1));
  return [h("div", { class: "card" }, h("h2", {}, "Overall conclusion"), h("p", {}, d.conclusion.overall), d.conclusion.next.length ? [h("h3", {}, "Next steps"), d.conclusion.next.map((n, k) => h("p", {}, `${k + 1}. ${n}`))] : null, h("p", { class: "small" }, "Agreement between AI agents is agreement, not proof."),
    h("div", { class: "bar" }, btn("Save report", async () => { const t = await api("GET", `/debates/${d.id}/report`), f = new File([t], `${d.id.slice(0, 8)}_Debate-Report.md`, { type: "text/markdown" }); if (navigator.canShare && navigator.canShare({ files: [f] })) { try { await navigator.share({ files: [f] }); } catch (_) { /* closed by the user */ } } else { const a = h("a", { href: URL.createObjectURL(f), download: f.name }); a.click(); } }), btn("Print or PDF", () => print()))),
  ...d.issues.map((q, k) => { const c = d.conclusion.issues[q.id] || {}; return h("div", { class: "card" }, h("h2", {}, q.title), h("p", {}, q.statement), h("p", {}, tag(d.results[k].result)), c.for ? h("p", {}, h("h3", {}, "Strongest argument for"), c.for) : null, c.against ? h("p", {}, h("h3", {}, "Strongest argument against"), c.against) : null, c.evidence ? h("p", {}, h("h3", {}, "Evidence that would settle it"), c.evidence) : null,
    h("div", { class: "pos" }, d.debaters.map(i => { const p = d.finalPos[i][q.id], x = d.changes.find(y => y.agent === i && y.issue === q.id); return [h("b", {}, A(i)), h("span", {}, `${VIEW[p.view]}. ${p.reason}${p.condition ? " Condition: " + p.condition : ""}`, x ? h("span", { class: "cite" }, `Changed: before the debate, ${A(i)} ${VIEW[x.from]}. ${x.explained ? x.because : "No valid reason named."}`) : null)]; }))); })];
}

/* ---------- archive and settings ---------- */
function archiveView() {
  const root = h("div", {}, h("p", { class: "small" }, "Loading."));
  api("GET", "/debates").then(l => root.replaceChildren(...(l.length ? l.map(d => h("div", { class: "card" }, h("button", { class: "debate", type: "button", style: "border:0;background:none;padding:0", onclick: () => open(d.id) }, h("h3", {}, d.topic), h("div", { class: "small" }, `${new Date(d.created).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })} · ${d.minutes} minutes · ${PHASE[d.status]} · USD ${d.usd.toFixed(2)}`)), h("div", { class: "bar" }, btn("Open", () => open(d.id)), btn("Delete", async () => { if (!confirm("Delete this debate from the app? Files in Dropbox remain.")) return; await api("DELETE", "/debates/" + d.id); if (S.live && S.live.id === d.id) { S.live = null; store.set("last", null); } show(); }, "warn")))) : [h("div", { class: "card" }, h("p", {}, "No debates yet."))]))).catch(e => root.replaceChildren(h("p", { class: "err" }, e.message)));
  return root;
}
function settingsView() {
  const st = S.status, res = h("div", {}), dev = h("div", {}), qr = h("div", {});
  const load = () => api("GET", "/devices").then(l => dev.replaceChildren(...l.map(d => h("div", { class: "file" }, h("div", {}, d.name + (d.id === st.me.id ? " (this device)" : ""), h("div", { class: "small" }, "Paired " + new Date(d.created).toLocaleDateString("en-GB", { dateStyle: "medium" }))), h("button", { type: "button", onclick: guard(async () => { if (confirm(`Remove ${d.name}?`)) { await api("DELETE", "/devices/" + d.id); if (d.id === st.me.id) { store.set("token", null); S.status = null; show(); } else load(); } }) }, "Remove"))))).catch(e => toast(e.message)); load();
  return h("div", {}, h("div", { class: "card" }, h("h2", {}, "System check"), h("p", {}, "The check sends one short request to each model and reads the Dropbox folder."), res, h("div", { class: "bar" }, btn("Run the check", async () => { res.replaceChildren(h("p", { class: "small" }, "Checking.")); const l = await api("POST", "/check"); res.replaceChildren(...l.map(x => h("div", { class: "file" }, h("div", {}, x.name, x.note ? h("div", { class: "small err" }, x.note) : null), h("b", { class: x.ok ? "" : "err" }, x.ok ? "Works" : "Fails")))); }))),
    h("div", { class: "card" }, h("h2", {}, "Dropbox"), h("p", {}, st.dropbox ? "Connected. The app reaches only its own folder." : st.dropboxPossible ? "Not connected. Results are kept in the app only." : "The Dropbox app key is not entered in the Worker yet."), st.dropboxPossible ? h("div", { class: "bar" }, btn(st.dropbox ? "Connect again" : "Connect", async () => { location.href = (await api("POST", "/dropbox/start")).url; })) : null),
    h("div", { class: "card" }, h("h2", {}, "Devices"), dev, qr, h("div", { class: "bar" }, btn("Add a device", async () => { const r = await api("POST", "/devices/code"), link = location.origin + location.pathname + "#pair=" + r.code, q = qrcode(0, "M"); q.addData(link); q.make(); const box = h("div", { class: "qr" }); box.innerHTML = q.createSvgTag({ scalable: true }); qr.replaceChildren(h("p", {}, `Scan with the camera of the new device. Valid once, for ${r.minutes} minutes.`), box, h("div", { class: "bar" }, btn("Copy the code", async () => { await navigator.clipboard.writeText(r.code); toast("Copied."); }))); }))),
    soundCard());
}
function soundCard() {
  const out = h("p", { class: "small" }), au = (soundCard.a ||= new Audio());
  const measure = () => { if (!soundCard.t0) return; const wall = (Date.now() - soundCard.t0) / 1000, gap = Math.max(0, wall - au.currentTime); out.textContent = `Elapsed ${mmss(wall)}, played ${mmss(au.currentTime)}. ${gap < 5 ? "The sound ran without a break." : `The sound stood still for ${Math.round(gap)} seconds.`}`; };
  return h("div", { class: "card" }, h("h2", {}, "Trial of sound on a locked phone"), h("p", {}, "Start the sound, lock the phone for one minute, unlock it and read the result. A tone sounds every second and rises every 15 seconds."), out,
    h("div", { class: "bar" }, btn("Start the sound", async () => { au.src = WORKER + "/sound-trial.mp3?" + Date.now(); await au.play(); soundCard.t0 = Date.now(); clearInterval(soundCard.i); soundCard.i = setInterval(measure, 1000); }, "main"), btn("Stop", () => { measure(); au.pause(); soundCard.t0 = 0; clearInterval(soundCard.i); })));
}

/* ---------- frame ---------- */
function show() {
  const y = scrollY, f = document.activeElement && document.activeElement.id, typing = f && /^(it|is|f)\d+$/.test(f) && S.tab === "live"; if (typing) return;
  const paired = store.get("token", null) && S.status; $("#ver").textContent = S.status ? "Version " + S.status.version : "";
  $("#nav").replaceChildren(...(paired ? TABS.map(([k, t]) => h("button", { class: S.tab === k ? "on" : "", "aria-current": S.tab === k ? "page" : null, onclick: () => { S.tab = k; show(); scrollTo(0, 0); if (k === "live") poll(); } }, t)) : []));
  const qFocus = document.activeElement && document.activeElement.getAttribute("aria-label") === "Question to the mediator";
  if (qFocus) { const a = document.activeElement, p = a.selectionStart; render(paired); const n = [...document.querySelectorAll("textarea")].find(x => x.getAttribute("aria-label") === "Question to the mediator"); if (n) { n.focus({ preventScroll: true }); n.setSelectionRange(p, p); } } else render(paired);
  scrollTo(0, y);
}
function render(paired) { $("#app").replaceChildren(!paired ? (S.offline ? h("div", { class: "card" }, h("p", {}, S.offline), h("div", { class: "bar" }, btn("Try again", start, "main"))) : pairView()) : S.tab === "new" ? newView() : S.tab === "live" ? liveView() : S.tab === "archive" ? archiveView() : settingsView()); }
async function start() {
  S.offline = null;
  if (store.get("token", null)) { try { S.status = await api("GET", "/status"); } catch (e) { if (store.get("token", null)) S.offline = e.message; } }
  const last = store.get("last", null); if (S.status && last && !S.live) S.live = { id: last, turns: [], d: null };
  show();
}
start();
