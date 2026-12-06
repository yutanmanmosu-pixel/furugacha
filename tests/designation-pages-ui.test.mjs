// @ts-nocheck
// 自治体一覧(municipalities.js)と共有結果ページ(share-gacha.js)を DOM スタブ上で実際に動かし、
// ふるさと納税の指定外の自治体の表示を確かめる(2026-12)。
//   ・自治体一覧: 公式マスタどおり全件を載せ、指定外はガチャ結果へリンクせず「対象外」と表示する
//   ・共有結果ページ: 指定外の結果は表示するが、楽天の導線と返礼品は出さず案内に置き換える
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installDom } from "./helpers/dom-stub.mjs";
import { notDesignatedState } from "../public/assets/js/lib/designation.js";
import { gachaShareQuery } from "../public/assets/js/lib/share-state.js";

const MUNI = JSON.parse(readFileSync(new URL("../public/assets/data/municipalities.json", import.meta.url), "utf8"));
const DESIGNATION = JSON.parse(readFileSync(new URL("../scripts/data/designation.json", import.meta.url), "utf8"));
const CODES = new Set(DESIGNATION.notDesignated.map((x) => x.municipalityCode));
const EMBED = { tag: "script", textContent: JSON.stringify({ period: DESIGNATION.meta.periodLabel, codes: [...CODES] }) };

const calls = [];
globalThis.fetch = async (url) => {
  const u = String(url);
  calls.push(u);
  if (u.includes("municipalities.json")) return { ok: true, json: async () => MUNI };
  throw new Error("unexpected fetch: " + u);
};
globalThis.window = { matchMedia: () => ({ matches: true }), addEventListener() {} };

const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle() { for (let i = 0; i < 10; i++) await tick(); }

/* ---------------- 自治体一覧 ---------------- */

const listDom = installDom({
  "#muni-region": { tag: "select", value: "" },
  "#muni-search": { tag: "input", value: "" },
  "#muni-count": { tag: "span" },
  "#muni-list": { tag: "div" },
  "#muni-subset-note": { tag: "p", hidden: true },
  "#designation-data": EMBED
});
await import("../public/assets/js/pages/municipalities.js");
await settle();

test("自治体一覧: 全件を載せ、指定外だけはリンクにせず「現在ふるさと納税の対象外」と表示する", () => {
  assert.equal(listDom.el["#muni-count"].textContent, `${MUNI.municipalities.length}自治体`, "一覧からは消さない(公式マスタどおり)");
  const items = listDom.el["#muni-list"].descendants().filter((e) => e.tagName === "LI");
  assert.equal(items.length, MUNI.municipalities.length);
  const links = items.map((li) => li.children[0]).filter((e) => e?.tagName === "A");
  const off = items.map((li) => li.children[0]).filter((e) => e?.tagName === "SPAN");
  assert.equal(links.length, MUNI.municipalities.length - CODES.size);
  assert.equal(off.length, CODES.size);
  for (const a of links) {
    const code = /code=(\d{6})/.exec(a.href)?.[1] ?? "";
    assert.ok(code && !CODES.has(code), `指定外をガチャ結果へリンクしている: ${a.textContent}`);
  }
  const names = off.map((e) => e.textContent).sort();
  const expected = DESIGNATION.notDesignated.map((x) => `${x.municipality}(現在ふるさと納税の対象外)`).sort();
  assert.deepEqual(names, expected);
  assert.ok(off.every((e) => e.className === "muni-off"));
});

/* ---------------- 共有結果ページ ---------------- */

const shareDom = installDom({
  "#share-loading": { tag: "p" },
  "#share-error": { tag: "div", hidden: true },
  "#share-error-title": { tag: "p" },
  "#share-error-msg": { tag: "p" },
  "#share-main": { tag: "article", hidden: true },
  "#share-scope": { tag: "span" },
  "#share-pref": { tag: "span" },
  "#share-muni": { tag: "span" },
  "#share-note": { tag: "p" },
  "#share-date": { tag: "p" },
  "#share-rakuten": { tag: "a" },
  "#share-map": { tag: "div" },
  "#share-products": { tag: "section", hidden: true },
  "#share-products-name": { tag: "span" },
  "#share-products-note": { tag: "p" },
  "#share-products-empty": { tag: "p", hidden: true },
  "#share-products-grid": { tag: "div" },
  "#share-pr-badge": { tag: "span", hidden: true },
  "#designation-data": EMBED
});
globalThis.location.search = gachaShareQuery({ scope: { type: "all" }, municipalityCode: "202070" }); // 須坂市
calls.length = 0;
await import("../public/assets/js/pages/share-gacha.js");
await settle();

test("共有結果ページ: 指定外の結果は表示するが、楽天の導線・返礼品は出さず、対象外の案内を出す", () => {
  assert.equal(shareDom.el["#share-error"].hidden, true, "エラー扱いにしてはいけない");
  assert.equal(shareDom.el["#share-main"].hidden, false);
  assert.equal(shareDom.el["#share-muni"].textContent, "須坂市");
  const st = notDesignatedState(DESIGNATION.meta.periodLabel);
  assert.equal(shareDom.el["#share-note"].textContent, `${st.title}${st.sub}`);
  assert.equal(shareDom.el["#share-rakuten"].hidden, true, "寄附へ進む楽天の導線が出ている");
  assert.equal(shareDom.el["#share-products"].hidden, true, "返礼品欄を出している");
  assert.ok(!calls.some((u) => u.includes("/api/")), `楽天(API)へ問い合わせている: ${calls.join(", ")}`);
});
