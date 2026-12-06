// @ts-check
// ふるさと納税の「総務大臣の指定」を受けていない自治体の扱い(2026-12 追加)の回帰テスト。
//
// 背景: 2026年10月〜2027年9月の指定で6団体が指定外になっていたのに、ガチャの抽選に出ていた
//       (寄附しても特例控除が受けられない自治体を「寄附先」として提案していた)。
// 固定すること:
//  A. 指定外データ(scripts/data/designation.json)が総務省の公表資料どおりで、自治体マスタと一致する
//  B. 抽選プールからだけ除外し、抽選ロジック(等確率)とマスタ自体は変えない
//  C. 埋め込みデータの読み取りは壊れた入力でも落ちない(除外なしで続行)
//  D. 生成HTML: 必要なページに埋め込まれ、件数・FAQ・一覧の注記がデータと一致する
//  E. sitemap / 記事の日付: 更新したページだけ更新日を上げ、初出日は変えない
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import {
  parseDesignation, readDesignation, excludeNotDesignated, notDesignatedState, DESIGNATION_ELEMENT_ID
} from "../public/assets/js/lib/designation.js";
import { filterByScope, drawMunicipality } from "../public/assets/js/lib/gacha.js";
import { productsEmptyState } from "../public/assets/js/lib/municipality-products.js";
import { isValidCode } from "../scripts/muni-utils.mjs";

/** @type {import("../public/assets/js/lib/types.js").Municipality[]} */
const master = JSON.parse(readFileSync("public/assets/data/municipalities.json", "utf8")).municipalities;
const designation = JSON.parse(readFileSync("scripts/data/designation.json", "utf8"));
/** @type {{municipalityCode:string, prefecture:string, municipality:string}[]} */
const notDesignated = designation.notDesignated;
const codes = new Set(notDesignated.map((x) => x.municipalityCode));
const pool = excludeNotDesignated(master, codes);
const fmt = (/** @type {number} */ n) => n.toLocaleString("en-US");

/** シード付き乱数(抽選の検査を再現可能にする) @param {number} seed */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** @param {string} dir @returns {string[]} */
function htmlPages(dir) {
  /** @type {string[]} */
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...htmlPages(p));
    else if (p.endsWith(".html")) out.push(p);
  }
  return out;
}

/** 生成HTMLから埋め込みデータを取り出す @param {string} html */
function embedded(html) {
  const re = new RegExp(`<script type="application/json" id="${DESIGNATION_ELEMENT_ID}">([^<]*)</script>`, "g");
  return [...html.matchAll(re)].map((m) => m[1] ?? "");
}

/* ---------------- A. 指定外データ ---------------- */

test("指定外データ: 出典は総務省で、期間・確認日が揃っている", () => {
  const m = designation.meta;
  assert.match(m.periodFrom, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(m.periodTo, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(m.periodFrom < m.periodTo, "期間の前後が逆");
  assert.match(m.checkedAt, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(m.periodLabel, "表示用の期間ラベルがない");
  for (const url of [m.sourceUrl, m.sourcePage, ...(m.revocationSources ?? [])]) {
    assert.ok(String(url).startsWith("https://www.soumu.go.jp/"), `出典が総務省でない: ${url}`);
  }
});

test("指定外データ: 各コードは検査数字が正しく、自治体マスタに実在し、都道府県名・自治体名が一致(重複なし)", () => {
  const byCode = new Map(master.map((x) => [x.municipalityCode, x]));
  for (const x of notDesignated) {
    assert.ok(isValidCode(x.municipalityCode), `検査数字が不正: ${x.municipalityCode}`);
    const hit = byCode.get(x.municipalityCode);
    assert.ok(hit, `自治体マスタにない(架空のコード?): ${x.municipalityCode}`);
    assert.equal(hit?.prefecture, x.prefecture, x.municipalityCode);
    assert.equal(hit?.municipality, x.municipality, x.municipalityCode);
  }
  assert.equal(codes.size, notDesignated.length, "コードが重複している");
});

test("指定外データ: 2026年10月〜2027年9月の指定(令和8年9月25日・別紙)の6団体と一致", (t) => {
  if (designation.meta.periodFrom !== "2026-10-01") {
    t.skip("翌年以降の指定に更新済み(この検査は2026年10月〜の指定専用)");
    return;
  }
  const names = notDesignated.map((x) => `${x.prefecture}${x.municipality}`).sort();
  assert.deepEqual(names, ["佐賀県みやき町", "岡山県吉備中央町", "岡山県総社市", "熊本県山都町", "長崎県雲仙市", "長野県須坂市"].sort());
  // 総務省の別紙の集計(市区町村: 1,741団体中1,735団体を指定)とも一致する
  assert.equal(master.length, 1741);
  assert.equal(pool.length, 1735);
});

/* ---------------- B. 抽選プール ---------------- */

test("抽選プール: 指定外だけを除外し、マスタ自体(公式件数)は変えない", () => {
  assert.equal(pool.length, master.length - codes.size);
  for (const m of pool) assert.ok(!codes.has(m.municipalityCode), `除外漏れ: ${m.municipality}`);
  assert.equal(new Set(pool.map((m) => m.municipalityCode)).size, pool.length, "重複が生じている");
  assert.equal(JSON.parse(readFileSync("public/assets/data/municipalities.json", "utf8")).municipalities.length,
    master.length, "マスタが書き換えられている");
});

test("抽選: 全国・指定外を含む地方/都道府県のどの範囲でも指定外は出ず、残りは等確率のまま全員が出うる", () => {
  const rng = mulberry32(20261206);
  /** @type {import("../public/assets/js/lib/types.js").GachaScope[]} */
  const scopes = [
    { type: "all" }, { type: "region", slug: "kyushu" }, { type: "region", slug: "chugoku" },
    { type: "prefecture", slug: "nagasaki" }, { type: "prefecture", slug: "okayama" },
    { type: "prefecture", slug: "nagano" }, { type: "prefecture", slug: "saga" }, { type: "prefecture", slug: "kumamoto" }
  ];
  for (const scope of scopes) {
    const expected = filterByScope(master, scope).filter((m) => !codes.has(m.municipalityCode));
    assert.ok(expected.length > 0, `範囲が空になる: ${JSON.stringify(scope)}`);
    assert.equal(filterByScope(pool, scope).length, expected.length);
    for (let i = 0; i < 400; i++) {
      const w = drawMunicipality(pool, scope, rng);
      assert.ok(w && !codes.has(w.municipalityCode), `指定外が抽選された: ${w?.municipality}`);
    }
  }
  // 長崎県: 雲仙市以外の全自治体が引ける(プールが正しく、偏った除外をしていない)
  const nagasaki = filterByScope(pool, { type: "prefecture", slug: "nagasaki" });
  const seen = new Set();
  for (let i = 0; i < nagasaki.length; i++) {
    seen.add(drawMunicipality(pool, { type: "prefecture", slug: "nagasaki" }, () => (i + 0.5) / nagasaki.length)?.municipality);
  }
  assert.equal(seen.size, nagasaki.length);
  assert.ok(!seen.has("雲仙市"));
});

test("抽選プール: 除外リストが空なら全件(コピーを返し、元配列は変えない)", () => {
  const all = excludeNotDesignated(master, new Set());
  assert.equal(all.length, master.length);
  assert.notEqual(all, master);
});

/* ---------------- C. 埋め込みデータの読み取り ---------------- */

test("読み取り: 6桁の数字コードだけを採用し、期間ラベルを返す", () => {
  const d = parseDesignation(JSON.stringify({ period: "2026年10月1日〜2027年9月30日", codes: ["202070", "12345", "abcdef", 202070, "4221340", "422134"] }));
  assert.deepEqual([...d.codes].sort(), ["202070", "422134"]);
  assert.equal(d.period, "2026年10月1日〜2027年9月30日");
  assert.deepEqual([...parseDesignation("{}").codes], []);
});

test("読み取り: 要素が無い・JSONが壊れている場合は除外なし(例外を外へ出さない)", () => {
  const orig = console.warn;
  console.warn = () => {};
  try {
    assert.equal(readDesignation({ querySelector: () => null }).codes.size, 0);
    const broken = /** @type {any} */ ({ querySelector: () => ({ textContent: "{壊れたJSON" }) });
    assert.equal(readDesignation(broken).codes.size, 0);
    const ok = /** @type {any} */ ({ querySelector: (/** @type {string} */ sel) =>
      (sel === `#${DESIGNATION_ELEMENT_ID}` ? { textContent: '{"period":"p","codes":["422134"]}' } : null) });
    assert.deepEqual([...readDesignation(ok).codes], ["422134"]);
  } finally {
    console.warn = orig;
  }
});

test("案内文言: 総務大臣の指定に限定し、0件・取得エラーの案内と混同しない(断定的な否定表現なし)", () => {
  const st = notDesignatedState(designation.meta.periodLabel);
  assert.equal(st.kind, "not-designated");
  assert.ok(st.title.includes("総務大臣の指定を受けていません"));
  assert.ok(st.sub.includes(designation.meta.periodLabel));
  assert.ok(!notDesignatedState("").sub.startsWith("の指定"), "期間が無いときに文が崩れる");
  for (const ng of ["返礼品がありません", "返礼品はありません", "実施していません", "寄附できません"]) {
    assert.ok(!(st.title + st.sub).includes(ng), `断定表現: ${ng}`);
  }
  assert.notEqual(st.title, productsEmptyState("empty").title);
  assert.notEqual(st.title, productsEmptyState("error").title);
});

/* ---------------- D. 生成HTML ---------------- */

test("生成HTML: ガチャ(トップ・/gacha/)・自治体一覧・共有結果ページに、データと同じ指定外コードが1回ずつ埋め込まれている", () => {
  for (const f of ["public/index.html", "public/gacha/index.html", "public/municipalities/index.html", "public/share/gacha/index.html"]) {
    const html = readFileSync(f, "utf8");
    const blocks = embedded(html);
    assert.equal(blocks.length, 1, `埋め込みが無い/重複: ${f}`);
    const d = parseDesignation(blocks[0] ?? "");
    assert.deepEqual([...d.codes].sort(), [...codes].sort(), `データと不一致: ${f}`);
    assert.equal(d.period, designation.meta.periodLabel, f);
    // 返礼品欄(#products)の中には置かない(0件案内まわりの構造を崩さない)
    const start = html.indexOf('id="products"');
    if (start >= 0) {
      const sec = html.slice(start, html.indexOf("</section>", start));
      assert.ok(!sec.includes(DESIGNATION_ELEMENT_ID), `返礼品欄の中に埋め込まれている: ${f}`);
    }
  }
});

test("生成HTML: 未置換のプレースホルダ({{...}})が公開ページに残っていない", () => {
  for (const f of htmlPages("public").filter((p) => !p.includes(`${join("assets", "js")}`))) {
    assert.ok(!/\{\{[^}]*\}\}/.test(readFileSync(f, "utf8")), `未置換: ${f}`);
  }
});

test("コピー: 抽選対象数(マスタ−指定外)がタイトル・説明・本文に反映され、食い違う固定値が残っていない", () => {
  const poolStr = fmt(pool.length);
  const gacha = readFileSync("public/gacha/index.html", "utf8");
  assert.ok(gacha.includes(`<title>ふるさと納税 自治体ガチャ|全国${poolStr}自治体からランダム抽選|ふるガチャ</title>`));
  assert.ok(gacha.includes(`<meta name="description" content="全国${poolStr}自治体から、ふるさと納税の寄附先をランダムに1つ抽選。`));
  assert.ok(gacha.includes(`全国${poolStr}自治体から、ふるさと納税の寄附先をランダムに1つ抽選。<br>`));
  assert.ok(gacha.includes(`総務大臣の指定を受けている全国${poolStr}の市区町村`));
  assert.ok(gacha.includes(`指定を受けていない自治体(現在${codes.size}団体)は抽選から外しています`));
  assert.ok(readFileSync("public/index.html", "utf8").includes(`全国${poolStr}自治体からランダムに1つ選ぶ`));
  assert.ok(readFileSync("public/guide/furusato-random/index.html", "utf8").includes(`全国${poolStr}自治体からガチャで決定`));
  for (const f of ["public/index.html", "public/gacha/index.html", "public/guide/index.html", "public/guide/furusato-random/index.html"]) {
    const html = readFileSync(f, "utf8");
    if (codes.size > 0) assert.ok(!html.includes(`${fmt(master.length)}自治体から`), `抽選対象数と食い違う件数: ${f}`);
  }
});

test("FAQ: 掲載数・指定外の団体名・期間・出典(総務省)を明記し、検索導線も案内する", () => {
  const faq = readFileSync("public/faq/index.html", "utf8");
  assert.ok(faq.includes(`(現在${fmt(master.length)}自治体)`));
  assert.ok(faq.includes("ガチャで出てこない自治体や、返礼品が表示されない自治体があるのはなぜ?"));
  assert.ok(faq.includes(designation.meta.periodLabel));
  for (const x of notDesignated) assert.ok(faq.includes(`${x.prefecture}${x.municipality}`), x.municipality);
  assert.ok(faq.includes(`${codes.size}団体が指定を受けていない`));
  assert.ok(faq.includes(`href="${designation.meta.sourcePage}"`));
  assert.ok(faq.includes('href="/search/"'));
});

test("自治体一覧: 指定外の件数と期間の注記があり、ページのJSは指定外をリンクにせず『対象外』と表示する", () => {
  const html = readFileSync("public/municipalities/index.html", "utf8");
  assert.ok(html.includes(`指定を受けていない${codes.size}団体(${designation.meta.periodLabel}の指定)`));
  const js = readFileSync("public/assets/js/pages/municipalities.js", "utf8");
  assert.ok(js.includes("designation.codes.has(m.municipalityCode)") && js.includes("(現在ふるさと納税の対象外)"));
  const css = readFileSync("public/assets/css/style.css", "utf8");
  assert.match(css, /\.muni-off \{/);
});

/* ---------------- E. 日付 ---------------- */

test("sitemap / 記事: 更新したページだけ更新日を上げ、記事の初出日(datePublished)は変えない", () => {
  const gen = readFileSync("scripts/generate-pages.py", "utf8");
  const lastmod = gen.match(/^LASTMOD = "([\d-]+)"/m)?.[1] ?? "";
  const published = gen.match(/^PUBLISHED = "([\d-]+)"/m)?.[1] ?? "";
  assert.ok(lastmod && published && published <= lastmod);
  const xml = readFileSync("public/sitemap.xml", "utf8");
  const dateOf = (/** @type {string} */ path) =>
    xml.match(new RegExp(`<loc>https://furugacha\\.jp/${path}</loc><lastmod>([\\d-]+)</lastmod>`))?.[1];
  for (const p of ["", "gacha/", "calculator/", "municipalities/", "faq/", "guide/", "guide/furusato-random/", "guide/deduction-limit/"]) {
    assert.equal(dateOf(p), "2026-12-06", `更新日が上がっていない: /${p}`);
  }
  for (const p of ["terms/", "privacy/", "guide/one-stop/"]) {
    assert.equal(dateOf(p), lastmod, `内容を変えていないページの日付を上げている: /${p}`);
  }
  const updated = readFileSync("public/guide/deduction-limit/index.html", "utf8");
  assert.ok(updated.includes(`"datePublished": "${published}"`) && updated.includes('"dateModified": "2026-12-06"'));
  const untouched = readFileSync("public/guide/one-stop/index.html", "utf8");
  assert.ok(untouched.includes(`"datePublished": "${published}"`) && untouched.includes(`"dateModified": "${lastmod}"`));
});
