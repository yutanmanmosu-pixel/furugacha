// @ts-check
// ふるさと納税の「総務大臣の指定」を受けていない市区町村の扱い(2026-12 追加)。
//
// 方針:
//  ・自治体マスタ(municipalities.json)は総務省の公式コード一覧のまま全件を保持する。
//    指定状況は scripts/data/designation.json(総務省の公表資料)で別管理する。
//  ・generate-pages.py が、必要なページ(ガチャ・自治体一覧・共有結果)のHTMLへ
//    <script type="application/json" id="designation-data"> として埋め込む。
//    追加の通信をしないので、「指定外データの到着前にガチャが回る」ような競合が起きず、
//    自治体データの読み込み・準備状態の流れ(gacha-ready.js)にも手を入れずに済む。
//  ・除外するのはガチャの抽選プールだけ。抽選ロジック(filterByScope / drawMunicipality /
//    rouletteNames)は変えない(等確率のまま)。
//  ・埋め込みが無い・壊れている場合は除外なしで続行する(ガチャ自体は止めない)。

/** @typedef {import("./types.js").Municipality} Municipality */
/**
 * @typedef {Object} Designation
 * @property {Set<string>} codes 指定を受けていない市区町村の自治体コード(6桁)
 * @property {string} period     指定の対象期間の表示用ラベル(例: "2026年10月1日〜2027年9月30日")
 */

/** 生成HTMLに埋め込むデータ要素のid(generate-pages.py と一致させる) */
export const DESIGNATION_ELEMENT_ID = "designation-data";

/**
 * 埋め込みJSONを解釈する。不正な値は捨てる(6桁の数字コードだけを採用)。
 * @param {string} text
 * @returns {Designation}
 */
export function parseDesignation(text) {
  const json = JSON.parse(text);
  const list = Array.isArray(json?.codes) ? json.codes : [];
  /** @type {Set<string>} */
  const codes = new Set();
  for (const c of list) if (typeof c === "string" && /^\d{6}$/.test(c)) codes.add(c);
  return { codes, period: typeof json?.period === "string" ? json.period : "" };
}

/**
 * ページに埋め込まれた指定外リストを読む(同期)。無い・壊れている場合は除外なし。
 * @param {Pick<Document, "querySelector">} [doc]
 * @returns {Designation}
 */
export function readDesignation(doc = globalThis.document) {
  try {
    const el = doc?.querySelector(`#${DESIGNATION_ELEMENT_ID}`);
    if (!el) return { codes: new Set(), period: "" };
    return parseDesignation(el.textContent ?? "");
  } catch (e) {
    console.warn("指定外データを読み込めませんでした(除外なしで続行)", e);
    return { codes: new Set(), period: "" };
  }
}

/**
 * ガチャの抽選プール: 指定外の自治体を除いた一覧(元配列は変更しない)。
 * @param {Municipality[]} list
 * @param {Set<string>} codes
 * @returns {Municipality[]}
 */
export function excludeNotDesignated(list, codes) {
  return codes.size === 0 ? list.slice() : list.filter((m) => !codes.has(m.municipalityCode));
}

/**
 * 指定外の自治体を(共有リンクなどから)開いたときの案内文言。
 * 返礼品0件・取得エラーの案内(municipality-products.js)とは別物として扱う。
 * @param {string} period
 * @returns {{kind:"not-designated", title:string, sub:string}}
 */
export function notDesignatedState(period) {
  return {
    kind: "not-designated",
    title: "この自治体は現在、ふるさと納税の対象として総務大臣の指定を受けていません。",
    sub: (period ? `${period}の指定の対象外です。` : "")
      + "そのため、ふるガチャでは返礼品を表示せず、ガチャの抽選対象からも外しています。"
  };
}
