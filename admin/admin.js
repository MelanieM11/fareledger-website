// FareLedger business dashboard (fareledger.com.au/admin).
// Reads totals from the database function owner_overview() and FareLedger's own books from
// business_entries. Who can open it is decided in the database (owner_roles), not here.
"use strict";

const SUPABASE_URL = "https://jkdreduqszllmagrswdl.supabase.co";
const SUPABASE_KEY = "sb_publishable_M1DPjwohNeQGyjwRU5OT9w_nhY3u0IL"; // public by design; filled in by website/build.py
// How this visit started: "invite" when someone opens the button in their invite email. Read before the
// client tidies the address bar. Invite and sign-in emails put the session in the address (#access_token),
// which only the implicit flow reads; with "pkce" an invite link was ignored.
// Display preferences, applied before anything draws. Kept on this device and in the account.
function applyLook(theme, text) {
  const root = document.documentElement;
  if (theme === "light" || theme === "dark") root.dataset.theme = theme; else delete root.dataset.theme;
  if (text === "large") root.dataset.text = "large"; else delete root.dataset.text;
  localStorage.setItem("fareledger-admin-look", JSON.stringify({ theme: theme || "auto", text: text || "standard" }));
}
const savedLook = JSON.parse(localStorage.getItem("fareledger-admin-look") || "{}");
applyLook(savedLook.theme, savedLook.text);

const arrivedBy = new URLSearchParams(location.hash.slice(1)).get("type");
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, detectSessionInUrl: true, flowType: "implicit", storageKey: "fareledger-admin" },
});

const CATEGORIES = {
  expense: [
    "Software and hosting", "AI reading", "App store and developer fees", "Domains and email", "Marketing and ads",
    "Phone and internet", "Computer and equipment", "Accounting and legal", "Bank fees", "Business registration", "Other",
  ],
  income: ["Subscriptions: Apple", "Subscriptions: Google", "Interest", "Other income"],
};
// Free-plan limits worth watching (checked 26 Dec 2026). Update when a plan changes.
const LIMITS = { databaseBytes: 500e6, fileBytes: 1e9, monthlyActive: 50000, expoUpdatePhones: 1000 };

const LABELS = {
  state: { "not given": "Not given" },
  driving: { full_time: "Full time", part_time: "Part time", occasionally: "Now and then", "not given": "Not given" },
  heard_from: { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", friend: "A friend", google: "Google search", other: "Other", "not given": "Not given" },
  platforms: { uber: "Uber only", didi: "DiDi only", both: "Uber and DiDi", "not given": "Not given" },
  sign_in: { email: "Email", google: "Google", apple: "Apple" },
  age_range: { "not given": "Not given" },
  kind: { statement: "Statements", receipt: "Receipts", odometer: "Odometer photos", logbook: "Logbooks", spreadsheet: "Spreadsheets" },
  access: { open: "Full use (before launch)", free: "Free, given by hand", early: "Early accounts, 30 days", subscribed: "Subscribed", payment_grace: "Payment failed, days 1 to 7", payment_failed: "Payment failed, view-only", ended: "Ended", none: "Never subscribed" },
};

// ---------- small helpers ----------
const $ = (sel) => document.querySelector(sel);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const nf = new Intl.NumberFormat("en-AU");
const aud = new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD" });
const usd = new Intl.NumberFormat("en-AU", { style: "currency", currency: "USD", currencyDisplay: "code" });
const money = (cents) => aud.format((cents || 0) / 100);
const n = (v) => nf.format(v || 0);
const bytes = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : `${Math.round((b || 0) / 1e6)} MB`);
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parseIso = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const dateLabel = (s) => parseIso(s).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
const label = (group, key) => (LABELS[group] && LABELS[group][key]) || key;
const toCents = (text) => {
  const t = String(text || "").replace(/[$,\s]/g, "");
  if (!t) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return NaN;
  return Math.round(Number(t) * 100);
};
function toast(text) {
  const t = document.createElement("div");
  t.className = "toast"; t.setAttribute("role", "status"); t.textContent = text;
  document.body.append(t); setTimeout(() => t.remove(), 3200);
}

// ---------- periods (Australian financial year: 1 July to 30 June) ----------
function fyStart(d) { return new Date(d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1, 6, 1); }
function quarterStart(d) { return new Date(d.getFullYear(), Math.floor(d.getMonth() / 3) * 3, 1); }
const fyName = (start) => `${start.getFullYear()}–${String(start.getFullYear() + 1).slice(2)}`;
function periods(today = new Date()) {
  const fy = fyStart(today), lastFy = new Date(fy.getFullYear() - 1, 6, 1);
  const q = quarterStart(today), lastQ = new Date(q.getFullYear(), q.getMonth() - 3, 1);
  const m = new Date(today.getFullYear(), today.getMonth(), 1), lastM = new Date(m.getFullYear(), m.getMonth() - 1, 1);
  const end = (start, months) => new Date(start.getFullYear(), start.getMonth() + months, 0);
  const qName = (s) => `${s.toLocaleDateString("en-AU", { month: "short" })} to ${end(s, 3).toLocaleDateString("en-AU", { month: "short", year: "numeric" })}`;
  return [
    { id: "fy", name: `This financial year (${fyName(fy)})`, from: fy, to: end(fy, 12) },
    { id: "last-fy", name: `Last financial year (${fyName(lastFy)})`, from: lastFy, to: end(lastFy, 12) },
    { id: "q", name: `This quarter (${qName(q)})`, from: q, to: end(q, 3) },
    { id: "last-q", name: `Last quarter (${qName(lastQ)})`, from: lastQ, to: end(lastQ, 3) },
    { id: "month", name: `This month (${m.toLocaleDateString("en-AU", { month: "long" })})`, from: m, to: end(m, 1) },
    { id: "last-month", name: `Last month (${lastM.toLocaleDateString("en-AU", { month: "long" })})`, from: lastM, to: end(lastM, 1) },
    { id: "30d", name: "Last 30 days", from: new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29), to: today },
    { id: "all", name: "Since the start", from: new Date(2026, 6, 1), to: today },
    { id: "custom", name: "Choose dates", from: null, to: null },
  ];
}

// ---------- state lives in the URL ----------
const TABS = { overview: "Overview", drivers: "Drivers", usage: "Usage and costs", money: "Books", exports: "Exports", help: "Help", access: "Access", account: "Account" };
function readUrl() {
  const q = new URLSearchParams(location.search);
  let tab = TABS[q.get("tab")] ? q.get("tab") : "overview";
  if ((tab === "access" || tab === "help") && role !== "owner") tab = "overview";
  const p = q.get("p") || "fy";
  const list = periods();
  let period = list.find((x) => x.id === p) || list[0];
  if (period.id === "custom") {
    const ok = /^\d{4}-\d{2}-\d{2}$/;
    const from = q.get("from"), to = q.get("to");
    period = ok.test(from || "") && ok.test(to || "") && from <= to ? { ...period, from: parseIso(from), to: parseIso(to) } : list[0];
  }
  return { tab, period, search: q.get("q") || "", kind: q.get("kind") || "", message: q.get("m") || "" };
}
function go(changes, replace = false) {
  const q = new URLSearchParams(location.search);
  for (const [k, v] of Object.entries(changes)) v ? q.set(k, v) : q.delete(k);
  history[replace ? "replaceState" : "pushState"](null, "", `?${q}`);
  render();
}

// ---------- data, cached per period ----------
let role = null;
let me = null; // the signed-in user
const cache = new Map();
async function load(kind, from, to) {
  const key = `${kind}:${from}:${to}`;
  if (!cache.has(key)) {
    const p = kind === "overview"
      ? db.rpc("owner_overview", { p_from: from, p_to: to }).then(({ data, error }) => { if (error) throw error; return data; })
      : db.from("business_entries").select("*").gte("entry_date", from).lte("entry_date", to).order("entry_date", { ascending: false }).limit(5000)
          .then(({ data, error }) => { if (error) throw error; return data; });
    cache.set(key, p);
    p.catch(() => cache.delete(key));
  }
  return cache.get(key);
}

// ---------- books maths ----------
const share = (e, field) => Math.round((e[field] || 0) * (e.kind === "expense" ? e.business_pct : 100) / 100);
function totals(entries) {
  const t = { income: 0, incomeGst: 0, expenses: 0, expensesGst: 0 };
  for (const e of entries) {
    if (e.kind === "income") { t.income += e.amount_cents; t.incomeGst += e.gst_cents; }
    else { t.expenses += share(e, "amount_cents"); t.expensesGst += share(e, "gst_cents"); }
  }
  t.profit = (t.income - t.incomeGst) - (t.expenses - t.expensesGst);
  t.netGst = t.incomeGst - t.expensesGst;
  return t;
}

// ---------- pieces ----------
const skeleton = (h = 96) => `<div class="skeleton" style="min-height:${h}px" aria-hidden="true"></div>`;
const loadingView = () => `<div class="section">${skeleton(92)}</div><div class="cols">${skeleton(260)}${skeleton(260)}</div><span class="visually-hidden">Loading</span>`;
const errorBox = (what, err) => `<div class="error-box"><p>${esc(what)} didn't load: ${esc(err?.message || err)}.</p><button type="button" class="btn" data-retry>Try again</button></div>`;
const stat = (lbl, value, sub = "", neg = false, word = false) =>
  `<div class="stat"><span class="stat-label">${esc(lbl)}</span><span class="stat-value${neg ? " neg" : ""}${word ? " word" : ""}">${value}</span>${sub ? `<span class="stat-sub">${sub}</span>` : ""}</div>`;
function bars(obj, group) {
  const rows = Object.entries(obj || {}).sort((a, b) => b[1] - a[1]);
  if (!rows.length) return `<p class="muted">Nothing yet.</p>`;
  const max = Math.max(...rows.map((r) => r[1]), 1), total = rows.reduce((s, r) => s + r[1], 0);
  return `<div class="bars">${rows.map(([k, v]) => `
    <div class="bar-row"><span>${esc(label(group, k))}</span>
      <span class="bar-track" aria-hidden="true"><span class="bar-fill" style="display:block;width:${(v / max) * 100}%"></span></span>
      <span class="bar-value">${n(v)} <span class="muted">${Math.round((v / total) * 100)}%</span></span></div>`).join("")}</div>`;
}
function limit(name, used, max, fmt) {
  const pct = Math.min(100, (used / max) * 100);
  const cls = pct >= 90 ? "over" : pct >= 70 ? "warn" : "";
  return `<div class="limit"><div class="limit-head"><span>${esc(name)}</span><span class="num">${fmt(used)} of ${fmt(max)}</span></div>
    <div class="limit-track" role="img" aria-label="${Math.round(pct)}% used"><div class="limit-fill ${cls}" style="width:${pct}%"></div></div></div>`;
}
function weeklyChart(weeks, from, to) {
  // Every week in the period, with zeros, so gaps show.
  const counts = new Map(weeks.map((w) => [w.week, w.n]));
  const start = parseIso(from); start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const list = [];
  for (let d = new Date(start); d <= parseIso(to) && list.length < 60; d.setDate(d.getDate() + 7)) list.push([iso(d), counts.get(iso(d)) || 0]);
  if (!list.some(([, v]) => v)) return `<div class="empty"><p class="muted">No new accounts in this period.</p></div>`;
  const max = Math.max(...list.map(([, v]) => v)), top = Math.max(4, Math.ceil(max / 4) * 4);
  const W = 720, H = 200, left = 28, bottom = 22, bw = (W - left) / list.length;
  const grid = [0, 1, 2, 3, 4].map((i) => { const y = H - bottom - ((H - bottom - 8) * i) / 4;
    return `<line class="grid" x1="${left}" x2="${W}" y1="${y}" y2="${y}"/><text class="axis" x="${left - 6}" y="${y + 4}" text-anchor="end">${(top * i) / 4}</text>`; }).join("");
  const cols = list.map(([w, v], i) => { const h = ((H - bottom - 8) * v) / top;
    return `<rect class="col" x="${left + i * bw + 2}" y="${H - bottom - h}" width="${Math.max(2, Math.min(24, bw - 4))}" height="${h}"><title>Week of ${dateLabel(w)}: ${v}</title></rect>`; }).join("");
  const step = Math.ceil(list.length / 6);
  const ticks = list.map(([w], i) => (i % step ? "" : `<text class="axis" x="${left + i * bw + 2}" y="${H - 6}">${parseIso(w).toLocaleDateString("en-AU", { day: "numeric", month: "short" })}</text>`)).join("");
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="New accounts each week">${grid}${cols}${ticks}</svg></div>`;
}

// ---------- tabs ----------
function overviewView(o, entries) {
  const s = o.subscriptions, t = totals(entries);
  const subsStat = s ? stat("Paying subscribers", n(s.paying), `${n(s.trials)} in their free month`) : stat("Paying subscribers", "Not started", "They begin with version 1.0.0", false, true);
  const p = o.people, r = o.records, h = o.health;
  return `
  <section class="section" aria-label="Key figures">
    <div class="stats">
      ${stat("Accounts", n(p.accounts_total), `${n(p.accounts_new)} new in this period`)}
      ${stat("Active, last 30 days", n(p.active_30d), `${n(p.active_7d)} in the last 7 days`)}
      ${subsStat}
      ${stat("Profit in the books", money(t.profit), `${money(t.income - t.incomeGst)} in, ${money(t.expenses - t.expensesGst)} out, before tax`, t.profit < 0)}
      ${stat("AI reading cost", usd.format(o.ai.cost_usd || 0), `${n(o.ai.reads)} reads`)}
    </div>
  </section>
  <div class="cols">
    <section class="section panel">
      <div class="section-head"><h2>New accounts each week</h2><span class="section-note">Sydney time</span></div>
      ${weeklyChart(o.weekly_signups, o.from, o.to)}
    </section>
    <section class="section panel">
      <h2>What drivers did in this period</h2>
      <table><tbody>
        <tr><td>Uber and DiDi statements uploaded</td><td class="num">${n(r.statements)}</td></tr>
        <tr><td>Expenses added</td><td class="num">${n(r.expenses)}</td></tr>
        <tr><td>Logbook trips</td><td class="num">${n(r.trips)}</td></tr>
        <tr><td>Odometer readings</td><td class="num">${n(r.odometer)}</td></tr>
        <tr><td>BAS quarters marked lodged</td><td class="num">${n(r.bas_lodged)}</td></tr>
        <tr><td>Help messages</td><td class="num">${n(h.support_messages)}</td></tr>
        <tr><td>Early-access sign-ups</td><td class="num">${n(h.early_access_new)} <span class="muted">of ${n(h.early_access)}</span></td></tr>
      </tbody></table>
    </section>
  </div>
  ${s ? `<section class="section panel"><div class="section-head"><h2>Subscriptions now</h2><span class="section-note">${n(s.cancelling)} set to cancel, ${n(s.payment_issues)} with a payment problem</span></div>${bars(s.by_access, "access")}</section>` : ""}`;
}

function driversView(o) {
  const b = o.breakdown;
  const card = (title, group) => `<section class="section panel"><h2>${title}</h2>${bars(b[group], group)}</section>`;
  return `
  <p class="section-note">Every account so far, from the sign-up questions. Totals only, never a driver's name or records.</p>
  <div class="cols">${card("State they drive in", "state")}${card("Age", "age_range")}</div>
  <div class="cols">${card("How much they drive", "driving")}${card("Apps they drive for", "platforms")}</div>
  <div class="cols">${card("How they heard about FareLedger", "heard_from")}${card("How they log in", "sign_in")}</div>`;
}

function usageView(o) {
  const a = o.ai, h = o.health, perDriver = a.drivers ? a.cost_usd / a.drivers : 0;
  const kinds = Object.entries(a.by_kind || {}).sort((x, y) => y[1] - x[1]);
  return `
  <section class="section" aria-label="AI reading">
    <div class="stats">
      ${stat("AI reads", n(a.reads), `by ${n(a.drivers)} drivers`)}
      ${stat("AI cost", usd.format(a.cost_usd || 0), "estimate from tokens used")}
      ${stat("Cost per reading driver", usd.format(perDriver), "in this period")}
      ${stat("Tokens read", n(a.input_tokens), `${n(a.output_tokens)} written`)}
    </div>
  </section>
  <div class="cols">
    <section class="section panel">
      <h2>What the AI read</h2>
      ${kinds.length ? `<table><thead><tr><th>Kind</th><th class="num">Reads</th></tr></thead><tbody>${kinds.map(([k, v]) => `<tr><td>${esc(label("kind", k))}</td><td class="num">${n(v)}</td></tr>`).join("")}</tbody></table>` : `<p class="muted">Nothing read in this period.</p>`}
    </section>
    <section class="section panel">
      <div class="section-head"><h2>Free plan limits</h2><span class="section-note">Gold from 70%, red from 90%</span></div>
      ${limit("Database (Supabase)", h.database_bytes, LIMITS.databaseBytes, bytes)}
      ${limit("Photos and PDFs (Supabase)", h.file_bytes, LIMITS.fileBytes, bytes)}
      ${limit("Phones getting updates (Expo, about)", o.people.active_30d, LIMITS.expoUpdatePhones, n)}
      ${limit("Active accounts a month (Supabase)", o.people.active_30d, LIMITS.monthlyActive, n)}
      <p class="section-note">${n(h.files)} files stored. Supabase has no backups on the free plan.</p>
    </section>
  </div>
  <section class="section panel">
    <h2>App health in this period</h2>
    <table><tbody>
      <tr><td>Error reports from the app</td><td class="num">${n(h.errors)}</td></tr>
      <tr><td>Help messages</td><td class="num">${n(h.support_messages)}</td></tr>
    </tbody></table>
  </section>`;
}

function quartersOf(entries, fy) {
  const qs = [0, 1, 2, 3].map((i) => {
    const from = new Date(fy.getFullYear(), fy.getMonth() + i * 3, 1), to = new Date(from.getFullYear(), from.getMonth() + 3, 0);
    const list = entries.filter((e) => e.entry_date >= iso(from) && e.entry_date <= iso(to));
    return { name: `${from.toLocaleDateString("en-AU", { month: "short" })} to ${to.toLocaleDateString("en-AU", { month: "short", year: "numeric" })}`, ...totals(list) };
  });
  return qs;
}

function moneyView(entries, fyEntries, fy, state) {
  const t = totals(entries);
  const q = state.search.toLowerCase();
  const shown = entries.filter((e) => (!state.kind || e.kind === state.kind) &&
    (!q || [e.category, e.party, e.description, e.note].some((v) => (v || "").toLowerCase().includes(q))));
  const owner = role === "owner";
  const quarters = quartersOf(fyEntries, fy);
  const rows = shown.map((e) => `
    <tr>
      <td class="num">${esc(dateLabel(e.entry_date))}</td>
      <td><span class="kind${e.kind === "income" ? " kind-income" : ""}">${e.kind === "income" ? "Income" : "Expense"}</span></td>
      <td>${esc(e.party || e.category)}<span class="sub">${esc([e.category, e.description].filter(Boolean).join(", "))}</span></td>
      <td class="num">${money(e.amount_cents)}${e.currency !== "AUD" && e.original_cents != null ? `<span class="sub">${esc(e.currency)} ${(e.original_cents / 100).toFixed(2)}</span>` : ""}</td>
      <td class="num hide-sm">${money(e.gst_cents)}</td>
      <td class="num hide-sm">${e.kind === "expense" ? `${e.business_pct}%` : ""}</td>
      <td class="actions">${e.receipt_path ? `<button type="button" class="btn btn-quiet" data-receipt="${esc(e.receipt_path)}">Receipt</button>` : ""}${owner ? `<button type="button" class="btn btn-quiet" data-edit="${esc(e.id)}">Edit</button>` : ""}</td>
    </tr>`).join("");
  return `
  <section class="section" aria-label="Totals">
    <div class="stats">
      ${stat("Income", money(t.income - t.incomeGst), "before GST")}
      ${stat("Expenses, business share", money(t.expenses - t.expensesGst), "before GST")}
      ${stat("Profit", money(t.profit), "before income tax", t.profit < 0)}
      ${stat("GST on income less GST on expenses", money(t.netGst), "estimate", t.netGst < 0)}
    </div>
  </section>
  <section class="section">
    <div class="section-head">
      <h2>The books</h2>
      <div class="filters">
        <label class="visually-hidden" for="books-search">Search the books</label>
        <input type="search" id="books-search" placeholder="Search" value="${esc(state.search)}" autocomplete="off" />
        <label class="visually-hidden" for="books-kind">Show</label>
        <select id="books-kind"><option value="">Income and expenses</option><option value="income"${state.kind === "income" ? " selected" : ""}>Income only</option><option value="expense"${state.kind === "expense" ? " selected" : ""}>Expenses only</option></select>
        ${owner ? `<button type="button" class="btn btn-primary" id="add-entry">Add income or expense</button>` : ""}
      </div>
    </div>
    ${entries.length === 0
      ? `<div class="empty"><p>Nothing in the books for this period yet.</p><p class="muted">${owner ? "Add each bill and each Apple or Google payment, with its receipt, so tax time is ready." : "The owner adds income and expenses here."}</p>${owner ? `<button type="button" class="btn" data-add>Add the first one</button>` : ""}</div>`
      : shown.length === 0 ? `<div class="empty"><p class="muted">Nothing matches.</p></div>`
      : `<div class="table-wrap"><table class="books"><thead><tr><th class="num">Date</th><th>Type</th><th>Who and what</th><th class="num">Amount</th><th class="num">GST</th><th class="num">Business</th><th><span class="visually-hidden">Actions</span></th></tr></thead><tbody>${rows}</tbody></table></div>`}
  </section>
  <section class="section panel">
    <div class="section-head"><h2>GST by quarter, ${fyName(fy)}</h2><span class="section-note">For your BAS. Estimates from the books: check with your accountant.</span></div>
    <div class="table-wrap"><table class="quarters">
      <thead><tr><th>Quarter</th><th class="num">Income incl. GST</th><th class="num">GST on income</th><th class="num">Expenses, business share</th><th class="num">GST on expenses</th><th class="num">GST to pay or get back</th></tr></thead>
      <tbody>${quarters.map((x) => `<tr><td>${esc(x.name)}</td><td class="num">${money(x.income)}</td><td class="num">${money(x.incomeGst)}</td><td class="num">${money(x.expenses)}</td><td class="num">${money(x.expensesGst)}</td><td class="num">${money(x.netGst)}</td></tr>`).join("")}</tbody>
    </table></div>
  </section>`;
}

function exportsView(state) {
  const fy = fyStart(state.period.to);
  const item = (id, title, text) => `<div class="export panel"><h3>${title}</h3><p>${text}</p><button type="button" class="btn" data-export="${id}">Download CSV</button></div>`;
  return `
  <p class="section-note">CSV files open in Excel, Google Sheets, Power BI and Tableau. Each uses the period chosen above.</p>
  <div class="exports">
    ${item("books", "The books", "Every income and expense, with GST, business share and receipt names. For your accountant.")}
    ${item("quarters", `GST by quarter, ${fyName(fy)}`, "Income, expenses and GST per quarter of the financial year. For the BAS.")}
    ${item("metrics", "Key figures", "Accounts, activity, AI use and costs, storage and subscriptions for the period, one per line.")}
    ${item("weekly", "New accounts each week", "One line per week. For trend charts.")}
    ${item("drivers", "Drivers by group", "State, age, driving, apps, how they heard and how they log in. Totals only.")}
  </div>`;
}

// ---------- CSV ----------
function csv(rows) {
  const cell = (v) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"` : s; };
  return rows.map((r) => r.map(cell).join(",")).join("\r\n");
}
function download(name, rows) {
  const blob = new Blob(["\ufeff" + csv(rows)], { type: "text/csv;charset=utf-8" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const dollars = (c) => ((c || 0) / 100).toFixed(2);
async function runExport(id, state) {
  const from = iso(state.period.from), to = iso(state.period.to), tag = `${from}_to_${to}`;
  if (id === "books") {
    const e = await load("books", from, to);
    download(`fareledger-books_${tag}.csv`, [["date", "type", "category", "paid to or received from", "description", "amount_aud_incl_gst", "gst_aud", "business_pct", "business_amount_aud", "business_gst_aud", "currency", "amount_in_currency", "receipt", "note", "source"],
      ...e.slice().reverse().map((x) => [x.entry_date, x.kind, x.category, x.party, x.description, dollars(x.amount_cents), dollars(x.gst_cents), x.kind === "expense" ? x.business_pct : 100, dollars(share(x, "amount_cents")), dollars(share(x, "gst_cents")), x.currency, x.original_cents == null ? "" : dollars(x.original_cents), x.receipt_path ? x.receipt_path.split("/").pop() : "", x.note, x.source])]);
  } else if (id === "quarters") {
    const fy = fyStart(state.period.to), e = await load("books", iso(fy), iso(new Date(fy.getFullYear() + 1, 5, 30)));
    download(`fareledger-gst-quarters_${fyName(fy)}.csv`, [["quarter", "income_incl_gst", "gst_on_income", "expenses_business_incl_gst", "gst_on_expenses", "net_gst"],
      ...quartersOf(e, fy).map((x) => [x.name, dollars(x.income), dollars(x.incomeGst), dollars(x.expenses), dollars(x.expensesGst), dollars(x.netGst)])]);
  } else {
    const o = await load("overview", from, to);
    if (id === "weekly") download(`fareledger-weekly-accounts_${tag}.csv`, [["week_starting", "new_accounts"], ...o.weekly_signups.map((w) => [w.week, w.n])]);
    if (id === "drivers") download(`fareledger-drivers_${tag}.csv`, [["group", "value", "accounts"], ...Object.entries(o.breakdown).flatMap(([g, v]) => Object.entries(v).map(([k, c]) => [g, label(g, k), c]))]);
    if (id === "metrics") {
      const flat = [];
      const walk = (prefix, v) => { if (v && typeof v === "object" && !Array.isArray(v)) Object.entries(v).forEach(([k, x]) => walk(prefix ? `${prefix}.${k}` : k, x)); else if (!Array.isArray(v)) flat.push([prefix, v]); };
      walk("", { ...o, weekly_signups: undefined });
      download(`fareledger-key-figures_${tag}.csv`, [["figure", "value"], ...flat.filter(([, v]) => v !== undefined)]);
    }
  }
}

// ---------- the add / edit dialog ----------
let editing = null;
function fillCategories(kind, current) {
  const sel = $("#entry-form").category;
  sel.innerHTML = CATEGORIES[kind].map((c) => `<option${c === current ? " selected" : ""}>${esc(c)}</option>`).join("");
}
function openEntry(entry) {
  editing = entry || null;
  const f = $("#entry-form");
  f.reset(); $("#entry-error").textContent = "";
  [...f.querySelectorAll("[aria-invalid]")].forEach((el) => el.removeAttribute("aria-invalid"));
  $("#entry-title").textContent = entry ? "Change this entry" : "Add to the books";
  const kind = entry?.kind || "expense";
  f.kind.value = kind; fillCategories(kind, entry?.category);
  f.entry_date.value = entry?.entry_date || iso(new Date());
  if (entry) {
    f.party.value = entry.party || ""; f.description.value = entry.description || "";
    f.amount.value = dollars(entry.amount_cents); f.gst.value = dollars(entry.gst_cents);
    f.business_pct.value = entry.business_pct; f.currency.value = entry.currency;
    f.original.value = entry.original_cents == null ? "" : dollars(entry.original_cents); f.note.value = entry.note || "";
  }
  let del = $("#entry-delete");
  if (entry && !del) {
    del = Object.assign(document.createElement("button"), { type: "button", id: "entry-delete", className: "btn btn-danger", textContent: "Delete" });
    del.style.marginRight = "auto"; $(".dialog-actions").prepend(del);
    del.addEventListener("click", deleteEntry);
  } else if (!entry && del) del.remove();
  $("#entry-dialog").showModal();
}
async function deleteEntry() {
  if (!editing || !confirm("Delete this entry from the books? This can't be undone.")) return;
  const { error } = await db.from("business_entries").delete().eq("id", editing.id);
  if (error) { $("#entry-error").textContent = error.message; return; }
  if (editing.receipt_path) await db.storage.from("business-docs").remove([editing.receipt_path]);
  $("#entry-dialog").close(); cache.clear(); toast("Deleted"); render();
}
async function saveEntry(ev) {
  ev.preventDefault();
  const f = ev.target, err = $("#entry-error"), save = $("#entry-save");
  const bad = (el, msg) => { el.setAttribute("aria-invalid", "true"); el.focus(); err.textContent = msg; };
  [...f.querySelectorAll("[aria-invalid]")].forEach((el) => el.removeAttribute("aria-invalid"));
  const amount = toCents(f.amount.value), gst = toCents(f.gst.value) ?? 0, pct = Number(f.business_pct.value || 100), original = toCents(f.original.value);
  if (!f.entry_date.value) return bad(f.entry_date, "Add the date.");
  if (amount == null || Number.isNaN(amount)) return bad(f.amount, "Add the amount, like 25.00.");
  if (Number.isNaN(gst) || gst > amount) return bad(f.gst, "GST must be a number no bigger than the amount.");
  if (!Number.isInteger(pct) || pct < 0 || pct > 100) return bad(f.business_pct, "Business use is 0 to 100.");
  if (Number.isNaN(original)) return bad(f.original, "Write the amount like 19.00.");
  const file = f.receipt.files[0];
  if (file && file.size > 20 * 1024 * 1024) return bad(f.receipt, "That file is over 20 MB.");
  save.setAttribute("aria-busy", "true"); save.disabled = true; save.textContent = "Saving";
  try {
    let receipt_path = editing?.receipt_path || null;
    if (file) {
      const safe = file.name.replace(/[^\w.\-]+/g, "_").slice(-80);
      receipt_path = `${f.entry_date.value.slice(0, 4)}/${crypto.randomUUID()}-${safe}`;
      const up = await db.storage.from("business-docs").upload(receipt_path, file, { contentType: file.type || undefined });
      if (up.error) throw up.error;
    }
    const row = {
      kind: f.kind.value, entry_date: f.entry_date.value, category: f.category.value,
      party: f.party.value.trim() || null, description: f.description.value.trim() || null,
      amount_cents: amount, gst_cents: gst, business_pct: f.kind.value === "expense" ? pct : 100,
      currency: f.currency.value, original_cents: f.currency.value === "AUD" ? null : original,
      receipt_path, note: f.note.value.trim() || null, updated_at: new Date().toISOString(),
    };
    const { error } = editing ? await db.from("business_entries").update(row).eq("id", editing.id) : await db.from("business_entries").insert(row);
    if (error) throw error;
    if (file && editing?.receipt_path) await db.storage.from("business-docs").remove([editing.receipt_path]);
    $("#entry-dialog").close(); cache.clear(); toast(editing ? "Saved" : "Added to the books"); render();
  } catch (e) {
    err.textContent = `Not saved: ${e.message || e}`;
  } finally {
    save.removeAttribute("aria-busy"); save.disabled = false; save.textContent = "Save";
  }
}


// ---------- access (owner only) ----------
const ROLE_NAMES = { owner: "Full access", analyst: "View only" };
const when = (ts) => new Date(ts).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
function statusText(p) {
  if (p.status === "active") return p.last_sign_in_at ? `Signed in ${when(p.last_sign_in_at)}` : "Account ready";
  if (p.status === "invited") return "Invite sent, not accepted yet";
  return "No invite sent yet";
}
function accessView(people) {
  const mine = (me?.email || "").toLowerCase();
  const rows = people.map((p) => `
    <tr>
      <td>${esc(p.email)}${p.email === mine ? `<span class="sub">You</span>` : ""}</td>
      <td>${esc(ROLE_NAMES[p.role] || p.role)}</td>
      <td>${esc(statusText(p))}</td>
      <td class="actions">${p.status !== "active" ? `<button type="button" class="btn btn-quiet" data-resend="${esc(p.email)}">${p.status === "invited" ? "Send again" : "Send invite"}</button>` : ""}${p.email !== mine ? `<button type="button" class="btn btn-quiet btn-danger" data-remove="${esc(p.email)}">Remove</button>` : ""}</td>
    </tr>`).join("");
  return `
  <section class="section panel">
    <div class="section-head"><h2>Give someone access</h2><span class="section-note">They get an email with a button that opens the dashboard.</span></div>
    <form id="access-form" class="access-form" novalidate>
      <label class="field"><span>Email</span><input type="email" name="email" autocomplete="off" inputmode="email" required /></label>
      <label class="field"><span>What they can do</span><select name="role"><option value="analyst">View only: sees the figures and books, changes nothing</option><option value="owner">Full access: can change the books and who has access</option></select></label>
      <button type="submit" class="btn btn-primary" id="access-save">Give access and send invite</button>
      <p class="form-error" id="access-error" role="alert"></p>
    </form>
  </section>
  <section class="section">
    <div class="section-head"><h2>Who can open the dashboard</h2><span class="section-note">Drivers never see this page.</span></div>
    ${people.length ? `<div class="table-wrap"><table class="people"><thead><tr><th>Email</th><th>Access</th><th>Status</th><th><span class="visually-hidden">Actions</span></th></tr></thead><tbody>${rows}</tbody></table></div>`
      : `<div class="empty"><p class="muted">Nobody yet.</p></div>`}
  </section>`;
}
async function renderAccess(id) {
  const { data, error } = await db.rpc("admin_access_list");
  if (id !== renderId) return;
  $("#view").innerHTML = error ? errorBox("Access", error) : accessView(data || []);
}
async function sendInvite(email, btn) {
  if (btn) { btn.setAttribute("aria-busy", "true"); btn.disabled = true; }
  const { data, error } = await db.functions.invoke("admin-invite", { body: { email } });
  if (btn) { btn.removeAttribute("aria-busy"); btn.disabled = false; }
  if (error) {
    let msg = error.message;
    try { msg = (await error.context.json()).error || msg; } catch { /* keep the general message */ }
    toast(`Invite not sent: ${msg}`); return false;
  }
  toast(data?.status === "has_account" ? `${email} already has an account: they sign in at fareledger.com.au/admin with a link.` : `Invite sent to ${email}`);
  render(); return true;
}
async function removeAccess(email, btn) {
  if (!confirm(`Remove ${email}'s access to the dashboard? They can be invited again later.`)) return;
  btn.setAttribute("aria-busy", "true"); btn.disabled = true;
  const { error } = await db.rpc("admin_access_remove", { p_email: email });
  btn.removeAttribute("aria-busy"); btn.disabled = false;
  if (error) { toast(error.message); return; }
  toast(`${email} can no longer open the dashboard`); render();
}
document.addEventListener("submit", async (e) => {
  if (e.target.id !== "access-form") return;
  e.preventDefault();
  const f = e.target, err = $("#access-error"), btn = $("#access-save"), email = f.email.value.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { err.textContent = "Add their email."; f.email.setAttribute("aria-invalid", "true"); f.email.focus(); return; }
  f.email.removeAttribute("aria-invalid"); err.textContent = "";
  btn.setAttribute("aria-busy", "true"); btn.disabled = true;
  const { data, error } = await db.rpc("admin_access_add", { p_email: email, p_role: f.role.value });
  btn.removeAttribute("aria-busy"); btn.disabled = false;
  if (error) { err.textContent = error.message; return; }
  if (data.status === "active") { toast(`${email} already has an account: they can sign in at fareledger.com.au/admin now.`); render(); return; }
  await sendInvite(email, btn);
});



// ---------- help requests (full access only) ----------
// Driver details are shown only from a message that driver sent, as the Privacy Policy promises.
// Opening one is recorded in the database (admin_card_views) and listed on the card.
const KIND_LABEL = { question: "Question", problem: "Problem", idea: "Idea" };
const whenAt = (t) => new Date(t).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short" });
async function renderHelp(id, messageId) {
  const { data, error } = messageId ? await db.rpc("admin_help_open", { p_message_id: messageId }) : await db.rpc("admin_help_list");
  if (id !== renderId) return;
  $("#view").innerHTML = error ? errorBox("Help", error) : messageId ? helpCard(data) : helpList(data || []);
}
function helpList(rows) {
  const waiting = rows.filter((r) => r.waiting).length;
  const rated = rows.filter((r) => r.rating), helped = rated.filter((r) => r.rating === "helpful").length;
  if (!rows.length) return `<section class="section panel"><h2>No messages yet</h2><p class="section-note">When a driver sends a question, problem or idea from Help in the app, it shows here and you can reply.</p></section>`;
  return `
  <section class="section">
    <div class="section-head"><h2>${waiting ? `${n(waiting)} waiting for a reply` : "All answered"}</h2><span class="section-note">${rated.length ? `Feedback so far: ${n(helped)} of ${n(rated.length)} said it helped.` : "Your reply shows in Help in the driver's app."}</span></div>
    <table class="help-list people"><thead><tr><th>Sent</th><th>Type</th><th>From</th><th>Message</th><th>Status</th></tr></thead><tbody>
    ${rows.map((r) => `<tr>
      <td data-label="Sent">${esc(whenAt(r.created_at))}</td>
      <td data-label="Type"><span class="kind">${KIND_LABEL[r.kind] || esc(r.kind)}</span></td>
      <td data-label="From">${esc(r.first_name || "A driver")}</td>
      <td data-label="Message"><a href="?tab=help&m=${esc(r.id)}" data-message="${esc(r.id)}"><span class="help-text">${esc(r.message)}</span>${r.has_screenshot ? ` <span class="muted">(screenshot)</span>` : ""}</a></td>
      <td data-label="Status">${r.waiting ? (r.replies ? "<strong>They wrote back</strong>" : "<strong>Waiting</strong>") : "Answered"}${r.rating ? `<span class="sub">${r.rating === "helpful" ? "Helped" : "Didn't help"}</span>` : ""}</td></tr>`).join("")}
    </tbody></table>
  </section>`;
}
function helpCard(d) {
  const m = d.message, p = d.driver, info = m.app_info || {}, r = p.records || {};
  const name = [p.first_name, p.last_name].filter(Boolean).join(" ") || "Name not given";
  const apps = Array.isArray(p.platforms) && p.platforms.length ? p.platforms.join(" and ") : "Not given";
  const row = (k, v) => `<tr><td>${k}</td><td>${v}</td></tr>`;
  return `
  <a class="back-link" href="?tab=help" data-tab="help">Back to all messages</a>
  <div class="help-card">
    <div>
      <section class="section panel">
        <div class="section-head"><h2>${KIND_LABEL[m.kind] || "Message"} from ${esc(p.first_name || "a driver")}</h2><span class="section-note">${esc(whenAt(m.created_at))}</span></div>
        <p class="help-message">${esc(m.message)}</p>
        ${m.screenshot_path ? `<p><button type="button" class="btn" data-shot="${esc(m.screenshot_path)}">Open the screenshot</button></p>` : ""}
        <p class="section-note">Sent from FareLedger ${esc(info.version || "(version not known)")} on ${esc(info.platform === "ios" ? "iPhone" : info.platform === "android" ? "Android" : info.platform === "web" ? "the web" : info.platform || "an unknown device")}${info.os ? ` ${esc(info.os)}` : ""}.</p>
      </section>
      ${d.conversation.length ? `<section class="section panel"><h2>Conversation</h2>
        <ol class="convo">${d.conversation.map((c) => `<li class="${c.from_driver ? "from-driver" : "from-us"}"><span class="convo-who">${c.from_driver ? esc(p.first_name || "The driver") : "FareLedger"}, ${esc(whenAt(c.created_at))}</span><p class="help-message">${esc(c.body)}</p></li>`).join("")}</ol>
      </section>` : ""}
      ${m.rating ? `<section class="section panel"><h2>Their feedback</h2><p>${m.rating === "helpful" ? "It helped." : "It didn't help."}${m.rating_comment ? ` They said: “${esc(m.rating_comment)}”` : ""}</p><p class="section-note">${esc(whenAt(m.rated_at))}</p></section>` : ""}
      <section class="section panel">
        <h2>Reply</h2>
        <form id="reply-form" class="stack-form" data-id="${esc(m.id)}" novalidate>
          <label class="field"><span>Your reply</span><textarea name="reply" maxlength="5000" required></textarea></label>
          <p class="form-error" id="reply-error" role="alert"></p>
          <div><button type="submit" class="btn btn-primary" id="reply-save">Send reply</button></div>
        </form>
        <p class="privacy-note">The driver gets an email from support@fareledger.com.au saying there’s a reply, and reads it in Help in the app, where they can write back. Keep to general information, not tax advice.</p>
      </section>
      ${d.thread.length ? `<section class="section panel"><h2>Their other messages</h2><table><tbody>${d.thread.map((t) => `<tr><td>${esc(whenAt(t.created_at))}</td><td><a href="?tab=help&m=${esc(t.id)}" data-message="${esc(t.id)}">${esc(t.message)}</a></td><td>${t.replied_at ? "Answered" : "Waiting"}</td></tr>`).join("")}</tbody></table></section>` : ""}
    </div>
    <div>
      <section class="section panel">
        <h2>${esc(name)}</h2>
        <table class="details"><tbody>
          ${row("Email", `<a href="mailto:${esc(p.email || "")}">${esc(p.email || "")}</a>`)}
          ${row("State", esc(p.state || "Not given"))}
          ${row("Drives for", esc(apps))}
          ${row("Signs in with", esc({ email: "Email and password", google: "Google", apple: "Apple" }[p.sign_in] || p.sign_in))}
          ${row("Joined", esc(new Date(p.joined).toLocaleDateString("en-AU", { dateStyle: "medium" })))}
          ${row("Last sign-in", p.last_sign_in_at ? esc(whenAt(p.last_sign_in_at)) : "Never")}
          ${row("Plan", esc(p.plan ? p.plan.replace(/_/g, " ") : "Subscriptions start with 1.0.0"))}
          ${row("Terms agreed", esc(p.terms_version || "Not yet"))}
          ${row("Records", `${n(r.statements)} statements, ${n(r.expenses)} expenses, ${n(r.trips)} trips, ${n(r.odometer)} odometer readings`)}
        </tbody></table>
      </section>
      <section class="section panel">
        <h2>Who opened this card</h2>
        <p class="privacy-note">Each time is recorded, as drivers' details may only be looked at to answer their message.</p>
        <table><tbody>${d.views.map((v) => `<tr><td>${esc(v.who)}</td><td>${esc(whenAt(v.at))}</td></tr>`).join("")}</tbody></table>
      </section>
    </div>
  </div>`;
}
async function sendReply(f) {
  const err = $("#reply-error"), btn = $("#reply-save"), text = f.reply.value.trim();
  err.textContent = "";
  if (!text) { err.textContent = "Type a reply first."; f.reply.focus(); return; }
  btn.setAttribute("aria-busy", "true"); btn.disabled = true;
  const { error } = await db.rpc("admin_help_reply", { p_message_id: f.dataset.id, p_reply: text });
  btn.removeAttribute("aria-busy"); btn.disabled = false;
  if (error) { err.textContent = error.message; return; }
  toast("Reply sent. The driver gets an email and reads it in Help."); render();
}

// ---------- account (everyone with access) ----------
const PASSWORD_RULES = "At least 10 characters, with a capital letter, a small letter and a number.";
const passwordOk = (pw) => pw.length >= 10 && /[a-z]/.test(pw) && /[A-Z]/.test(pw) && /\d/.test(pw);
let waitingForCode = false;
function accountView() {
  const welcome = new URLSearchParams(location.search).get("welcome");
  const look = JSON.parse(localStorage.getItem("fareledger-admin-look") || "{}");
  const radio = (name, value, label, current) => `<label><input type="radio" name="${name}" value="${value}"${value === current ? " checked" : ""} /> ${label}</label>`;
  return `
  ${welcome ? `<div class="notice" role="status"><p><strong>Welcome to the dashboard.</strong> Set a password below if you'd like to log in without an email link. You can skip it: the email link always works.</p></div>` : ""}
  <section class="section panel">
    <h2>Your details</h2>
    <table class="details"><tbody>
      <tr><td>Email</td><td>${esc(me.email)}</td></tr>
      <tr><td>Access</td><td>${role === "owner" ? "Full access: the figures, the books and who has access" : "View only: the figures and the books"}</td></tr>
      <tr><td>Last sign-in</td><td>${me.last_sign_in_at ? esc(new Date(me.last_sign_in_at).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short" })) : "Now"}</td></tr>
    </tbody></table>
  </section>
  <section class="section panel">
    <div class="section-head"><h2>Password</h2><span class="section-note">Optional. Without one, log in with an email link.</span></div>
    <form id="password-form" class="stack-form" novalidate>
      <input type="text" name="username" value="${esc(me.email)}" autocomplete="username" hidden />
      <label class="field"><span>New password</span><input type="password" name="password" autocomplete="new-password" required aria-describedby="pw-rules" /></label>
      <label class="field"><span>Type it again</span><input type="password" name="again" autocomplete="new-password" required /></label>
      <p class="hint muted" id="pw-rules">${PASSWORD_RULES}</p>
      <label class="field" id="code-field" hidden><span>Code from your email</span><input type="text" name="code" inputmode="numeric" autocomplete="one-time-code" /></label>
      <p class="form-error" id="password-error" role="alert"></p>
      <div><button type="submit" class="btn btn-primary" id="password-save">Save password</button></div>
    </form>
  </section>
  <section class="section panel">
    <div class="section-head"><h2>Preferences</h2><span class="section-note">Changes show straight away and follow you to other computers.</span></div>
    <form id="prefs-form" class="stack-form" novalidate>
      <fieldset class="seg seg-wrap"><legend class="field-legend">Appearance</legend>
        ${radio("theme", "auto", "Match my device", look.theme || "auto")}${radio("theme", "light", "Light", look.theme)}${radio("theme", "dark", "Dark", look.theme)}
      </fieldset>
      <fieldset class="seg seg-wrap"><legend class="field-legend">Text size</legend>
        ${radio("text", "standard", "Standard", look.text || "standard")}${radio("text", "large", "Larger", look.text)}
      </fieldset>
      ${role === "owner" ? `<fieldset class="check-field"><legend class="field-legend">Emails</legend>
        <label class="check"><input type="checkbox" name="notify_help"${me.user_metadata?.admin_notify_help === false ? "" : " checked"} /> Email me when a driver sends a help message</label>
      </fieldset>
      <p class="privacy-note">Sent to ${esc(me.email)}. It says what kind of message arrived and links to it here, without the driver's name or words.</p>` : ""}
    </form>
  </section>
  <section class="section panel">
    <h2>Signed-in devices</h2>
    <p class="section-note">Lost a phone or used a shared computer? This logs you out everywhere, including here.</p>
    <div><button type="button" class="btn btn-danger" id="signout-all">Log out on every device</button></div>
  </section>`;
}
async function savePassword(f) {
  const err = $("#password-error"), btn = $("#password-save"), pw = f.password.value;
  err.textContent = ""; err.classList.remove("is-note");
  if (!passwordOk(pw)) { err.textContent = PASSWORD_RULES; f.password.setAttribute("aria-invalid", "true"); f.password.focus(); return; }
  f.password.removeAttribute("aria-invalid");
  if (pw !== f.again.value) { err.textContent = "The two passwords don't match."; f.again.setAttribute("aria-invalid", "true"); f.again.focus(); return; }
  f.again.removeAttribute("aria-invalid");
  if (waitingForCode && !f.code.value.trim()) { err.textContent = "Add the code from your email."; f.code.focus(); return; }
  btn.setAttribute("aria-busy", "true"); btn.disabled = true;
  try {
    const { error } = await db.auth.updateUser(waitingForCode ? { password: pw, nonce: f.code.value.trim() } : { password: pw });
    if (error && (error.code === "reauthentication_needed" || /reauthenticat/i.test(error.message))) {
      // For safety, changing a password after a day signed in needs a code sent to the email.
      const again = await db.auth.reauthenticate();
      if (again.error) throw again.error;
      waitingForCode = true; $("#code-field").hidden = false; f.code.focus();
      err.classList.add("is-note");
      err.textContent = "To keep your account safe, we emailed you a code. Type it above, then save again.";
      return;
    }
    if (error) {
      if (error.code === "same_password") throw new Error("That's already your password.");
      if (error.code === "reauthentication_not_valid") throw new Error("That code isn't right, or it has run out. Check the newest email.");
      throw error;
    }
    waitingForCode = false; f.reset(); $("#code-field").hidden = true;
    toast("Password saved. Next time you can log in with it.");
  } catch (e) {
    err.classList.remove("is-note"); err.textContent = e.message || String(e);
  } finally {
    btn.removeAttribute("aria-busy"); btn.disabled = false;
  }
}
// Preferences save as soon as one is chosen: shown at once, then stored in the account.
async function savePrefs(f) {
  const theme = f.theme.value, text = f.text.value;
  applyLook(theme, text);
  const prefs = { admin_theme: theme, admin_text: text };
  if (f.notify_help) prefs.admin_notify_help = f.notify_help.checked;
  const { data, error } = await db.auth.updateUser({ data: prefs });
  if (error) { toast(`Shown here, but not saved to your account: ${error.message}`); return; }
  me = data.user; toast("Saved");
}
document.addEventListener("change", (e) => { if (e.target.form?.id === "prefs-form") savePrefs(e.target.form); });
document.addEventListener("submit", (e) => {
  if (e.target.id === "reply-form") { e.preventDefault(); sendReply(e.target); }
  if (e.target.id === "password-form") { e.preventDefault(); savePassword(e.target); }
});
document.addEventListener("click", async (e) => {
  if (e.target.id !== "signout-all") return;
  if (!confirm("Log out on every device, including this one?")) return;
  await db.auth.signOut({ scope: "global" }); location.replace("./");
});

// ---------- render ----------
let renderId = 0;
async function render() {
  const state = readUrl(), id = ++renderId;
  const from = iso(state.period.from), to = iso(state.period.to);
  document.querySelectorAll(".tabs a").forEach((a) => {
    a.href = `?${new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(location.search)), tab: a.dataset.tab })}`;
    a.toggleAttribute("aria-current", a.dataset.tab === state.tab);
    if (a.dataset.tab === state.tab) a.setAttribute("aria-current", "page");
  });
  $("#title").textContent = TABS[state.tab];
  document.title = `${TABS[state.tab]}: FareLedger business dashboard`;
  const pick = $("#period-pick");
  pick.innerHTML = periods().map((p) => `<option value="${p.id}"${p.id === state.period.id ? " selected" : ""}>${esc(p.name)}</option>`).join("");
  const noPeriod = state.tab === "access" || state.tab === "account" || state.tab === "help";
  $("#period").hidden = noPeriod;
  $("#period-line").hidden = noPeriod;
  $("#custom").hidden = state.period.id !== "custom" || noPeriod;
  if (state.tab === "account") $("#account-link").setAttribute("aria-current", "page"); else $("#account-link").removeAttribute("aria-current");
  if (state.period.id === "custom") { $("#from").value = from; $("#to").value = to; }
  $("#period-line").textContent = `${dateLabel(from)} to ${dateLabel(to)}`;

  const view = $("#view");
  view.innerHTML = state.tab === "exports" ? exportsView(state) : loadingView();
  if (state.tab === "exports") return;
  if (state.tab === "access") { renderAccess(id); return; }
  if (state.tab === "help") { renderHelp(id, state.message); return; }
  if (state.tab === "account") { view.innerHTML = accountView(); return; }
  try {
    let html;
    if (state.tab === "money") {
      const fy = fyStart(state.period.to);
      const [entries, fyEntries] = await Promise.all([load("books", from, to), load("books", iso(fy), iso(new Date(fy.getFullYear() + 1, 5, 30)))]);
      html = moneyView(entries, fyEntries, fy, state);
    } else {
      const [o, entries] = await Promise.all([load("overview", from, to), state.tab === "overview" ? load("books", from, to) : []]);
      html = state.tab === "overview" ? overviewView(o, entries) : state.tab === "drivers" ? driversView(o) : usageView(o);
    }
    if (id === renderId) view.innerHTML = html;
  } catch (e) {
    if (id === renderId) view.innerHTML = errorBox(TABS[state.tab], e);
  }
}

// ---------- events ----------
$("#period-pick").addEventListener("change", (e) => {
  if (e.target.value === "custom") { $("#custom").hidden = false; $("#from").focus(); return; }
  go({ p: e.target.value, from: "", to: "" });
});
$("#period").addEventListener("submit", (e) => {
  e.preventDefault();
  const from = $("#from").value, to = $("#to").value;
  if (!from || !to || from > to) { toast("Choose a start date before the end date."); return; }
  go({ p: "custom", from, to });
});
document.addEventListener("click", async (e) => {
  const t = e.target.closest("a[data-message], [data-shot], a[data-tab], [data-retry], [data-export], [data-edit], [data-receipt], [data-add], #add-entry, [data-signout], [data-resend], [data-remove]");
  if (!t) return;
  if (t.matches("a[data-message]")) { e.preventDefault(); go({ m: t.dataset.message }); return; }
  if (t.matches("[data-shot]")) {
    const { data, error } = await db.storage.from("evidence").createSignedUrl(t.dataset.shot, 300);
    if (error) toast(`Couldn't open it: ${error.message}`); else window.open(data.signedUrl, "_blank", "noopener");
    return;
  }
  if (t.matches("a[data-tab]")) { e.preventDefault(); go({ tab: t.dataset.tab, q: "", kind: "", welcome: "", m: "" }); }
  else if (t.matches("[data-retry]")) { cache.clear(); render(); }
  else if (t.matches("[data-resend]")) sendInvite(t.dataset.resend, t);
  else if (t.matches("[data-remove]")) removeAccess(t.dataset.remove, t);
  else if (t.matches("[data-signout]")) { await db.auth.signOut(); location.replace("./"); }
  else if (t.matches("[data-add], #add-entry")) openEntry(null);
  else if (t.matches("[data-edit]")) {
    const s = readUrl(); const list = await load("books", iso(s.period.from), iso(s.period.to));
    openEntry(list.find((x) => x.id === t.dataset.edit));
  } else if (t.matches("[data-receipt]")) {
    const { data, error } = await db.storage.from("business-docs").createSignedUrl(t.dataset.receipt, 300);
    if (error) toast(`Couldn't open it: ${error.message}`); else window.open(data.signedUrl, "_blank", "noopener");
  } else if (t.matches("[data-export]")) {
    t.setAttribute("aria-busy", "true"); t.disabled = true;
    try { await runExport(t.dataset.export, readUrl()); } catch (err) { toast(`Not downloaded: ${err.message || err}`); }
    finally { t.removeAttribute("aria-busy"); t.disabled = false; }
  }
});
let searchTimer;
document.addEventListener("input", (e) => {
  if (e.target.id === "books-search") { clearTimeout(searchTimer); const v = e.target.value; searchTimer = setTimeout(() => { go({ q: v }, true); setTimeout(() => { const s = $("#books-search"); if (s) { s.focus(); s.setSelectionRange(v.length, v.length); } }, 0); }, 300); }
});
document.addEventListener("change", (e) => { if (e.target.id === "books-kind") go({ kind: e.target.value }, true); });
$("#entry-form").addEventListener("change", (e) => {
  const f = e.currentTarget;
  if (e.target.name === "kind") fillCategories(e.target.value);
  if (e.target.name === "amount" && !f.gst.value && f.currency.value === "AUD" && f.kind.value === "expense") {
    // A suggestion only: one eleventh of a GST-inclusive Australian price.
    const c = toCents(f.amount.value); if (c && !Number.isNaN(c)) f.gst.placeholder = `${dollars(Math.round(c / 11))} if it has GST`;
  }
});
$("#entry-form").addEventListener("submit", saveEntry);
$("#entry-cancel").addEventListener("click", () => $("#entry-dialog").close());
window.addEventListener("popstate", render);

// ---------- sign-in ----------
// A sign-in link by email (no password needed) or a password. The page never creates accounts
// (they come from an invite in the Access tab), and access itself is decided by
// the database (owner_roles, admin_invites), so signing in alone opens nothing.
let usePassword = false;
const here = () => location.origin + location.pathname;
function signinMode(pw) {
  usePassword = pw;
  $("#password-field").hidden = !pw;
  $("#signin-form").password.required = pw;
  $("#signin-go").textContent = pw ? "Log in" : "Email me a sign-in link";
  $("#signin-mode").textContent = pw ? "Email me a link instead" : "Use a password instead";
  $("#signin-error").textContent = "";
}
$("#signin-mode").addEventListener("click", () => { signinMode(!usePassword); (usePassword ? $("#signin-form").password : $("#signin-form").email).focus(); });
$("#sent-back").addEventListener("click", () => { $("#signin-sent").hidden = true; $("#signin-form").hidden = false; $("#signin-form").email.focus(); });
$("#signin-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target, err = $("#signin-error"), btn = $("#signin-go"), email = f.email.value.trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { err.textContent = "Add your email."; f.email.setAttribute("aria-invalid", "true"); f.email.focus(); return; }
  f.email.removeAttribute("aria-invalid");
  if (usePassword && !f.password.value) { err.textContent = "Add your password."; f.password.focus(); return; }
  btn.setAttribute("aria-busy", "true"); btn.disabled = true; err.textContent = "";
  const { error } = usePassword
    ? await db.auth.signInWithPassword({ email, password: f.password.value })
    : await db.auth.signInWithOtp({ email, options: { emailRedirectTo: here(), shouldCreateUser: false } });
  btn.removeAttribute("aria-busy"); btn.disabled = false;
  // The page never says whether an email has an account, so it can't be used to find out who does.
  if (error && (usePassword || /rate|seconds/i.test(error.message))) {
    err.textContent = error.message === "Invalid login credentials" ? "That email and password don't match."
      : /rate|seconds/i.test(error.message) ? "A link was just sent. Wait a minute, then try again." : error.message;
    return;
  }
  if (usePassword) { start(); return; }
  $("#sent-to").textContent = email; f.hidden = true; $("#signin-sent").hidden = false;
});
db.auth.onAuthStateChange((event) => { if (event === "SIGNED_IN" && $("#app").hidden) start(); });

async function start() {
  const { data: { session } } = await db.auth.getSession();
  for (const id of ["signin", "denied", "app"]) $(`#${id}`).hidden = true;
  if (!session) { $("#signin").hidden = false; return; }
  const { data, error } = await db.rpc("owner_role");
  role = error ? null : data;
  if (!role) { $("#denied").hidden = false; return; }
  me = session.user;
  if (me.user_metadata?.admin_theme || me.user_metadata?.admin_text) applyLook(me.user_metadata.admin_theme, me.user_metadata.admin_text);
  if (location.hash.includes("access_token")) history.replaceState(null, "", location.pathname + location.search);
  if (arrivedBy === "invite" && !sessionStorage.getItem("welcomed")) {
    sessionStorage.setItem("welcomed", "1");
    history.replaceState(null, "", "?tab=account&welcome=1");
  }
  document.querySelector('.tabs a[data-tab="access"]').hidden = role !== "owner";
  document.querySelector('.tabs a[data-tab="help"]').hidden = role !== "owner";
  $("#app").hidden = false;
  render();
}
start();
