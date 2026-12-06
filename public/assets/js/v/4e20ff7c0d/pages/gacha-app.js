// @ts-check
// メイン機能「自治体ガチャ」の画面制御。トップページと /gacha/ で共用。
// 抽選ロジックは lib/gacha.js(純関数)、データ取得は providers 経由。

import { loadMunicipalities, findMunicipalityByCode } from "../lib/data.js";
import { filterByScope, drawMunicipality, scopeLabel, scopeFromParams, scopeToQuery, rouletteNames } from "../lib/gacha.js";
import { REGIONS, PREFECTURES, prefByName } from "../lib/regions.js";
import { renderTileMap } from "../lib/japan-map.js";
import { gachaControlState } from "../lib/gacha-ready.js";
import { muniNote } from "../lib/muni-notes.js";
import { getProvider, fetchStatus } from "../providers/index.js";
import { productsEmptyState } from "../lib/municipality-products.js";
import { readDesignation, excludeNotDesignated, notDesignatedState } from "../lib/designation.js";
import { toggleFavMunicipality, isFavMunicipality, pushGachaHistory } from "../lib/storage.js";
import { productCard, loadingEl } from "./product-card.js";
import { playGachaStart, playRattle, playLand } from "../lib/sound.js";
import { PRODUCT_FETCH_LIMIT, splitProducts, moreLabel } from "../lib/product-paging.js";
import { copyShareLink, shareUrl } from "../lib/share.js";
import { gachaTweet, xIntentUrl } from "../lib/share-text.js";
import { bindXShare } from "./x-share.js";

/** @typedef {import("../lib/types.js").Municipality} Municipality */
/** @typedef {import("../lib/types.js").GachaScope} GachaScope */
/** @typedef {import("../lib/types.js").Product} Product */

/** @param {string} sel @returns {HTMLElement} */
function must(sel) {
  const el = document.querySelector(sel);
  if (!(el instanceof HTMLElement)) throw new Error(`要素が見つかりません: ${sel}`);
  return el;
}

const els = {
  form: must("#scope-form"),
  typeRadios: /** @type {HTMLInputElement[]} */ ([...document.querySelectorAll('input[name="scope-type"]')]),
  regionWrap: must("#scope-region-wrap"),
  prefWrap: must("#scope-pref-wrap"),
  regionSelect: /** @type {HTMLSelectElement} */ (must("#scope-region")),
  prefSelect: /** @type {HTMLSelectElement} */ (must("#scope-pref")),
  chips: must("#scope-chips"),
  count: must("#scope-count"),
  loading: must("#scope-loading"),
  error: must("#scope-error"),
  retry: /** @type {HTMLButtonElement} */ (must("#scope-retry")),
  mapPreview: must("#scope-map"),
  run: /** @type {HTMLButtonElement} */ (must("#gacha-run")),
  stage: must("#gacha-stage"),
  slot: must("#gacha-slot"),
  status: must("#gacha-status"),
  confetti: must("#gacha-confetti"),
  result: must("#gacha-result"),
  resultScope: must("#result-scope"),
  resultPref: must("#result-pref"),
  resultMuni: must("#result-muni"),
  resultNote: must("#result-note"),
  resultGenres: must("#result-genres"),
  resultMap: must("#result-map"),
  btnAgain: /** @type {HTMLButtonElement} */ (must("#btn-again")),
  btnChange: /** @type {HTMLButtonElement} */ (must("#btn-change")),
  btnFav: /** @type {HTMLButtonElement} */ (must("#btn-fav-muni")),
  btnShare: /** @type {HTMLButtonElement} */ (must("#btn-share")),
  rakutenLink: /** @type {HTMLAnchorElement} */ (must("#result-rakuten-link")),
  products: must("#products"),
  productsTitle: must("#products-title-name"),
  prBadge: must("#pr-badge"),
  productsNote: must("#products-note"),
  productsGrid: must("#products-grid"),
  productsMore: /** @type {HTMLButtonElement} */ (must("#products-more-btn")),
  productsEmpty: must("#products-empty"),
  productsEmptyTitle: must("#products-empty-title"),
  productsEmptySub: must("#products-empty-sub"),
  productsEmptyAgain: /** @type {HTMLButtonElement} */ (must("#products-empty-again")),
  shareRoot: must("#gacha-share"),
  shareLink: /** @type {HTMLAnchorElement} */ (must("#gacha-share-x")),
  shareText: /** @type {HTMLTextAreaElement} */ (must("#gacha-share-text")),
  shareCopy: /** @type {HTMLButtonElement} */ (must("#gacha-share-copy")),
  shareCopied: must("#gacha-share-copied"),
  shareNote: must("#gacha-share-note"),
  shareDetails: /** @type {HTMLDetailsElement} */ (must("#gacha-share-details"))
};

/** Xで共有ウィジェット(投稿はユーザー本人がXの画面で確定する) */
const xShare = bindXShare({
  root: els.shareRoot, link: els.shareLink, textarea: els.shareText,
  copyBtn: els.shareCopy, copied: els.shareCopied, note: els.shareNote, details: els.shareDetails
});

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** @param {number} ms */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 減速カーブ(ms): 高速 → 中速 → 減速 → 最後の数候補。最終要素は停止側で扱うため未使用。 */
const SPIN_DELAYS = [52, 52, 52, 52, 52, 56, 62, 70, 80, 92, 106, 124, 146, 172, 205, 248, 305, 370];
/** カラカラSEを鳴らすtickの位置(全7回)。既存のSPIN_DELAYSの間隔に便乗するため、
 *  高速中は短い間隔・減速に合わせて自然に間隔が開く。アニメーション自体は不変更。 */
const RATTLE_AT = new Set([0, 3, 6, 9, 12, 14, 16]);

/** 回転中にマシン周囲へ小さな光を出す(reduced-motion時は呼ばれない) */
function spawnSparks() {
  clearSparks();
  for (let i = 0; i < 7; i++) {
    const sp = document.createElement("span");
    sp.className = "gm-spark";
    sp.style.left = `${16 + Math.random() * 68}%`;
    sp.style.top = `${4 + Math.random() * 46}%`;
    sp.style.animationDelay = `${(Math.random() * 0.9).toFixed(2)}s`;
    els.stage.append(sp);
  }
}
function clearSparks() {
  for (const sp of els.stage.querySelectorAll(".gm-spark")) sp.remove();
}
const PREF_NAME_BY_CODE = Object.fromEntries(PREFECTURES.map((p) => [p.code, p.name]));

/** @type {Municipality[]} */
let all = [];
/** @type {GachaScope} */
let scope = { type: "all" };
/** @type {Municipality | null} */
let current = null;
let spinning = false;
/** 自治体データの準備状態(HTML描画直後は "loading") @type {import("../lib/gacha-ready.js").GachaDataState} */
let dataState = "loading";
/** 現在の範囲に含まれる自治体数(操作可否の判定に使う) */
let poolSize = 0;
/** 取得中フラグ(再試行の連打で同時に複数走らせない) */
let loadingData = false;
/** この結果を生んだ範囲(演出中にUIで範囲を変えても結果表示とURLは一致させる) @type {GachaScope} */
let resultScopeState = { type: "all" };
/** 返礼品取得の世代トークン(連続ガチャ時に古い応答でUIを上書きしない) */
let loadSeq = 0;
let revealTimer = 0;
/** 追加表示待ちの返礼品(loadProductsで取得済み。ボタンは描画のみ行い再通信しない) @type {Product[]} */
let pendingRest = [];
let confettiTimer = 0;
let shareTimer = 0;
/** ふるさと納税の指定を受けていない自治体(抽選対象外)。生成HTMLの埋め込みデータを同期的に読む
 *  (通信しないので、自治体データの準備状態=dataState の流れは従来のまま) */
const designation = readDesignation();

// モジュールが評価された時点で【まずイベントを登録し】、そのあとにデータを取りに行く。
// 逆順(await の後で登録)にすると、取得中の押下がフォームのネイティブ送信になり
// ?scope-type=all へリロードされる(2026-09-10 の不具合)。
setupUi();
void loadData();

/** 同期セットアップ: 誤送信の封じ込み → 範囲UIの復元 → イベント登録。awaitを挟まない。 */
function setupUi() {
  // 最優先: submitのネイティブ送信を止める(データ取得の完了を待たない)
  els.form.addEventListener("submit", (e) => {
    e.preventDefault();
    void runGacha();
  });

  fillSelects();
  scope = scopeFromParams(new URLSearchParams(location.search));
  syncScopeUi();
  refreshControls();

  // 範囲UIのイベント
  for (const r of els.typeRadios) r.addEventListener("change", onScopeUiChange);
  els.regionSelect.addEventListener("change", onScopeUiChange);
  els.prefSelect.addEventListener("change", onScopeUiChange);
  els.chips.addEventListener("click", (e) => {
    const btn = e.target instanceof Element ? e.target.closest("button[data-region]") : null;
    if (!(btn instanceof HTMLButtonElement)) return;
    const slug = btn.dataset.region ?? "";
    scope = slug === "all" ? { type: "all" } : { type: "region", slug };
    syncScopeUi();
    updateCount();
  });

  els.productsMore.addEventListener("click", () => {
    if (pendingRest.length === 0) return;
    const frag = document.createDocumentFragment();
    for (const p of pendingRest) frag.append(productCard(p));
    els.productsGrid.append(frag);
    pendingRest = [];
    els.productsMore.hidden = true;
  });

  // 0件案内からの再ガチャは、既存の「同じ範囲でもう一回」導線をそのまま使う
  els.productsEmptyAgain.addEventListener("click", () => els.btnAgain.click());

  els.btnAgain.addEventListener("click", () => {
    if (current) { scope = resultScopeState; syncScopeUi(); updateCount(); } // ラベル通り「同じ範囲」を保証
    void runGacha();
  });
  els.btnChange.addEventListener("click", () => {
    els.result.hidden = true;
    els.products.hidden = true;
    els.stage.hidden = true;
    must("#gacha").scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    els.typeRadios[0]?.focus();
  });
  els.btnFav.addEventListener("click", () => {
    if (!current) return;
    const on = toggleFavMunicipality(current);
    paintFavButton(on);
  });
  els.btnShare.addEventListener("click", async () => {
    if (!current) return;
    const r = await copyShareLink(current, resultScopeState);
    els.shareCopied.textContent = r === "copied"
      ? "結果ページのリンクをコピーしました"
      : "コピーできませんでした。下の投稿文からURLを選択してコピーしてください。";
    clearTimeout(shareTimer);
    shareTimer = setTimeout(() => { els.shareCopied.textContent = ""; }, 4000);
  });

  // 読み込み失敗時の再試行(ページ全体のリロードは不要)
  els.retry.addEventListener("click", () => { void loadData(); });
}

/** 自治体データの取得。成否を dataState に反映し、UIの操作可否を必ず更新する。 */
async function loadData() {
  if (loadingData) return; // 再試行の連打による二重取得を防ぐ
  loadingData = true;
  setDataState("loading");
  try {
    const { municipalities } = await loadMunicipalities();
    // 抽選プール = 公式マスタ − 指定外。抽選ロジック自体(等確率)は変えない
    all = excludeNotDesignated(municipalities, designation.codes);
    setDataState("ready");
    updateCount();
  } catch (e) {
    console.error(e);
    all = [];
    setDataState("error");
    updateCount();
    return;
  } finally {
    loadingData = false;
  }
  await restoreFromShareLink();
}

/** 共有リンク(?code=)からの直接表示。失敗しても通常のガチャは使えるままにする。 */
async function restoreFromShareLink() {
  const params = new URLSearchParams(location.search);
  const code = params.get("code");
  if (!(code && /^\d{6}$/.test(code))) return;
  try {
    const m = await findMunicipalityByCode(code);
    if (!m) return;
    // 範囲つきの旧URL(?region= / ?prefecture=)はその範囲を尊重する。
    // 範囲情報が無い旧URLは【推測しない】(当選県を抽選範囲として断定しない)。
    const hasScope = Boolean(params.get("region") || params.get("prefecture"));
    resultScopeState = scope;
    await showResult(m, { animate: false, recordHistory: false, scopeKnown: hasScope });
  } catch (e) {
    console.error(e);
  }
}

/** @param {import("../lib/gacha-ready.js").GachaDataState} next */
function setDataState(next) {
  dataState = next;
  refreshControls();
}

function fillSelects() {
  for (const r of REGIONS) {
    const o = document.createElement("option");
    o.value = r.slug; o.textContent = r.name;
    els.regionSelect.append(o);
  }
  for (const p of PREFECTURES) {
    const o = document.createElement("option");
    o.value = p.slug; o.textContent = p.name;
    els.prefSelect.append(o);
  }
}

/** UI → scope */
function onScopeUiChange() {
  const t = els.typeRadios.find((r) => r.checked)?.value ?? "all";
  if (t === "region") scope = { type: "region", slug: els.regionSelect.value || "hokkaido" };
  else if (t === "prefecture") scope = { type: "prefecture", slug: els.prefSelect.value || "hokkaido" };
  else scope = { type: "all" };
  syncScopeUi();
  updateCount();
}

/** scope → UI */
function syncScopeUi() {
  for (const r of els.typeRadios) r.checked = r.value === scope.type;
  els.regionWrap.hidden = scope.type !== "region";
  els.prefWrap.hidden = scope.type !== "prefecture";
  // 都道府県を選んでいるときに地方ボタンが並んでいると紛らわしいので隠す(範囲・抽選には影響しない)
  els.chips.hidden = scope.type === "prefecture";
  if (scope.type === "region") els.regionSelect.value = scope.slug;
  if (scope.type === "prefecture") els.prefSelect.value = scope.slug;
  for (const b of els.chips.querySelectorAll("button")) {
    const active = (scope.type === "all" && b.dataset.region === "all") ||
      (scope.type === "region" && b.dataset.region === scope.slug);
    b.classList.toggle("is-active", active);
    b.setAttribute("aria-pressed", String(active));
  }
}

/** 抽選演出中は範囲変更UIをロックする(結果と表示範囲の不一致防止) @param {boolean} on */
function setScopeControlsDisabled(on) {
  for (const r of els.typeRadios) r.disabled = on;
  els.regionSelect.disabled = on;
  els.prefSelect.disabled = on;
  for (const b of els.chips.querySelectorAll("button")) b.disabled = on;
}

/**
 * 準備状態・演出中・対象件数から、操作可否と案内表示をまとめて反映する。
 * 判定そのものは lib/gacha-ready.js の純関数に集約(状態遷移を回帰テストで固定するため)。
 */
function refreshControls() {
  const ui = gachaControlState({ state: dataState, spinning, poolSize });
  setScopeControlsDisabled(ui.scopeDisabled);
  els.run.disabled = ui.runDisabled;
  els.btnAgain.disabled = ui.againDisabled;
  els.loading.hidden = !ui.loadingVisible;
  els.error.hidden = !ui.errorVisible;
}

function updateCount() {
  const pool = filterByScope(all, scope);
  poolSize = pool.length;
  els.count.textContent = dataState === "ready"
    ? `対象範囲: ${scopeLabel(scope)}(${pool.length}自治体)`
    : `対象範囲: ${scopeLabel(scope)}`;
  const active = new Set(pool.map((m) => prefByName(m.prefecture)?.code ?? ""));
  renderTileMap(els.mapPreview, { activeCodes: active, prefNames: PREF_NAME_BY_CODE });
  refreshControls();
}

async function runGacha() {
  // 準備前(読み込み中・失敗)と演出中は入口で止める。ネイティブ送信はsubmitハンドラ側で封じている。
  if (!gachaControlState({ state: dataState, spinning, poolSize }).canRun) return;
  const pool = filterByScope(all, scope);
  const winner = drawMunicipality(all, scope); // 演出前に当選を確定(等確率・ロジック変更なし)
  if (!winner) {
    els.count.textContent = "この範囲には対象の自治体がありません。範囲を変えてお試しください。";
    return;
  }
  spinning = true;
  playGachaStart(); // SE: 開始の「カチッ」(タイミング・演出は不変更、音のみ)
  resultScopeState = scope; // この時点の範囲で確定(以後の表示・履歴・URLはこれを使う)
  refreshControls(); // 連打防止 + 範囲変更ロック(spinning=true を反映)
  xShare.hide();     // 演出中に前回の結果の共有リンクを押せないようにする
  try {
    els.result.hidden = true;
    els.products.hidden = true;
    els.stage.hidden = false;
    els.stage.classList.remove("is-landed", "is-spinning");
    els.slot.classList.remove("is-landed", "is-holding", "is-spinning");
    els.status.textContent = "抽選中…";
    els.stage.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
    if (!reduceMotion && pool.length > 1) {
      await playRoulette(pool, winner);
    } else {
      // reduced-motion または候補1件: 演出なしで即決定表示(決定音のみ)
      els.slot.textContent = winner.municipality;
      playLand();
    }
    await showResult(winner, { animate: !reduceMotion, recordHistory: true });
  } finally {
    spinning = false;
    refreshControls();
  }
}

/**
 * 演出: 開始 → 高速切替 → 減速 → タメ → 当選自治体で停止。
 * 抽選は呼び出し前に完了しており、最終停止は必ず winner(rouletteNamesの末尾要素)。
 * @param {Municipality[]} pool @param {Municipality} winner
 */
async function playRoulette(pool, winner) {
  const names = rouletteNames(pool, winner, SPIN_DELAYS.length);
  // Phase 1: 開始 — ランプ点灯・マシン始動
  els.stage.classList.add("is-spinning");
  els.slot.classList.add("is-spinning");
  spawnSparks();
  els.slot.textContent = "抽選スタート!";
  await sleep(300);
  // Phase 2-3: 高速切替 → 減速(最後の1つ手前まで)
  for (let i = 0; i < names.length - 1; i++) {
    els.slot.textContent = names[i] ?? winner.municipality;
    if (RATTLE_AT.has(i)) playRattle(); // SE: 文字切替ごとではなく計7回のみ
    await sleep(SPIN_DELAYS[i] ?? 300);
  }
  // タメ: 止まりそうで止まらない
  els.slot.classList.add("is-holding");
  els.status.textContent = "そろそろ止まります…";
  await sleep(480);
  // Phase 4: 決定 — 必ず当選自治体で停止
  els.slot.classList.remove("is-holding", "is-spinning");
  els.stage.classList.remove("is-spinning");
  clearSparks();
  els.slot.textContent = names[names.length - 1] ?? winner.municipality;
  els.slot.classList.add("is-landed");
  els.stage.classList.add("is-landed");
  playLand(); // SE: 決定の「コトン+キラ」(1セットのみ)
  await sleep(640); // バウンス・カプセル排出・フラッシュを見せる
}

/**
 * @param {Municipality} m
 * @param {{animate:boolean, recordHistory:boolean, scopeKnown?:boolean}} opts
 *   scopeKnown=false: 抽選範囲が分からない共有URLから開いた場合。範囲を名乗らない。
 */
async function showResult(m, opts) {
  current = m;
  els.stage.hidden = true;
  els.stage.classList.remove("is-spinning", "is-landed");
  els.slot.classList.remove("is-spinning", "is-holding", "is-landed");
  clearSparks();
  els.result.hidden = false;
  els.result.classList.remove("is-reveal");
  if (opts.animate) {
    void els.result.offsetWidth; // アニメーション再トリガー用リフロー
    els.result.classList.add("is-reveal");
    clearTimeout(revealTimer);
    revealTimer = setTimeout(() => els.result.classList.remove("is-reveal"), 700);
  }
  els.resultScope.textContent = opts.scopeKnown === false
    ? "共有された結果"
    : `${scopeLabel(resultScopeState)}ガチャの結果`;
  els.resultPref.textContent = m.prefecture;
  els.resultMuni.textContent = m.municipality;
  els.status.textContent = `決定! 今回の運命の自治体は ${m.prefecture}${m.municipality} です`;
  // 指定外の自治体は抽選では出ない。ここへ来るのは共有リンク・お気に入り等の ?code= から開いた場合だけ。
  // リンク切れにはせず結果は表示し、寄附へ進む導線(楽天CTA・X共有)は出さずに案内する。
  const excluded = designation.codes.has(m.municipalityCode);
  els.resultNote.textContent = excluded
    ? "この自治体は現在、ふるさと納税の対象外です(総務大臣の指定を受けていません)。"
    : (muniNote(m.municipalityCode) ??
      `${m.prefecture}のまち、${m.municipality}。どんな返礼品と出会えるか、下のピックアップをのぞいてみてください。`);
  const prefCode = prefByName(m.prefecture)?.code ?? "";
  renderTileMap(els.resultMap, { activeCodes: new Set([prefCode]), prefNames: PREF_NAME_BY_CODE });
  paintFavButton(isFavMunicipality(m));

  // 結果カードの緑CTAは自治体名での楽天内検索(従来仕様・非アフィリエイト)。
  // 旧「楽天ふるさと納税でもっと見る」外部リンクは2026-08-18に削除(非正規アフィ導線のため)。
  // 追加の返礼品はサイト内ボタン(#products-more-btn)で取得済みデータを描画する。
  const searchUrl = `https://search.rakuten.co.jp/search/mall/${encodeURIComponent(`ふるさと納税 ${m.municipality}`)}/`;
  els.rakutenLink.href = searchUrl;
  setRakutenCtaHidden(excluded);

  // 履歴・URL(共有可能なディープリンク)
  if (opts.recordHistory) pushGachaHistory({ scopeLabel: scopeLabel(resultScopeState), municipality: m });
  const qs = scopeToQuery(resultScopeState);
  history.replaceState(null, "", `${location.pathname}?${qs ? qs + "&" : ""}code=${m.municipalityCode}`);

  if (excluded) xShare.hide();
  else updateXShare(m);

  if (opts.animate) burstConfetti();
  els.result.scrollIntoView({ behavior: opts.animate ? "smooth" : "auto", block: "start" });
  await loadProducts(m);
}

/**
 * 表示中の結果から、共有結果ページURLとXの投稿文を組み立てる。
 * 範囲は resultScopeState(この結果を生んだ範囲)を使うので、全国抽選なら「全国」のまま共有される。
 * 共有はおまけの導線なので、ここで失敗してもガチャ本体は止めない。
 * @param {Municipality} m
 */
function updateXShare(m) {
  try {
    const url = shareUrl(m, resultScopeState);
    const text = gachaTweet({
      scopeLabel: scopeLabel(resultScopeState),
      prefecture: m.prefecture,
      municipality: m.municipality,
      url
    });
    xShare.show({ text, intentUrl: xIntentUrl(text), shareUrl: url });
  } catch (e) {
    console.error(e);
    xShare.disable("共有リンクを作れませんでした。もう一度ガチャを回してお試しください。");
  }
}

/**
 * 結果カードの緑CTA(楽天ふるさと納税で見る)の表示切替。
 * 親の <p class="result-cta"> ごと隠し、余白だけが残らないようにする。
 * @param {boolean} hidden
 */
function setRakutenCtaHidden(hidden) {
  const wrap = els.rakutenLink.closest(".result-cta");
  if (wrap instanceof HTMLElement) wrap.hidden = hidden;
  else els.rakutenLink.hidden = hidden;
}

/** @param {boolean} on */
function paintFavButton(on) {
  els.btnFav.setAttribute("aria-pressed", String(on));
  els.btnFav.textContent = on ? "♥ お気に入り済み" : "♡ 自治体をお気に入り";
}

function burstConfetti() {
  els.confetti.replaceChildren();
  const colors = ["#F58220", "#FFC93C", "#2E7D4F", "#EF6351", "#7EC8E3"];
  for (let i = 0; i < 30; i++) {
    const s = document.createElement("span");
    s.className = "confetti";
    s.style.setProperty("--x", `${Math.random() * 100}%`);
    s.style.setProperty("--d", `${0.9 + Math.random() * 1.1}s`);
    s.style.setProperty("--r", `${Math.random() * 720 - 360}deg`);
    s.style.setProperty("--s", `${7 + Math.random() * 7}px`);
    s.style.background = colors[i % colors.length] ?? "#F58220";
    els.confetti.append(s);
  }
  clearTimeout(confettiTimer);
  confettiTimer = setTimeout(() => els.confetti.replaceChildren(), 2400);
}

/** @param {Municipality} m */
async function loadProducts(m) {
  const seq = ++loadSeq;
  els.products.hidden = false;
  els.productsTitle.textContent = m.municipality;
  els.productsGrid.setAttribute("aria-busy", "true");
  els.productsGrid.replaceChildren(loadingEl());
  pendingRest = [];
  els.productsMore.hidden = true;
  els.productsEmpty.hidden = true;
  if (designation.codes.has(m.municipalityCode)) {
    // 指定外: 楽天へは問い合わせず案内だけを出す(0件・取得エラーの案内とは文言を分ける)。
    // seq を進めてあるので、直前の自治体の取得結果が後から届いても上書きされない。
    showProductsNotice(notDesignatedState(designation.period));
    renderGenres([]);
    els.productsGrid.setAttribute("aria-busy", "false");
    return;
  }
  try {
    const [{ provider, mode }, status] = await Promise.all([getProvider(), fetchStatus()]);
    // 1回のAPI呼び出しで最大12件取得し、初期6件+「さらに◯件」はクライアント側で出し分ける(再通信なし)。
    // items と status(ok/empty/error)は同一requestの戻り値として一緒に受け取る。
    const result = await provider.searchByMunicipalityDetailed({
      municipality: m.municipality, prefecture: m.prefecture, municipalityCode: m.municipalityCode, limit: PRODUCT_FETCH_LIMIT
    });
    if (seq !== loadSeq) return; // すでに次のガチャが始まっている
    if (result.status !== "ok") {
      // 楽天正常0件("empty")と通信・上流エラー("error")はここで文言を分ける
      showProductsEmpty(result.status);
      renderGenres([]);
      return;
    }
    const products = result.items;
    const isMock = mode === "mock" || products.every((p) => p.isMock);
    els.prBadge.hidden = !(status.hasAffiliate && !isMock);
    els.productsNote.textContent = isMock
      ? "※現在はサンプル表示です(実在の商品ではありません)。実際の返礼品はリンク先の楽天ふるさと納税でご確認ください。"
      : status.hasAffiliate
        ? "※以下には広告(楽天アフィリエイトのリンク)を含みます。寄附額・内容は必ずリンク先でご確認ください。"
        : "※楽天市場の検索結果をもとに表示しています。寄附額・内容は必ずリンク先でご確認ください。";
    renderProducts(products, m);
    renderGenres(products);
  } catch (e) {
    console.error(e);
    if (seq !== loadSeq) return;
    showProductsEmpty("error");
  } finally {
    if (seq === loadSeq) els.productsGrid.setAttribute("aria-busy", "false");
  }
}

/**
 * 返礼品0件(楽天正常応答) / 取得エラーの案内を表示する。
 * 断定表現は使わず、既存の再ガチャ導線と /search/ CTA(同セクション内)へ進めるようにする。
 * @param {"empty"|"error"} status
 */
function showProductsEmpty(status) {
  showProductsNotice(productsEmptyState(status));
}

/**
 * 返礼品欄に案内(0件・取得エラー・指定外)を出し、商品・PR表示・追加表示を片付ける。
 * @param {{kind:string, title:string, sub:string}} st
 */
function showProductsNotice(st) {
  els.productsEmptyTitle.textContent = st.title;
  els.productsEmptySub.textContent = st.sub;
  els.productsEmpty.dataset.kind = st.kind;
  els.productsEmpty.hidden = false;
  els.productsNote.textContent = "";
  els.prBadge.hidden = true;
  els.productsGrid.replaceChildren();
  els.productsMore.hidden = true;
  pendingRest = [];
}

/** @param {Product[]} products @param {Municipality} m */
function renderProducts(products, m) {
  void m;
  if (products.length === 0) {
    showProductsEmpty("empty");
    return;
  }
  els.productsEmpty.hidden = true;
  const frag = document.createDocumentFragment();
  const { first, rest } = splitProducts(products);
  for (const p of first) frag.append(productCard(p));
  pendingRest = rest;
  els.productsMore.textContent = moreLabel(rest.length);
  els.productsMore.hidden = rest.length === 0;
  els.productsGrid.replaceChildren(frag);
}

/** @param {Product[]} products */
function renderGenres(products) {
  /** @type {string[]} */
  const genres = [];
  for (const p of products) {
    const g = guessGenre(p);
    if (g && !genres.includes(g)) genres.push(g);
    if (genres.length >= 3) break;
  }
  els.resultGenres.replaceChildren();
  for (const g of genres) {
    const li = document.createElement("li");
    li.textContent = g;
    els.resultGenres.append(li);
  }
  const wrap = els.resultGenres.parentElement;
  if (wrap instanceof HTMLElement) wrap.hidden = genres.length === 0;
}

const GENRE_RULES = /** @type {[string, RegExp][]} */ ([
  ["お肉", /肉|牛|豚|鶏|ハム|ソーセージ|ジビエ/],
  ["海鮮", /海鮮|魚|ほたて|ホタテ|いくら|うなぎ|えび|エビ|かに|カニ|鮭|サーモン|干物|しらす|明太/],
  ["お米", /米|ごはん|ご飯|パックライス/],
  ["果物", /果物|フルーツ|りんご|みかん|ぶどう|マスカット|桃|梨|いちご|苺|メロン|柑橘/],
  ["野菜", /野菜|トマト|じゃがいも|玉ねぎ|アスパラ/],
  ["スイーツ", /スイーツ|菓子|ケーキ|プリン|アイス|チョコ/],
  ["飲みもの", /ビール|酒|ワイン|焼酎|ジュース|水|コーヒー|お茶/],
  ["日用品・雑貨", /タオル|ティッシュ|トイレットペーパー|洗剤|日用品|雑貨|食器|包丁/],
  ["旅行・体験", /宿泊|旅行|チケット|利用券|体験|クーポン|食事券|ペア/]
]);

/** @param {Product} p @returns {string | null} */
function guessGenre(p) {
  for (const [label, re] of GENRE_RULES) if (re.test(p.title)) return label;
  return null;
}
