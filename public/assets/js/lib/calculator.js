// @ts-check
// 控除上限額シミュレーター(概算・目安)
//
// 【計算式】ふるさと納税の全額控除上限(自己負担2,000円を除く)の目安:
//   上限目安 = 住民税特例分の上限 ÷ (90% − 所得税率 × 1.021) + 2,000円
//   住民税特例分の上限 = 住民税所得割額 × 20%(2027年以降の寄附は 193万円 との低い方)
//   (復興特別所得税2.1%を含む。総務省・各自治体の資料で示される式)
//
// 【前提(2026年12月更新: 令和8年度税制改正を反映)】
// - 想定する寄附: 2026年・2027年中の寄附(所得税は令和8・9年分、住民税は令和9・10年度分)。
// - 給与収入のみを想定。給与所得控除は令和8・9年分の特例(収入220万円以下は最低保障額74万円)を反映
//   (住民税も令和9・10年度分は同額: 財務省・国税庁・各自治体の公表資料)。
// - 式の「所得税率」は、地方税法・総務省の説明どおり「住民税の課税総所得金額 − 人的控除差調整額」で判定する。
//   所得税の基礎控除の引き上げ(最大104万円)は住民税側に反映されないため、所得税の課税所得では判定しない。
//   0円未満なら所得税率0%(特例割合90%)。
// - 人的控除差調整額: 基礎控除5万円/配偶者控除(一般)5万・4万・2万円/一般扶養5万円/特定扶養18万円。
// - 2027年以降の寄附は、住民税特例分の上限を「所得割額の2割」と193万円の低い方とする(令和8年度税制改正)。
// - 住民税の基礎控除は43万円(所得2,400万円超は逓減)。社会保険料は未入力時「年収×15%」で概算。
// - 調整控除・住宅ローン控除等の税額控除、分離課税所得は考慮しない。
// - 2028年以降の寄附は特例措置の終了等で前提が変わる。毎年12月の税制改正後に見直すこと(docs/MAINTENANCE.md)。

/**
 * @typedef {Object} CalcInput
 * @property {number} salary            給与収入(年収, 円)
 * @property {boolean} hasSpouse        配偶者控除の対象となる配偶者がいるか
 * @property {number} dependents        扶養親族(一般・16歳以上)の人数
 * @property {number} dependentsSpecific 特定扶養親族(19〜22歳)の人数
 * @property {number} [socialInsurance] 社会保険料の実額(未入力なら概算)
 * @property {number} [ideco]           iDeCo等 小規模企業共済等掛金(年額)
 * @property {number} [otherDeductions] その他の所得控除合計(医療費控除・生命保険料控除等)
 * @property {number} [donationYear]    寄附する年(省略時は現在の年)。2027年以降は特例分の193万円上限を適用
 */

/**
 * @typedef {Object} CalcResult
 * @property {number} limit          上限目安(円, 千円未満切り捨て)
 * @property {number} limitRaw       丸め前
 * @property {number} salaryIncome   給与所得
 * @property {number} socialInsurance 使用した社会保険料額
 * @property {number} taxableResident 住民税課税所得
 * @property {number} shotokuwari    住民税所得割額(10%)
 * @property {number} incomeTaxRate  適用した所得税率
 * @property {string[]} assumptions  前提条件の説明
 */

/** 給与所得控除(令和8・9年分の特例: 収入220万円以下は最低保障額74万円。それ超は従来の算式) @param {number} salary */
export function salaryIncomeDeduction(salary) {
  if (salary <= 2_200_000) return 740_000;
  if (salary <= 3_600_000) return salary * 0.3 + 80_000;
  if (salary <= 6_600_000) return salary * 0.2 + 440_000;
  if (salary <= 8_500_000) return salary * 0.1 + 1_100_000;
  return 1_950_000;
}

/**
 * 所得税の基礎控除(令和8・9年分: 本則62万円+特例加算。参考値)
 * ※上限の計算(税率の判定)には使わない。税率は住民税側から判定する(冒頭の前提を参照)。
 * @param {number} totalIncome 合計所得金額
 */
export function basicDeductionIncomeTax(totalIncome) {
  if (totalIncome <= 4_890_000) return 1_040_000;
  if (totalIncome <= 6_550_000) return 670_000;
  if (totalIncome <= 23_500_000) return 620_000;
  if (totalIncome <= 24_000_000) return 480_000;
  if (totalIncome <= 24_500_000) return 320_000;
  if (totalIncome <= 25_000_000) return 160_000;
  return 0;
}

/** 住民税の基礎控除 @param {number} totalIncome */
export function basicDeductionResidentTax(totalIncome) {
  if (totalIncome <= 24_000_000) return 430_000;
  if (totalIncome <= 24_500_000) return 290_000;
  if (totalIncome <= 25_000_000) return 150_000;
  return 0;
}

/** 配偶者控除(本人所得900万円以下38万円…段階) @param {number} totalIncome @param {boolean} resident 住民税側か */
function spouseDeduction(totalIncome, resident) {
  if (totalIncome <= 9_000_000) return resident ? 330_000 : 380_000;
  if (totalIncome <= 9_500_000) return resident ? 220_000 : 260_000;
  if (totalIncome <= 10_000_000) return resident ? 110_000 : 130_000;
  return 0;
}

/** 所得税の限界税率 @param {number} taxable 課税所得(千円未満切捨) */
export function incomeTaxRate(taxable) {
  if (taxable <= 1_949_000) return 0.05;
  if (taxable <= 3_299_000) return 0.10;
  if (taxable <= 6_949_000) return 0.20;
  if (taxable <= 8_999_000) return 0.23;
  if (taxable <= 17_999_000) return 0.33;
  if (taxable <= 39_999_000) return 0.40;
  return 0.45;
}

/**
 * 人的控除差調整額(住民税と所得税の人的控除の差として法律で定められた額。特例分の税率判定に使う)
 * @param {number} totalIncome 本人の合計所得金額 @param {boolean} hasSpouse
 * @param {number} dependents 一般扶養の人数 @param {number} dependentsSpecific 特定扶養の人数
 */
export function personalDeductionDiff(totalIncome, hasSpouse, dependents, dependentsSpecific) {
  let d = totalIncome <= 25_000_000 ? 50_000 : 0; // 基礎控除
  if (hasSpouse) {
    d += totalIncome <= 9_000_000 ? 50_000 : totalIncome <= 9_500_000 ? 40_000 : totalIncome <= 10_000_000 ? 20_000 : 0;
  }
  return d + dependents * 50_000 + dependentsSpecific * 180_000;
}

/**
 * 特例分の計算に使う所得税率(地方税法の区分。各区分の上限額を含む)
 * @param {number} base 住民税の課税総所得金額 − 人的控除差調整額
 */
export function tokureiIncomeTaxRate(base) {
  if (base < 0) return 0;
  if (base <= 1_950_000) return 0.05;
  if (base <= 3_300_000) return 0.10;
  if (base <= 6_950_000) return 0.20;
  if (base <= 9_000_000) return 0.23;
  if (base <= 18_000_000) return 0.33;
  if (base <= 40_000_000) return 0.40;
  return 0.45;
}

/** 2027年以降の寄附に適用される住民税特例分の上限(令和8年度税制改正) */
export const TOKUREI_CAP_FROM_2027 = 1_930_000;

/** @param {number} n */ const floor1000 = (n) => Math.floor(n / 1000) * 1000;

/**
 * 上限目安を計算する。
 * @param {CalcInput} input
 * @returns {CalcResult}
 */
export function estimateDeductionLimit(input) {
  const salary = Math.max(0, Math.floor(input.salary || 0));
  const dependents = Math.max(0, Math.floor(input.dependents || 0));
  const dependentsSpecific = Math.max(0, Math.floor(input.dependentsSpecific || 0));
  const ideco = Math.max(0, Math.floor(input.ideco || 0));
  const other = Math.max(0, Math.floor(input.otherDeductions || 0));

  const salaryIncome = Math.max(0, salary - salaryIncomeDeduction(salary));
  const si = input.socialInsurance != null && input.socialInsurance >= 0
    ? Math.floor(input.socialInsurance)
    : Math.floor(salary * 0.15);

  const depRT = dependents * 330_000 + dependentsSpecific * 450_000;
  const spouseRT = input.hasSpouse ? spouseDeduction(salaryIncome, true) : 0;

  const taxableRT = floor1000(Math.max(0,
    salaryIncome - si - ideco - other - basicDeductionResidentTax(salaryIncome) - spouseRT - depRT));

  const shotokuwari = Math.floor(taxableRT * 0.10);

  // 特例分の所得税率: 住民税の課税総所得金額 − 人的控除差調整額 で判定(地方税法・総務省の説明)。
  // 住民税側は寄附金「税額」控除なので、寄附額によって判定が変わることはない(以前の1回補正は不要)。
  const rate = tokureiIncomeTaxRate(
    taxableRT - personalDeductionDiff(salaryIncome, !!input.hasSpouse, dependents, dependentsSpecific));

  // 特例分の上限: 所得割額の2割(2027年以降の寄附は193万円との低い方)
  const year = Number.isInteger(input.donationYear) ? Number(input.donationYear) : new Date().getFullYear();
  const capApplies = year >= 2027 && shotokuwari * 0.2 > TOKUREI_CAP_FROM_2027;
  const tokureiMax = capApplies ? TOKUREI_CAP_FROM_2027 : shotokuwari * 0.2;
  const limitRaw = shotokuwari > 0 ? tokureiMax / (0.9 - rate * 1.021) + 2000 : 0;

  const limit = limitRaw >= 3000 ? floor1000(limitRaw) : 0;

  /** @type {string[]} */
  const assumptions = [
    "2026・2027年の寄附を想定し、令和8年度税制改正(年収220万円以下の給与所得控除74万円など)を反映した概算です。",
    "給与収入のみ・ワンストップ特例または確定申告で正しく手続きする前提の概算です。",
    input.socialInsurance != null ? "社会保険料は入力された実額を使用。" : "社会保険料は年収の15%で概算。",
    "住宅ローン控除など税額控除がある場合、上限は目安より小さくなることがあります。",
    "税制(基礎控除・給与所得控除等)は改正されることがあります。最新情報は国税庁・総務省・お住まいの自治体でご確認ください。"
  ];
  if (capApplies) assumptions.push("2027年以降の寄附に適用される住民税特例分の上限(193万円)を反映しています。");

  return { limit, limitRaw, salaryIncome, socialInsurance: si, taxableResident: taxableRT, shotokuwari, incomeTaxRate: rate, assumptions };
}
