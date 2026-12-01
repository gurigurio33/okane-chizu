// 100株のおかね地図：検索と地図の表示
// 株価は見る人が入力したものを、このページの中だけで計算に使う（どこにも送らない・保存しない）。
"use strict";

const $ = (id) => document.getElementById(id);
let companies = [];
let current = null; // いま表示している会社

// ---------- 文字の整え方 ----------
// 全角→半角、カタカナ→ひらがな、大文字→小文字にそろえて、検索で見つけやすくする
function norm(s) {
  return (s || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60))
    .replace(/\s+/g, "");
}

// 本の gen.py の price_text と同じ書き方
function priceText(p100) {
  if (p100 >= 1000000) return "約" + Math.round(p100 / 10000).toLocaleString("ja-JP") + "万円";
  if (p100 >= 100000) return "約" + Math.round(p100 / 10000) + "万円";
  return "約" + (p100 / 10000).toFixed(1) + "万円";
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (ch) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

// ---------- 1画面目：検索 ----------
function search(q) {
  const n = norm(q);
  if (!n) return companies;
  if (/^\d+$/.test(n)) return companies.filter((c) => c.code.startsWith(n));
  return companies.filter((c) => [c.name, c.short, c.yomi].some((t) => norm(t).includes(n)));
}

const SHOW_MAX = 100; // 一覧に一度に出す数（全部だと4,000社近くになって重い）

// 何も入れていないときに出す、よく知られている会社の例（順位やおすすめではない）。
// 地図がまだない会社は出さない。
const FEATURED = ["7203", "7974", "9983", "8306", "9434", "8058", "9020", "3382", "4661", "9843"];

function itemHtml(c) {
  return `<li${c.ok ? "" : ' class="not-yet"'}><a href="#${c.code}"><span class="code">${c.code}</span>` +
    `<span class="name">${escapeHtml(c.short)}</span>` +
    `<span class="period">${escapeHtml(c.period)}</span></a></li>`;
}

function renderList() {
  const q = $("q").value;
  if (!norm(q)) {
    const list = FEATURED.map((code) => companies.find((c) => c.code === code)).filter((c) => c && c.ok);
    $("list-title").textContent = "よく知られている会社の例";
    $("list").innerHTML = list.map(itemHtml).join("");
    $("empty").hidden = $("more").hidden = true;
    return;
  }
  const hits = search(q);
  $("list-title").textContent = hits.length ? `${hits.length.toLocaleString("ja-JP")}社 見つかりました` : "";
  $("list").innerHTML = hits.slice(0, SHOW_MAX).map(itemHtml).join("");
  $("empty").hidden = hits.length > 0;
  const more = hits.length - SHOW_MAX;
  $("more").hidden = more <= 0;
  $("more").textContent = `ほかに ${more.toLocaleString("ja-JP")} 社あります。コードか会社名で しぼってください。`;
}

// 「さがす」ボタン・Enter：1社にしぼれたら（またはコードがぴったりなら）その地図へ
function submitSearch(e) {
  e.preventDefault();
  const q = norm($("q").value);
  if (!q) { $("q").focus(); return; }
  const hits = search($("q").value);
  const exact = hits.find((c) => norm(c.code) === q);
  if (exact) location.hash = exact.code;
  else if (hits.length === 1) location.hash = hits[0].code;
  else { $("q").blur(); $("list-title").scrollIntoView({ behavior: "smooth", block: "start" }); }
}

// ---------- 地図の画面 ----------
async function showMap(c) {
  current = c;
  $("m-name").textContent = c.name;
  $("m-meta").textContent = `銘柄コード ${c.code} ／ ${c.period}の決算`;
  $("m-note").textContent = c.note;
  setShare(c);
  // 出典の書き方は EDINET の利用規約（PDL1.0）の記載例にあわせる
  $("m-source").innerHTML = c.src.startsWith("EDINET")
    ? '出典：<a href="https://disclosure2.edinet-fsa.go.jp/" target="_blank" rel="noopener">EDINET閲覧（提出）サイト</a>、' +
      '<a href="https://www.digital.go.jp/resources/open_data/public_data_license_v1.0" target="_blank" rel="noopener">PDL1.0</a>。' +
      `${escapeHtml(c.src.replace(/^EDINET（金融庁）の/, ""))}をもとに、ぐりおが100株ぶんに直して作成（まるめています）。`
    : `出典：${escapeHtml(c.src)}。100株ぶんに直して、まるめています。`;
  // 優待：いつ・どこで確かめたか（変わることがあるので）
  const caution = "※優待は変わっている可能性があるため、株を買う前は、ご自身で会社の公式サイトなどで確認してください。";
  if (c.yutai_checked && c.yutai_source === "有報") {
    $("m-yutai").textContent =
      `優待は、有価証券報告書（${c.yutai_checked}提出）に書かれていた内容を、ぐりおが短くまとめたものです。${caution}`;
  } else if (c.yutai_checked) {
    const where = c.yutai_url
      ? `<a href="${escapeHtml(c.yutai_url)}" target="_blank" rel="noopener">会社のページ</a>で`
      : "";
    $("m-yutai").innerHTML = `優待は${escapeHtml(c.yutai_checked)}に${where}確かめたものです。${caution}`;
  } else {
    $("m-yutai").textContent = "優待はまだ調べていません。";
  }
  $("price").value = "";
  $("m-svg").innerHTML = '<p class="muted" style="padding:16px">地図を読みこんでいます…</p>';
  document.title = `${c.short}｜100株のおかね地図`;
  try {
    // no-cache：地図を作りなおしたとき、古い地図が出ないように（毎回「新しくなった？」だけ確かめる）
    const res = await fetch(`c/${c.code}.svg`, { cache: "no-cache" });
    if (!res.ok) throw new Error(res.status);
    const svg = await res.text();
    if (current !== c) return; // 読みこみ中に別の会社にかわった
    $("m-svg").innerHTML = svg;
  } catch (e) {
    $("m-svg").innerHTML = '<p class="muted" style="padding:16px">地図を読みこめませんでした。</p>';
  }
  updatePrice();
}

// シェア：Xの投稿画面を開くリンク（文とアドレスを入れておくだけ。Xに何かを送るのは見た人が投稿したとき）。
// 「買い」「おすすめ」などの言葉は入れない。
function pageUrl(c) {
  return `${location.origin}${location.pathname}#${c.code}`;
}

function setShare(c) {
  const text = c.sales_text
    ? `${c.short}を100株持つと、1年の売上は${c.sales_text}ぶん。お金の流れを町の地図にしました`
    : `${c.short}の100株のおかね地図`;
  const q = new URLSearchParams({ text, url: pageUrl(c), hashtags: "100株のおかね地図" });
  $("share-x").href = `https://x.com/intent/post?${q.toString()}`;
  $("share-copy").textContent = "アドレスをコピー";
}

async function copyUrl() {
  if (!current) return;
  try {
    await navigator.clipboard.writeText(pageUrl(current));
    $("share-copy").textContent = "コピーしました";
  } catch (e) {
    $("share-copy").textContent = "コピーできませんでした";
  }
  setTimeout(() => { $("share-copy").textContent = "アドレスをコピー"; }, 2000);
}

// 株価が入ったら、地図の上の行と下の段に「100株の値段」と「利回り」を足す
function updatePrice() {
  if (!current) return;
  const top = document.querySelector("#m-svg #top-line");
  const total = document.querySelector("#m-svg #total-line");
  const price = parseFloat($("price").value);
  const out = $("price-out");
  if (!(price > 0)) {
    if (top) top.textContent = "100株を持つと";
    if (total) total.textContent = current.total_text;
    out.textContent = "入れなくても地図は見られます。入れた株価はこのページの中だけで計算し、どこにも送りません。";
    return;
  }
  const p100 = price * 100;
  const yieldPct = (current.total / p100) * 100;
  if (top) top.textContent = `100株（${priceText(p100)}）で`;
  if (total) total.textContent = `${current.total_text}（約${yieldPct.toFixed(1)}%）`;
  out.innerHTML =
    `<span class="price-out-strong">100株の値段 ${priceText(p100)} ／ 利回り 約${yieldPct.toFixed(1)}%</span><br>` +
    "利回り＝1年に届くもの（配当＋優待）÷ 100株の値段。入れた株価はどこにも送りません。";
}

// ---------- 画面の切りかえ（URLの #7203 で直接開ける） ----------
function route() {
  const code = decodeURIComponent(location.hash.replace(/^#/, "")).trim();
  $("home").hidden = $("map").hidden = $("none").hidden = true;
  if (!code) {
    current = null;
    document.title = "100株のおかね地図";
    $("home").hidden = false;
    renderList();
    // パソコン（マウスがある画面）では、すぐ打てるように入力欄を選んでおく。
    // スマホではキーボードが急に出ると見にくいので、しない。
    if (window.matchMedia("(pointer: fine)").matches) $("q").focus();
    return;
  }
  const c = companies.find((x) => x.code === code);
  if (c && c.ok) {
    $("map").hidden = false;
    showMap(c);
  } else {
    current = null;
    document.title = "100株のおかね地図";
    $("none-code").textContent = c ? `${c.code} ${c.name}` : code;
    // 地図にできない理由（build.py が index.json に入れたもの）
    $("none-why").textContent = c
      ? (c.why ? `理由：${c.why}` : "")
      : "この銘柄コードの会社は、一覧に見つかりませんでした。コードをもう一度たしかめてください。";
    $("none").hidden = false;
  }
  window.scrollTo(0, 0);
}

async function start() {
  try {
    const res = await fetch("data/index.json", { cache: "no-cache" });
    companies = await res.json();
  } catch (e) {
    document.querySelector("main").innerHTML =
      '<p>会社の一覧を読みこめませんでした。ファイルを直接ダブルクリックで開いた場合は、「見る.bat」から開いてください。</p>';
    return;
  }
  $("q").addEventListener("input", renderList);
  $("search-form").addEventListener("submit", submitSearch);
  $("share-copy").addEventListener("click", copyUrl);
  $("price").addEventListener("input", updatePrice);
  window.addEventListener("hashchange", route);
  route();
}

start();
