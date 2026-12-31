const el = (id) => document.getElementById(id);
const num = (n) => n?.toLocaleString("en-US") ?? "—";
const stamp = (v) => (v ? new Date(v).toLocaleString("ja-JP") : "—");
async function get(path) {
  const res = await fetch(path, { headers: { "X-R3-Studio": "1" } });
  if (!res.ok) throw Error("取得できませんでした。再試行してください。");
  return res.json();
}
function table(id, fields, rows) {
  const root = el(id);
  if (!rows.length) {
    root.textContent = "該当なし";
    return;
  }
  const t = document.createElement("table");
  const header = t.createTHead().insertRow();
  for (const field of fields) {
    const th = document.createElement("th");
    th.textContent = field;
    header.append(th);
  }
  const body = t.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    for (const cell of row) tr.insertCell().textContent = cell ?? "—";
  }
  root.replaceChildren(t);
}
let previous = null;
const enabled = () => window.Notification && Notification.permission === "granted";
el("notify").hidden = !!enabled() || !window.Notification;
el("notify").onclick = async () => {
  await Notification.requestPermission();
  if (enabled()) el("notify").hidden = true;
  else el("notify").textContent = "通知の許可が必要です";
};
async function live() {
  try {
    const { agents, alerts, sample } = await get("/live");
    el("health").textContent =
      sample && Date.now() - sample * 1000 < 30000
        ? "● 記録中  " + stamp(sample * 1000)
        : "記録待ち・遅延";
    table(
      "agents",
      ["スレッド", "ハーネス", "状態", "開始"],
      agents.map(([name, h, s, t]) => [name, h, s, stamp(t)]),
    );
    table(
      "alerts",
      ["スレッド", "状態", "開始"],
      alerts.map(([, name, s, t]) => [name, s, stamp(t)]),
    );
    if (previous && enabled())
      for (const [id, , s] of alerts) {
        if (!previous.has(id + s)) {
          const notice = new Notification("R3Code Studio", { body: s, tag: id });
          notice.onclick = () => window.focus();
        }
      }
    previous = new Set(alerts.map(([id, , s]) => id + s));
  } catch {
    el("health").textContent = "接続できません・表示は前回取得分";
  }
  setTimeout(live, 5000);
}
let request = 0;
async function historyView() {
  const gen = ++request;
  el("history").textContent = "読込中…";
  try {
    const rows = await get("/history?q=" + encodeURIComponent(el("thread").value));
    if (gen === request)
      table(
        "history",
        ["観測時刻", "使用量", "上限", "キャッシュ", "会話 Est.", "ツール Est."],
        rows.map(([s, ...rest]) => [stamp(s), ...rest.map(num)]),
      );
  } catch (e) {
    if (gen === request) el("history").textContent = e.message;
  }
}
async function refresh() {
  el("refresh").disabled = true;
  try {
    const { threads, groups } = await get("/totals");
    const heads = ["ターン", "入力", "出力", "キャッシュ", "推定 tok/s", "推定 USD"];
    const metrics = (r) => [
      num(r.turns),
      ...["inputTokens", "outputTokens", "cachedInputTokens"].map((k) =>
        r[k] == null ? "—" : num(r[k]) + " (" + r[k + "Count"] + ")",
      ),
      r.seconds ? (r.generated / r.seconds).toFixed(1) : "—",
      r.priced ? "$" + r.usd.toFixed(3) + " (" + r.priced + ")" : "—",
    ];
    const sum = {};
    for (const [, , row] of groups)
      for (const [k, v] of Object.entries(row)) sum[k] = (sum[k] ?? 0) + v;
    el("summary").textContent =
      threads.length +
      " スレッド · 料金の算出対象外 " +
      ((sum.turns ?? 0) - (sum.priced ?? 0)) +
      " ターン";
    table(
      "groups",
      ["ハーネス", "モデル", ...heads],
      [
        ["合計", "", ...metrics(sum)],
        ...groups.map(([driver, m, r]) => [driver, m, ...metrics(r)]),
      ],
    );
    table(
      "threads",
      ["スレッド", ...heads],
      threads.map(([, name, r]) => [name, ...metrics(r)]),
    );
    const sel = el("thread"),
      selected = sel.value || new URLSearchParams(location.search).get("thread");
    sel.replaceChildren(
      ...threads.map(([id, title]) => new Option(title, id, false, id === selected)),
    );
    await historyView();
  } catch (e) {
    el("summary").textContent = e.message;
  } finally {
    el("refresh").disabled = false;
  }
}
document.querySelector("form").onsubmit = async (e) => {
  e.preventDefault();
  const btn = e.target.querySelector("button");
  btn.disabled = true;
  el("results").textContent = "検索中…";
  try {
    const rows = await get(
      "/search?q=" + encodeURIComponent(e.target.querySelector("input").value),
    );
    table(
      "results",
      ["スレッド", "種類", "時刻", "一致箇所（最大50件）"],
      rows.map(([n, k, t, v]) => [n, k, stamp(t), v]),
    );
  } catch (e) {
    el("results").textContent = e.message;
  } finally {
    btn.disabled = false;
  }
};
el("thread").onchange = el("reload").onclick = historyView;
el("refresh").onclick = refresh;
live();
refresh();

async function vibe() {
  try {
    const d = await get("/vibe");
    if (!d) el("vibe").textContent = "プランの利用枠を取得できません";
    else
      table(
        "vibe",
        ["プラン", "残り", "使用済み", "リセット", "従量課金"],
        [
          [
            d.plan,
            num(Math.max(0, 100 - d.used)) + "%",
            num(d.used) + "%",
            stamp(d.reset),
            d.payg == null ? "—" : d.payg ? "オン" : "オフ",
          ],
        ],
      );
  } catch {
    el("vibe").textContent = "取得できません";
  }
  setTimeout(vibe, 60000);
}
vibe();

async function security() {
  try {
    const { role, device, recent } = await get("/security");
    const form = document.querySelector("form");
    const search = role === "search";
    if (form.hidden || !search) {
      el("results").textContent = search ? "" : "この端末には検索権限がありません。";
    }
    form.hidden = !search;
    el("access").textContent = device + (search ? " · 統計と検索" : " · 統計のみ") + " · 直近20件";
    table(
      "recent",
      ["時刻", "操作", "HTTP"],
      recent.map(([t, route, status]) => [stamp(t * 1000), route, status]),
    );
  } catch {
    document.querySelector("form").hidden = true;
    el("results").textContent = "権限を確認できませんでした。";
    el("access").textContent = "アクセス履歴を取得できませんでした。";
    el("recent").replaceChildren();
  }
}
el("audit").onclick = security;
security();
