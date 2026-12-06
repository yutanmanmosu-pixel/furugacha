// @ts-nocheck
// 自治体ガチャ画面(gacha-app.js)を DOM スタブ上で実際に動かし、指定外の自治体の扱いを確かめる(2026-12)。
//   ・対象件数の表示と抽選プールから指定外が抜けている(長崎県 = 雲仙市を除く全自治体が等確率で出る)
//   ・共有リンク等(?code=)で指定外を開くと、結果は出すが楽天へは問い合わせず、案内に置き換える
//     (楽天CTA・X共有を出さない)。次の通常の結果では元どおり表示される
// 埋め込みデータ(#designation-data)が無いページでの従来動作は gacha-ready.test.mjs が固定している。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installDom } from "./helpers/dom-stub.mjs";
import { notDesignatedState } from "../public/assets/js/lib/designation.js";

const MUNI = JSON.parse(readFileSync(new URL("../public/assets/data/municipalities.json", import.meta.url), "utf8"));
const DESIGNATION = JSON.parse(readFileSync(new URL("../scripts/data/designation.json", import.meta.url), "utf8"));
const CODES = new Set(DESIGNATION.notDesignated.map((x) => x.municipalityCode));
const NAGASAKI = MUNI.municipalities.filter((m) => m.prefecture === "長崎県");
const UNZEN = "422134";

/** 通信の記録(municipalities.json 以外への問い合わせが起きたかを見る) */
const calls = [];
globalThis.fetch = async (url) => {
  const u = String(url);
  calls.push(u);
  if (u.includes("municipalities.json")) return { ok: true, json: async () => MUNI };
  if (u.includes("/api/status")) return { ok: true, json: async () => ({ mode: "mock", hasAffiliate: false }) };
  throw new Error("unexpected fetch: " + u);
};

const dom = installDom({
  "#scope-form": { tag: "form" },
  'input[name="scope-type"]': [
    { tag: "input", value: "all", checked: true, disabled: true },
    { tag: "input", value: "region", disabled: true },
    { tag: "input", value: "prefecture", disabled: true }
  ],
  "#scope-region-wrap": { tag: "span", hidden: true },
  "#scope-pref-wrap": { tag: "span", hidden: true },
  "#scope-region": { tag: "select", disabled: true },
  "#scope-pref": { tag: "select", disabled: true },
  "#scope-chips": { tag: "div" },
  "#scope-count": { tag: "p" },
  "#scope-loading": { tag: "p" },
  "#scope-error": { tag: "div", hidden: true },
  "#scope-retry": { tag: "button" },
  "#scope-map": { tag: "div" },
  "#gacha-run": { tag: "button", disabled: true },
  "#gacha-stage": { tag: "div", hidden: true },
  "#gacha-slot": { tag: "span" },
  "#gacha-status": { tag: "p" },
  "#gacha-confetti": { tag: "div" },
  "#gacha-result": { tag: "section", hidden: true },
  "#result-scope": { tag: "span" },
  "#result-pref": { tag: "span" },
  "#result-muni": { tag: "span" },
  "#result-note": { tag: "p" },
  "#result-genres": { tag: "ul" },
  "#result-map": { tag: "div" },
  "#btn-again": { tag: "button" },
  "#btn-change": { tag: "button" },
  "#btn-fav-muni": { tag: "button" },
  "#btn-share": { tag: "button" },
  "#result-rakuten-link": { tag: "a" },
  "#products": { tag: "section", hidden: true },
  "#products-title-name": { tag: "span" },
  "#pr-badge": { tag: "span", hidden: true },
  "#products-note": { tag: "p" },
  "#products-grid": { tag: "div" },
  "#products-more-btn": { tag: "button", hidden: true },
  "#products-empty": { tag: "div", hidden: true },
  "#products-empty-title": { tag: "p" },
  "#products-empty-sub": { tag: "p" },
  "#products-empty-again": { tag: "button" },
  "#gacha-share": { tag: "div", hidden: true },
  "#gacha-share-x": { tag: "a" },
  "#gacha-share-text": { tag: "textarea", value: "" },
  "#gacha-share-copy": { tag: "button" },
  "#gacha-share-copied": { tag: "span" },
  "#gacha-share-note": { tag: "span" },
  "#gacha-share-details": { tag: "details", open: false },
  // 生成HTMLと同じ埋め込みデータ(generate-pages.py が designation.json から出力する形)
  "#designation-data": {
    tag: "script",
    textContent: JSON.stringify({ period: DESIGNATION.meta.periodLabel, codes: [...CODES] })
  }
});
for (const slug of ["all", "hokkaido", "tohoku", "kanto", "chubu", "kinki", "chugoku", "shikoku", "kyushu", "okinawa"]) {
  const b = dom.document.createElement("button");
  b.dataset.region = slug;
  dom.el["#scope-chips"].append(b);
}
globalThis.window = { matchMedia: () => ({ matches: true }), addEventListener() {} }; // reduced-motion: 演出なし
globalThis.history = { replaceState() {} };
// 長崎県の範囲つきで、雲仙市(指定外)の共有リンクから開いた状態を再現する
globalThis.location.search = `?prefecture=nagasaki&code=${UNZEN}`;

const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle() { for (let i = 0; i < 10; i++) await tick(); }

const consoleError = console.error;
console.error = () => {};
await import("../public/assets/js/pages/gacha-app.js");
await settle();
console.error = consoleError;

test("件数表示: 長崎県の対象件数は指定外(雲仙市)を除いた数", () => {
  assert.equal(dom.el["#gacha-run"].disabled, false, "準備完了になっていない");
  const text = dom.el["#scope-count"].textContent;
  assert.ok(text.includes("長崎県") && text.includes(`(${NAGASAKI.length - 1}自治体)`), text);
});

test("共有リンクで指定外を開く: 結果は表示し、返礼品の代わりに指定外の案内(楽天へは問い合わせない)", () => {
  assert.equal(dom.el["#gacha-result"].hidden, false, "リンク切れ扱いにしてはいけない(結果は表示する)");
  assert.equal(dom.el["#result-muni"].textContent, "雲仙市");
  assert.match(dom.el["#result-note"].textContent, /ふるさと納税の対象外/);
  const st = notDesignatedState(DESIGNATION.meta.periodLabel);
  assert.equal(dom.el["#products-empty"].hidden, false, "案内が出ていない");
  assert.equal(dom.el["#products-empty"].dataset.kind, "not-designated");
  assert.equal(dom.el["#products-empty-title"].textContent, st.title);
  assert.equal(dom.el["#products-empty-sub"].textContent, st.sub);
  assert.equal(dom.el["#products-grid"].children.length, 0, "商品(サンプル含む)を出してはいけない");
  assert.ok(!calls.some((u) => u.includes("/api/")), `楽天(API)へ問い合わせている: ${calls.join(", ")}`);
  assert.equal(dom.el["#result-rakuten-link"].hidden, true, "寄附へ進む楽天CTAが出ている");
  assert.equal(dom.el["#gacha-share"].hidden, true, "X共有が出ている");
});

test("同じ範囲でもう一回: 長崎県から雲仙市以外の全自治体が等確率で出て、楽天CTA・返礼品表示が元に戻る", async () => {
  const pool = NAGASAKI.filter((m) => !CODES.has(m.municipalityCode));
  const origRandom = Math.random;
  const seen = new Set();
  try {
    for (let i = 0; i < pool.length; i++) {
      const r = (i + 0.5) / pool.length; // プールの i 番目を引く値(抽選ロジックは等確率の index 選択)
      Math.random = () => r;
      dom.el["#btn-again"].click();
      await settle();
      seen.add(dom.el["#result-muni"].textContent);
    }
  } finally {
    Math.random = origRandom;
  }
  assert.equal(seen.size, pool.length, `出なかった自治体がある: ${pool.length - seen.size}件`);
  assert.ok(!seen.has("雲仙市"), "指定外が抽選された");
  assert.equal(dom.el["#result-rakuten-link"].hidden, false, "通常の結果で楽天CTAが戻っていない");
  assert.equal(dom.el["#products-empty"].hidden, true, "指定外の案内が残っている");
  assert.ok(dom.el["#products-grid"].children.length > 0, "通常の結果で返礼品欄が戻っていない");
  assert.equal(dom.el["#gacha-share"].hidden, false, "通常の結果でX共有が戻っていない");
});
