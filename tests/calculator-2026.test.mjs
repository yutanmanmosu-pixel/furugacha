// @ts-check
// 控除上限シミュレーター: 令和8年度税制改正と、総務省・地方税法の算式への対応(2026-12)。
//   ・給与所得控除: 令和8・9年分(住民税は令和9・10年度分)は収入220万円以下で最低保障額74万円
//   ・特例分の所得税率は「住民税の課税総所得金額 − 人的控除差調整額」で判定(0円未満は0% = 特例割合90%)
//     所得税の課税所得で判定すると、基礎控除の引き上げ(最大104万円)のぶん税率を低く見て上限を過少に出す
//   ・2027年以降の寄附は、住民税特例分の上限が「所得割額の2割」と193万円の低い方になる
// 計算例はすべて手計算で確かめた値。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  estimateDeductionLimit, personalDeductionDiff, tokureiIncomeTaxRate, TOKUREI_CAP_FROM_2027
} from "../public/assets/js/lib/calculator.js";

const base = { hasSpouse: false, dependents: 0, dependentsSpecific: 0, donationYear: 2026 };

test("税率判定: 地方税法の区分(各区分の上限額を含む)と、0円未満は0%", () => {
  assert.equal(tokureiIncomeTaxRate(-1), 0);
  assert.equal(tokureiIncomeTaxRate(0), 0.05);
  assert.equal(tokureiIncomeTaxRate(1_950_000), 0.05);
  assert.equal(tokureiIncomeTaxRate(1_951_000), 0.10);
  assert.equal(tokureiIncomeTaxRate(3_300_000), 0.10);
  assert.equal(tokureiIncomeTaxRate(6_950_000), 0.20);
  assert.equal(tokureiIncomeTaxRate(9_000_000), 0.23);
  assert.equal(tokureiIncomeTaxRate(18_000_000), 0.33);
  assert.equal(tokureiIncomeTaxRate(40_000_000), 0.40);
  assert.equal(tokureiIncomeTaxRate(40_001_000), 0.45);
});

test("人的控除差調整額: 基礎5万 / 配偶者(一般)5・4・2万 / 一般扶養5万 / 特定扶養18万", () => {
  assert.equal(personalDeductionDiff(3_000_000, false, 0, 0), 50_000);
  assert.equal(personalDeductionDiff(3_000_000, true, 0, 0), 100_000);
  assert.equal(personalDeductionDiff(9_200_000, true, 0, 0), 90_000);
  assert.equal(personalDeductionDiff(9_800_000, true, 0, 0), 70_000);
  assert.equal(personalDeductionDiff(10_500_000, true, 0, 0), 50_000);
  assert.equal(personalDeductionDiff(5_000_000, false, 1, 1), 280_000);
});

test("計算例(手計算と一致): 年収500万円・独身 = 61,000円 / 450万円 = 53,000円 / 200万円 = 14,000円", () => {
  // 500万: 給与所得356万 − 社保75万 − 住民税の基礎控除43万 = 238万 → 所得割23.8万。税率判定 233万 → 10%
  const a = estimateDeductionLimit({ ...base, salary: 5_000_000 });
  assert.equal(a.shotokuwari, 238_000);
  assert.equal(a.incomeTaxRate, 0.10);
  assert.equal(a.limit, 61_000);
  // 450万: 税率判定は 205.5万 − 5万 = 200.5万 → 10%(所得税の課税所得で見ると5%になり、50,000円と過少に出ていた)
  const b = estimateDeductionLimit({ ...base, salary: 4_500_000 });
  assert.equal(b.incomeTaxRate, 0.10);
  assert.equal(b.limit, 53_000);
  // 200万: 給与所得控除74万円(令和8・9年分)→ 給与所得126万 − 社保30万 − 43万 = 53万 → 所得割5.3万
  const c = estimateDeductionLimit({ ...base, salary: 2_000_000 });
  assert.equal(c.salaryIncome, 1_260_000);
  assert.equal(c.shotokuwari, 53_000);
  assert.equal(c.limit, 14_000);
});

test("家族構成: 年収600万円・配偶者+一般扶養1人+特定扶養1人 = 47,000円(税率判定 159万 → 5%)", () => {
  const r = estimateDeductionLimit({ ...base, salary: 6_000_000, hasSpouse: true, dependents: 1, dependentsSpecific: 1 });
  assert.equal(r.shotokuwari, 192_000);
  assert.equal(r.incomeTaxRate, 0.05);
  assert.equal(r.limit, 47_000);
});

test("0円未満の区分: 住民税の課税所得より人的控除差調整額が大きいと税率0%(特例割合90%)", () => {
  const r = estimateDeductionLimit({ ...base, salary: 2_000_000, dependentsSpecific: 1 });
  assert.equal(r.incomeTaxRate, 0);
  assert.equal(r.shotokuwari, 8_000);
  assert.equal(r.limit, 3_000); // 1,600 / 0.9 + 2,000 = 3,777 → 千円未満切り捨て
});

test("193万円の上限: 2027年以降の寄附だけに適用し、一般的な所得では結果が変わらない", () => {
  const y2026 = estimateDeductionLimit({ ...base, salary: 1_000_000_000 });
  const y2027 = estimateDeductionLimit({ ...base, salary: 1_000_000_000, donationYear: 2027 });
  assert.ok(y2027.limit < y2026.limit);
  assert.equal(y2027.limit, Math.floor((TOKUREI_CAP_FROM_2027 / (0.9 - 0.45 * 1.021) + 2000) / 1000) * 1000);
  assert.ok(y2027.assumptions.some((s) => s.includes("193万円")));
  assert.ok(!y2026.assumptions.some((s) => s.includes("193万円")));
  assert.equal(
    estimateDeductionLimit({ ...base, salary: 8_000_000, donationYear: 2027 }).limit,
    estimateDeductionLimit({ ...base, salary: 8_000_000 }).limit
  );
});

test("前提の表示: 対象の寄附年と令和8年度税制改正を明記", () => {
  const r = estimateDeductionLimit({ ...base, salary: 5_000_000 });
  assert.ok(r.assumptions[0]?.includes("2026・2027年の寄附") && r.assumptions[0]?.includes("令和8年度税制改正"));
});

test("画面の文言: 配偶者控除の目安は2026・2027年の基準(年収136万円以下)で、旧基準(103万円)が残っていない", () => {
  const html = readFileSync("public/calculator/index.html", "utf8");
  assert.ok(html.includes("いる(年収136万円以下など)"));
  assert.ok(!html.includes("103万円"));
  const guide = readFileSync("public/guide/deduction-limit/index.html", "utf8");
  assert.ok(guide.includes("最近の制度変更") && guide.includes("193万円") && guide.includes("74万円"));
});
