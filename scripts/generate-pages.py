#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""ふるガチャ ミニSSG(標準ライブラリのみ・ビルド不要方針の要)
scripts/content/*.html の本文断片を共通レイアウトに流し込み、public/ 配下へ静的HTMLを生成する。
併せて sitemap.xml / robots.txt も生成。

使い方: python3 scripts/generate-pages.py
"""
from __future__ import annotations
import hashlib
import json
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONTENT = ROOT / "scripts" / "content"
PUBLIC = ROOT / "public"

# ====== サイト定数(公開前に要確認: docs/LAUNCH_CHECKLIST.md) ======
SITE_ORIGIN = "https://furugacha.jp"  # 本番ドメイン取得後に変更
SITE_NAME = "ふるガチャ"
TAGLINE = "知らない地域に、うれしい出会いを。"
TAGLINE_HTML = '<span class="nobr">知らない地域に、</span><span class="nobr">うれしい出会いを。</span>'
OPERATOR_NAME = "ふるガチャ運営事務局"
CONTACT_EMAIL = "contact@furugacha.jp"
LASTMOD = "2026-08-18"    # 既定の最終更新日(sitemap の lastmod / 記事の dateModified)
PUBLISHED = "2026-08-18"  # 記事の初出日(datePublished)。内容を更新しても変えない
# 内容を更新したページだけ個別の更新日を持たせる(全ページの日付を一律に上げない)。キーはページの path。
PAGE_LASTMOD = {
    "": "2026-12-06",
    "gacha": "2026-12-06",
    "calculator": "2026-12-06",
    "municipalities": "2026-12-06",
    "faq": "2026-12-06",
    "guide": "2026-12-06",
    "guide/furusato-random": "2026-12-06",
    "guide/deduction-limit": "2026-12-06",
}


def lastmod_for(page) -> str:
    return PAGE_LASTMOD.get(page["path"], LASTMOD)


# ====== 掲載数・抽選対象数(データから自動算出 / 2026-12 追加) ======
# 件数を文章へ手書きすると、マスタや指定状況が変わったときに古い数字が残る
# (実際に「全国1,741自治体から抽選」と書いたまま、ふるさと納税の指定を受けていない
#  自治体も抽選に出ていた)。生成時にデータから数え、データの食い違いは生成エラーにする。
#   掲載数   = 自治体マスタ(総務省コード一覧) public/assets/data/municipalities.json
#   抽選対象 = 掲載数 − 指定外(総務省「ふるさと納税指定制度に係る総務大臣の指定」)
#              scripts/data/designation.json(毎年9月下旬に見直し: docs/MAINTENANCE.md)
MUNI_DATA = PUBLIC / "assets" / "data" / "municipalities.json"
DESIGNATION_DATA = ROOT / "scripts" / "data" / "designation.json"
DESIGNATION_ELEMENT_ID = "designation-data"   # lib/designation.js の DESIGNATION_ELEMENT_ID と一致させる


def load_designation() -> dict:
    master = json.loads(MUNI_DATA.read_text(encoding="utf-8"))["municipalities"]
    by_code = {m["municipalityCode"]: m for m in master}
    data = json.loads(DESIGNATION_DATA.read_text(encoding="utf-8"))
    meta = data["meta"]
    codes: list[str] = []
    names: list[str] = []
    for e in data["notDesignated"]:
        code = e["municipalityCode"]
        m = by_code.get(code)
        if m is None or m["prefecture"] != e["prefecture"] or m["municipality"] != e["municipality"]:
            raise SystemExit(f"designation.json: 自治体マスタと一致しません: {code} {e['prefecture']}{e['municipality']}")
        if code in codes:
            raise SystemExit(f"designation.json: コードが重複しています: {code}")
        codes.append(code)
        names.append(f"{e['prefecture']}{e['municipality']}")
    return {
        "total": len(master),
        "pool": len(master) - len(codes),
        "codes": codes,
        "names": names,
        "period": meta["periodLabel"],
        "source_page": meta["sourcePage"],
    }


DESIGNATION = load_designation()
MUNI_TOTAL_STR = f"{DESIGNATION['total']:,}"   # 例: 1,741(掲載数)
GACHA_POOL_STR = f"{DESIGNATION['pool']:,}"    # 例: 1,735(抽選対象数)


def designation_snippets() -> dict[str, str]:
    """本文断片の {{...}} へ差し込む、件数・指定状況まわりの文言(0団体の年にも不自然にならないよう組む)。"""
    d = DESIGNATION
    count = len(d["codes"])
    source = (f'<a href="{d["source_page"]}" target="_blank" rel="noopener noreferrer">'
              f'総務省の公表資料</a>')
    if count:
        faq = (f"{d['period']}の指定では、{'・'.join(d['names'])}の{count}団体が指定を受けていないため、"
               f"ふるガチャではこの期間、抽選対象から外しています({source})。")
        list_note = (f'<p class="note">※ふるさと納税の対象として総務大臣の指定を受けていない{count}団体'
                     f'({d["period"]}の指定)は「現在ふるさと納税の対象外」と表示し、ガチャの抽選対象から外しています'
                     f'(<a href="/faq/">よくある質問</a>)。</p>')
    else:
        faq = f"{d['period']}の指定では、ふるガチャに掲載している市区町村はすべて指定を受けています({source})。"
        list_note = ""
    # ページのJSが同期的に読む埋め込みデータ(<script type="application/json"> は実行されないのでCSPの対象外)。
    # "</" をエスケープして、データ側の文字列でscript要素が閉じられないようにする。
    payload = json.dumps({"period": d["period"], "codes": d["codes"]}, ensure_ascii=False).replace("</", "<\\/")
    return {
        "{{MUNI_TOTAL}}": MUNI_TOTAL_STR,
        "{{GACHA_POOL}}": GACHA_POOL_STR,
        "{{NOT_DESIGNATED_COUNT}}": str(count),
        "{{DESIGNATION_FAQ}}": faq,
        "{{DESIGNATION_LIST_NOTE}}": list_note,
        "{{DESIGNATION_DATA}}": f'<script type="application/json" id="{DESIGNATION_ELEMENT_ID}">{payload}</script>',
    }

# ====== キャッシュバスター(2026-08-18 導入 / 2026-09-08 恒久改訂) ======
# 【2026-09-08 改訂の背景 — 本番で両ガチャが同時停止した事故】
# 旧方式は entry(main.js / pages/*.js)にだけ ?v=<hash> を付け、ESMの子モジュール
# (lib/, providers/ 等)は素の相対URLのままだった。子のURLはリリースをまたいでも
# 不変なので、配信側が長いブラウザキャッシュTTLを返すと
#   「新しい entry + 古い child」
# が同時にロードされ、named import が解決できず
#   Uncaught SyntaxError: does not provide an export named ...
# となってESMグラフ全体が【評価前に】停止する。実際に
#   自治体ガチャ: getLastMunicipalityFetch / 予算ガチャ: BUDGET_COUNT_MIN_BUDGET
# で発生し、ページは描画されるのにボタンが無反応になった。
#
# 【新方式】リリース単位のJSツリーを public/assets/js/v/<version>/ へ複製し、
# HTMLはその配下の entry だけを参照する。ESMの相対import解決は「import元URL」を
# 基準にするため、../lib/foo.js は自動的に同じ v/<version>/ 配下へ解決される。
#   ・entry と全ての推移的(nested)import が構造的に同一リリースを参照する
#   ・import文は一切書き換えない(=TypeScriptが解決できる素の相対パスのまま保つ)
#   ・手動でのバージョン記入は不要(版数はCSS/JSの内容ハッシュから自動算出)
#   ・配信側のTTLが誤って長く設定されても、新リリースは別ディレクトリ名になるため
#     新旧混在が原理的に起こらない(Cloudflare設定への依存を断つ)
# public/_headers の Cache-Control: no-cache は従来どおり第2層として維持する。
#
# 【世代保持(2026-09-08)】v/ 配下は「現行版 + 過去3世代」の最大4世代を保持する。
# デプロイ切替中やHTMLが中間キャッシュに残っている間、旧HTMLが
#   /assets/js/v/<旧version>/pages/gacha-app.js
# を要求することがある。ここで旧ディレクトリを消してしまうと404になり、
# version skewとは別の形でページ全体のJSが停止する。世代を残すことでこれを防ぐ。
# 世代順は mtime ではなく versions.json(生成物・git管理下)で決定的に管理する。
JS_ROOT = PUBLIC / "assets" / "js"
VERSIONED_DIRNAME = "v"          # リリース単位JSツリーの置き場所(生成物)
VERSIONED_ROOT = JS_ROOT / VERSIONED_DIRNAME
VERSIONS_MANIFEST = VERSIONED_ROOT / "versions.json"
KEEP_VERSIONS = 4                # 現行版 + 過去3世代
VERSION_RE = re.compile(r"^[0-9a-f]{10}$")


def source_js_files() -> list[Path]:
    """版数計算・複製の対象となる「手書きJS」。生成物(v/配下)は必ず除外する
       (含めると版数計算が自己参照になり収束しない)。"""
    return sorted(
        f for f in JS_ROOT.rglob("*.js")
        if VERSIONED_DIRNAME not in f.relative_to(JS_ROOT).parts
    )


def normalized_bytes(f: Path) -> bytes:
    """改行コード(CRLF/LF)の差で版数が変わらないよう正規化して読む。
       Windowsのworking tree(autocrlf)とLinux CIで同じ版数になることを保証する。"""
    return f.read_bytes().replace(b"\r\n", b"\n")


def compute_asset_version() -> str:
    h = hashlib.sha256()
    targets = sorted(
        list((PUBLIC / "assets" / "css").rglob("*.css")) + source_js_files()
    )
    for f in targets:
        h.update(str(f.relative_to(PUBLIC)).replace("\\", "/").encode("utf-8"))
        h.update(b"\n")
        h.update(normalized_bytes(f))
    return h.hexdigest()[:10]

ASSET_VERSION = compute_asset_version()

def asset(url: str) -> str:
    """トップレベルアセットURL(CSS/favicon)へビルド版数クエリを付与"""
    return f"{url}?v={ASSET_VERSION}"


def js_asset(url: str) -> str:
    """JS entry のURLをリリース単位ディレクトリ配下へ差し替える。
       /assets/js/pages/gacha-app.js → /assets/js/v/<version>/pages/gacha-app.js
       パスで版が決まるためクエリ版数は付けない(二重付与を避ける)。"""
    prefix = "/assets/js/"
    if not url.startswith(prefix):
        raise ValueError(f"JS以外のURLが渡された: {url}")
    return f"{prefix}{VERSIONED_DIRNAME}/{ASSET_VERSION}/{url[len(prefix):]}"


def read_version_history() -> list[str]:
    """versions.json に記録された世代順(新しい順)を読む。壊れていても生成は止めない。"""
    if not VERSIONS_MANIFEST.exists():
        return []
    try:
        data = json.loads(VERSIONS_MANIFEST.read_text(encoding="utf-8"))
    except (ValueError, OSError):
        return []
    versions = data.get("versions") if isinstance(data, dict) else None
    if not isinstance(versions, list):
        return []
    return [v for v in versions if isinstance(v, str) and VERSION_RE.match(v)]


def existing_version_dirs() -> list[str]:
    """v/ 配下に実在する世代ディレクトリ(名前順)。"""
    if not VERSIONED_ROOT.exists():
        return []
    return sorted(
        d.name for d in VERSIONED_ROOT.iterdir()
        if d.is_dir() and VERSION_RE.match(d.name)
    )


def sync_versioned_js() -> Path:
    """public/assets/js/v/<ASSET_VERSION>/ を手書きJSツリーの複製として同期し、
       「現行版 + 過去3世代」だけを残す。

       ファイル内容は一切書き換えない(バイト等価)。
       世代順は versions.json(生成物・git管理下)で決定的に管理し、mtimeには依存しない
       (mtimeはclone・チェックアウト・CIで容易に変わるため順序の根拠にできない)。
       旧世代を残す理由: デプロイ切替中や中間キャッシュ上の旧HTMLが
       /assets/js/v/<旧version>/... を要求しても404にしないため。"""
    target = VERSIONED_ROOT / ASSET_VERSION

    # 1) 現行版を生成(バイト等価コピー)
    copied = 0
    sources = source_js_files()
    for src in sources:
        dst = target / src.relative_to(JS_ROOT)
        dst.parent.mkdir(parents=True, exist_ok=True)
        data = src.read_bytes()
        if not dst.exists() or dst.read_bytes() != data:
            dst.write_bytes(data)
            copied += 1
    # 現行版ツリー内で、ソース側から消えた/改名されたファイルの取り残しを掃除
    # (過去世代のツリーはその当時のスナップショットなので絶対に触らない)
    for stale in sorted(target.rglob("*.js")):
        if not (JS_ROOT / stale.relative_to(target)).exists():
            stale.unlink()
    for d in sorted(target.rglob("*"), reverse=True):
        if d.is_dir() and not any(d.iterdir()):
            d.rmdir()

    # 2) 既存の世代を確認し、3) 新しい順に並べる(現行版が必ず先頭)
    on_disk = set(existing_version_dirs())
    order = [ASSET_VERSION]
    for v in read_version_history():          # マニフェストの順序 = 生成順(新しい順)
        if v != ASSET_VERSION and v in on_disk and v not in order:
            order.append(v)
    for v in sorted(on_disk):                 # マニフェスト外(手動配置等)は名前順で末尾へ
        if v not in order:
            order.append(v)

    # 4) 現行+過去3世代より古いものだけ削除
    keep, drop = order[:KEEP_VERSIONS], order[KEEP_VERSIONS:]
    for v in drop:
        shutil.rmtree(VERSIONED_ROOT / v)
    # 世代ディレクトリ以外の残骸(旧実装の置き土産など)も掃除する
    for entry in sorted(VERSIONED_ROOT.iterdir()):
        if entry.name == VERSIONS_MANIFEST.name:
            continue
        if entry.is_dir() and VERSION_RE.match(entry.name):
            continue
        shutil.rmtree(entry) if entry.is_dir() else entry.unlink()

    # 5) 世代順を記録(タイムスタンプ等の非決定要素は入れない = 再実行しても同一内容)
    VERSIONS_MANIFEST.write_text(
        json.dumps(
            {
                "_note": "生成物。build:pages が管理する。versions[0] が現行版で、以降が新しい順の過去世代。"
                         "旧HTML・中間キャッシュからの参照を404にしないため過去世代を保持する。",
                "keep": KEEP_VERSIONS,
                "versions": keep,
            },
            ensure_ascii=False, indent=2,
        ) + "\n",
        encoding="utf-8",
    )

    print(f"versioned JS tree: assets/js/{VERSIONED_DIRNAME}/{ASSET_VERSION}/ "
          f"({len(sources)} files, {copied} written) | kept {len(keep)} generations: "
          f"{', '.join(keep)}" + (f" | dropped: {', '.join(drop)}" if drop else ""))
    return target

# ====== OGP画像(scripts/make-og.py の生成物) ======
# 画像を作り直すときは【必ず新しいファイル名】にする。Xなどのカードキャッシュは
# 画像URL単位で保持されるため、同名で上書きしても既存の共有カードには反映されない。
# 旧 /assets/img/og.png は過去に共有されたURLから参照されうるので削除しない。
DEFAULT_OG_IMAGE = "/assets/img/og-v2.png"       # 全ページ共通(自治体ガチャ訴求)
BUDGET_OG_IMAGE = "/assets/img/og-budget-v2.png"  # /budget-gacha/ 専用(予算ガチャ訴求)
OG_IMAGE_W, OG_IMAGE_H = 1200, 630

DEFAULT_DESC = (
    f"ふるさと納税の寄附先が決められないなら、全国{GACHA_POOL_STR}自治体からランダムに1つ選ぶ「自治体ガチャ」。"
    "範囲(全国・地方・都道府県)を選んで回すだけ。控除上限シミュレーターや予算おまかせガチャも無料・ログイン不要。"
)

# ====== ページ定義 ======
# (path, fragment, title, description, page_scripts, page_type)
# path: ""=トップ, "gacha" → /gacha/index.html
PAGES: list[dict] = [
    dict(path="", frag="home.html", title=f"{SITE_NAME}|ふるさと納税する自治体を、ガチャで決める",
         desc=DEFAULT_DESC, scripts=["/assets/js/pages/gacha-app.js"], ptype="home"),
    dict(path="gacha", frag="gacha.html", title=f"ふるさと納税 自治体ガチャ|全国{GACHA_POOL_STR}自治体からランダム抽選",
         desc=f"全国{GACHA_POOL_STR}自治体から、ふるさと納税の寄附先をランダムに1つ抽選。全国・地方・都道府県の範囲を選ぶだけで、無料で何度でも回せます。結果からそのまま返礼品もチェック。",
         scripts=["/assets/js/pages/gacha-app.js"], ptype="page"),
    dict(path="search", frag="search.html", title="返礼品をキーワードから探す",
         desc="欲しい返礼品が決まっている方向けの検索ページ。「鶏肉」「サーモン」「お米」などのキーワードで、楽天ふるさと納税の返礼品から候補を表示します。ガチャとあわせてどうぞ。",
         scripts=["/assets/js/pages/search.js"], ptype="page"),
    # 広告の主要リンク先。カード画像も予算ガチャ専用のものを使い、画像の文言とリンク先を一致させる
    dict(path="budget-gacha", frag="budget-gacha.html", title="予算おまかせガチャ",
         desc="予算を入れてカテゴリを選ぶだけ。予算を超えない返礼品の組み合わせをガチャが提案します。控除上限シミュレーターからの金額引き継ぎにも対応。",
         scripts=["/assets/js/pages/budget.js"], ptype="page", og_image=BUDGET_OG_IMAGE),
    dict(path="calculator", frag="calculator.html", title="控除上限額シミュレーター",
         desc="年収と家族構成を入れるだけで、ふるさと納税の控除上限額の目安を無料で試算。結果はそのまま予算おまかせガチャへ引き継げます。",
         scripts=["/assets/js/pages/calculator.js"], ptype="page"),
    # 共有結果ページ: URLに載った抽選結果を復元して表示する。検索結果には出さない
    # (個別の共有結果に検索需要は無く、大量の類似URLをsitemapに積む意味も無いため noindex)。
    dict(path="share/gacha", frag="share-gacha.html", title="共有された自治体ガチャの結果",
         desc="ふるガチャの自治体ガチャで出た寄附先候補の共有ページです。",
         scripts=["/assets/js/pages/share-gacha.js"], ptype="page", noindex=True),
    dict(path="share/budget", frag="share-budget.html", title="共有された予算おまかせガチャの結果",
         desc="ふるガチャの予算おまかせガチャで出た返礼品の組み合わせの共有ページです。",
         scripts=["/assets/js/pages/share-budget.js"], ptype="page", noindex=True),
    dict(path="favorites", frag="favorites.html", title="お気に入り",
         desc="ガチャで出会った自治体と返礼品のお気に入り一覧。データはこの端末の中だけに保存され、ログインは不要です。",
         scripts=["/assets/js/pages/favorites.js"], ptype="page", noindex=True),
    dict(path="history", frag="history.html", title="ガチャ履歴",
         desc="自治体ガチャ・予算おまかせガチャの履歴。データはこの端末の中だけに保存されます。",
         scripts=["/assets/js/pages/history.js"], ptype="page", noindex=True),
    dict(path="municipalities", frag="municipalities.html", title="掲載自治体一覧",
         desc="ふるガチャに掲載中の自治体一覧。地方や名前で絞り込んで、各自治体の返礼品ピックアップを見られます。",
         scripts=["/assets/js/pages/municipalities.js"], ptype="page"),
    dict(path="about", frag="about.html", title="ふるガチャとは",
         desc="ふるガチャは「寄附先が決められない」を楽しく解決する、ふるさと納税の自治体ガチャサービスです。運営方針・できることを紹介します。",
         scripts=[], ptype="page"),
    dict(path="how-to", frag="how-to.html", title="使い方ガイド",
         desc="ふるガチャの使い方をやさしく解説。自治体ガチャの回し方、予算おまかせガチャ、控除上限シミュレーター、お気に入り機能まで。",
         scripts=[], ptype="page"),
    dict(path="faq", frag="faq.html", title="よくある質問",
         desc="ふるガチャに関するよくある質問。料金、ログインの要否、寄附のしかた、控除上限、広告表記などについて回答します。",
         scripts=[], ptype="faq"),
    dict(path="contact", frag="contact.html", title="お問い合わせ",
         desc="ふるガチャへのお問い合わせ方法のご案内。", scripts=[], ptype="page"),
    dict(path="operator", frag="operator.html", title="運営者情報",
         desc="ふるガチャの運営者情報。", scripts=[], ptype="page"),
    dict(path="privacy", frag="privacy.html", title="プライバシーポリシー",
         desc="ふるガチャのプライバシーポリシー。取得する情報、localStorageの利用、外部サービスについて説明します。", scripts=[], ptype="page"),
    dict(path="terms", frag="terms.html", title="利用規約",
         desc="ふるガチャの利用規約。", scripts=[], ptype="page"),
    dict(path="disclaimer", frag="disclaimer.html", title="免責事項",
         desc="ふるガチャの免責事項。控除額の試算は目安であり、掲載情報の正確性・リンク先での取引について保証しません。", scripts=[], ptype="page"),
    dict(path="ad-policy", frag="ad-policy.html", title="広告掲載方針",
         desc="ふるガチャの広告掲載方針。楽天アフィリエイトの利用とPR表記の考え方について説明します。", scripts=[], ptype="page"),
    dict(path="cookie-policy", frag="cookie-policy.html", title="Cookie・ローカルストレージについて",
         desc="ふるガチャにおけるCookieおよびlocalStorageの利用について説明します。", scripts=[], ptype="page"),
    # ガイド
    dict(path="guide", frag="guide-index.html", title="ふるさと納税ガイド",
         desc="ふるさと納税の仕組み、控除上限額、ワンストップ特例、確定申告、よくある失敗まで。初めてでも迷わないガイド記事集。",
         scripts=[], ptype="page"),
]

ARTICLES = [
    ("furusato-random", f"ふるさと納税をランダムで選ぶ|全国{GACHA_POOL_STR}自治体からガチャで決定",
     f"寄附先が多すぎて決められないなら、ランダムという選び方。全国{GACHA_POOL_STR}自治体を対象に、全国・地方・都道府県から範囲を指定してガチャで1つ抽選できます。無料・ログイン不要で何度でも。"),
    ("what-is-furusato", "ふるさと納税とは?仕組みを3分でやさしく解説",
     "寄附・控除・返礼品の関係と自己負担2,000円の意味、2025年10月のポイント付与禁止まで。初めての人向けに仕組みだけを最短で解説します。"),
    ("deduction-limit", "控除上限額とは?自分の上限を知らずに始めてはいけない理由",
     "ふるさと納税の「上限」の正体と決まり方をやさしく解説。上限を超えるとどうなるか、目安の調べ方も。"),
    ("one-stop", "ワンストップ特例制度とは?条件・期限・やり方",
     "確定申告なしで控除を受けられるワンストップ特例。使える条件、翌年1月10日の期限、申請の流れと注意点をまとめました。"),
    ("kakutei-shinkoku", "ふるさと納税の確定申告ガイド|必要な人・やり方・期限",
     "6自治体以上に寄附した人や医療費控除を受ける人は確定申告が必要。証明書の集め方からe-Taxまでの流れを解説。"),
    ("common-mistakes", "ふるさと納税でよくある失敗7選と防ぎ方",
     "上限超過、名義ミス、ワンストップの出し忘れ…。ありがちな失敗を先に知って、損しないふるさと納税を。"),
    ("choose-by-municipality", "「返礼品から選ぶ」をやめて「自治体から選ぶ」という考え方",
     "比較疲れしていませんか。自治体を起点に選ぶと、ふるさと納税はもっと楽しく、意味のあるものになります。"),
    ("cant-decide", "ふるさと納税が決められない・選べないときの3つの決め方",
     "どこにするか決められないのは選択肢が多すぎるから。範囲だけ決めてランダムに任せる/予算から逆算する/テーマで選ぶ——比較疲れせずに今日決めるための実践ガイド。"),
    ("budget-first", "予算から考えるふるさと納税|上限を余らせないコツ",
     "先に予算(=上限の目安)を決めてから返礼品を組む逆転の発想。予算内おまかせガチャの活用法も。12月に慌てないための計画の立て方。"),
]
for slug, t, d in ARTICLES:
    PAGES.append(dict(path=f"guide/{slug}", frag=f"guide-{slug}.html", title=t, desc=d, scripts=[], ptype="article"))

PAGES.append(dict(path="404.html", frag="404.html", title="ページが見つかりません",
                  desc="お探しのページは見つかりませんでした。", scripts=[], ptype="404", noindex=True))

NAV = [
    ("/about/", "ふるガチャとは"),
    ("/gacha/", "自治体ガチャ"),
    ("/budget-gacha/", "予算ガチャ"),
    ("/search/", "返礼品検索"),
    ("/calculator/", "シミュレーター"),
    ("/municipalities/", "自治体一覧"),
    ("/guide/", "ガイド"),
    ("/faq/", "FAQ"),
]

LOGO_SVG = """<svg class="brand__logo" viewBox="0 0 64 64" aria-hidden="true" focusable="false"><circle cx="32" cy="24" r="19" fill="#EAF6FF" stroke="#BFDCE8" stroke-width="2"/><circle cx="25" cy="20" r="5.5" fill="#EF6351"/><circle cx="37" cy="17" r="5" fill="#FFC93C"/><circle cx="40" cy="27" r="5.5" fill="#7EC8E3"/><circle cx="28" cy="30" r="5" fill="#FFFFFF" stroke="#E3D9C2"/><rect x="12" y="36" width="40" height="22" rx="8" fill="#2E7D46"/><rect x="20" y="41" width="24" height="9" rx="4.5" fill="#FBF4E4"/><circle cx="32" cy="45.5" r="3" fill="#B9C3CC"/><rect x="24" y="53" width="16" height="4" rx="2" fill="#1E4027"/></svg>"""

def header_html(active_path: str) -> str:
    items = []
    for href, label in NAV:
        cur = ' aria-current="page"' if (
            active_path == href.strip("/") or
            (href == "/guide/" and active_path.startswith("guide"))
        ) else ""
        cls = ' class="nav-cta"' if href == "/gacha/" else ""
        items.append(f'<li{cls}><a href="{href}"{cur}>{label}</a></li>')
    return f"""<header class="site-header">
  <div class="site-header__inner">
    <a class="brand" href="/">{LOGO_SVG}<span><span class="brand__name">{SITE_NAME}</span><span class="brand__tag">{TAGLINE_HTML}</span></span></a>
    <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="site-nav" aria-label="メニューを開く">☰<span class="nav-toggle__label"> メニュー</span></button>
    <nav id="site-nav" class="site-nav" aria-label="サイト内メニュー"><ul>{''.join(items)}</ul></nav>
    <button id="se-toggle" class="se-toggle" type="button" aria-pressed="true" aria-label="効果音をオフにする"><span class="se-toggle__icon" aria-hidden="true">🔊</span><span class="se-toggle__label">SE</span></button>
  </div>
</header>"""

FOOTER = f"""<footer class="site-footer">
  <div class="container">
    <div class="footer-grid">
      <div>
        <p class="footer-brand">🎰 {SITE_NAME}</p>
        <p class="footer-note">{TAGLINE_HTML}<br>ふるさと納税する自治体を、ガチャで決めるサービスです。当サイトは特定の自治体・事業者の公式サイトではありません。</p>
        <p class="footer-note">当サイトのリンクには広告(楽天アフィリエイト)を含みます。<br><a href="https://developers.rakuten.com/" target="_blank">Supported by Rakuten Developers</a></p>
      </div>
      <div>
        <h3>あそぶ</h3>
        <ul>
          <li><a href="/gacha/">自治体ガチャ</a></li>
          <li><a href="/budget-gacha/">予算おまかせガチャ</a></li>
          <li><a href="/calculator/">控除上限シミュレーター</a></li>
          <li><a href="/favorites/">お気に入り</a></li>
          <li><a href="/history/">ガチャ履歴</a></li>
          <li><a href="/municipalities/">掲載自治体一覧</a></li>
        </ul>
      </div>
      <div>
        <h3>まなぶ</h3>
        <ul>
          <li><a href="/about/">ふるガチャとは</a></li>
          <li><a href="/how-to/">使い方ガイド</a></li>
          <li><a href="/guide/">ふるさと納税ガイド</a></li>
          <li><a href="/faq/">よくある質問</a></li>
        </ul>
      </div>
      <div>
        <h3>サイト情報</h3>
        <ul>
          <li><a href="/operator/">運営者情報</a></li>
          <li><a href="/contact/">お問い合わせ</a></li>
          <li><a href="/privacy/">プライバシーポリシー</a></li>
          <li><a href="/terms/">利用規約</a></li>
          <li><a href="/disclaimer/">免責事項</a></li>
          <li><a href="/ad-policy/">広告掲載方針</a></li>
          <li><a href="/cookie-policy/">Cookieについて</a></li>
        </ul>
      </div>
    </div>
    <div class="footer-bottom">
      <p>控除上限額の試算はあくまで目安です。正確な金額は税理士等の専門家または国税庁・お住まいの自治体にご確認ください。</p>
      <p>© <span data-year>2026</span> {SITE_NAME}</p>
    </div>
  </div>
</footer>"""


def canonical(path: str) -> str:
    if path == "404.html":
        return f"{SITE_ORIGIN}/404.html"
    return f"{SITE_ORIGIN}/" + (f"{path}/" if path else "")


def breadcrumb(page) -> tuple[str, str]:
    """(html, jsonld) — トップ以外に表示"""
    if page["path"] in ("", "404.html"):
        return "", ""
    crumbs = [("ホーム", "/")]
    if page["path"].startswith("guide/"):
        crumbs.append(("ふるさと納税ガイド", "/guide/"))
    crumbs.append((page["title"], None))
    lis = []
    ld_items = []
    for i, (label, href) in enumerate(crumbs, 1):
        short = label if len(label) <= 22 else label[:21] + "…"
        lis.append(f'<li><a href="{href}">{short}</a></li>' if href else f"<li>{short}</li>")
        item = {"@type": "ListItem", "position": i, "name": label}
        if href:
            item["item"] = SITE_ORIGIN + href
        ld_items.append(item)
    html = f'<nav class="breadcrumb container" aria-label="現在地"><ol>{"".join(lis)}</ol></nav>'
    ld = json.dumps({"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": ld_items},
                    ensure_ascii=False)
    return html, f'<script type="application/ld+json">{ld}</script>'


def jsonld_for(page) -> str:
    blocks = []
    if page["ptype"] == "home":
        blocks.append({
            "@context": "https://schema.org", "@type": "WebSite",
            "name": SITE_NAME, "url": SITE_ORIGIN + "/",
            "description": DEFAULT_DESC, "inLanguage": "ja",
        })
        blocks.append({
            "@context": "https://schema.org", "@type": "Organization",
            "name": SITE_NAME, "url": SITE_ORIGIN + "/",
            # Organization のロゴ用途。ページ個別のカード画像ではなく常に共通画像を指す
            "logo": SITE_ORIGIN + DEFAULT_OG_IMAGE,
        })
    if page["ptype"] == "article":
        blocks.append({
            "@context": "https://schema.org", "@type": "Article",
            "headline": page["title"],
            "description": page["desc"],
            "datePublished": PUBLISHED, "dateModified": lastmod_for(page),
            "inLanguage": "ja",
            "mainEntityOfPage": canonical(page["path"]),
            "author": {"@type": "Organization", "name": f"{SITE_NAME}編集部"},
            "publisher": {"@type": "Organization", "name": SITE_NAME,
                          # publisher のロゴ用途。こちらも共通画像で固定する
                          "logo": {"@type": "ImageObject", "url": SITE_ORIGIN + DEFAULT_OG_IMAGE}},
        })
    return "".join(f'<script type="application/ld+json">{json.dumps(b, ensure_ascii=False)}</script>' for b in blocks)


INCLUDE_RE = re.compile(r"\{\{include:([\w.\-]+)\}\}")

def load_fragment(name: str, depth=0) -> str:
    if depth > 4:
        raise RuntimeError("include too deep")
    text = (CONTENT / name).read_text(encoding="utf-8")
    text = INCLUDE_RE.sub(lambda m: load_fragment(m.group(1), depth + 1), text)
    return text


def render(page) -> str:
    body = load_fragment(page["frag"])
    body = (body
            .replace("{{OPERATOR_NAME}}", OPERATOR_NAME)
            .replace("{{CONTACT_EMAIL}}", CONTACT_EMAIL)
            .replace("{{SITE_ORIGIN}}", SITE_ORIGIN))
    for key, value in designation_snippets().items():
        body = body.replace(key, value)
    leftover = re.search(r"\{\{[^}]*\}\}", body)
    if leftover:   # 置換漏れ(綴り違いなど)をそのまま公開しない
        raise SystemExit(f"{page['frag']}: 未置換のプレースホルダがあります: {leftover.group(0)}")
    crumb_html, crumb_ld = breadcrumb(page)
    robots = '<meta name="robots" content="noindex">' if page.get("noindex") else ""
    scripts = "".join(f'<script type="module" src="{js_asset(s)}"></script>' for s in ["/assets/js/main.js", *page["scripts"]])
    og_type = "article" if page["ptype"] == "article" else "website"
    title = page["title"] if page["ptype"] == "home" else f'{page["title"]}|{SITE_NAME}'
    # og:image と twitter:image は必ず同じURLを出す(食い違うとXとその他で別の画像が出る)
    og_image = SITE_ORIGIN + page.get("og_image", DEFAULT_OG_IMAGE)
    return f"""<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<meta name="description" content="{page['desc']}">
{robots}<link rel="canonical" href="{canonical(page['path'])}">
<meta property="og:site_name" content="{SITE_NAME}">
<meta property="og:type" content="{og_type}">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{page['desc']}">
<meta property="og:url" content="{canonical(page['path'])}">
<meta property="og:image" content="{og_image}">
<meta property="og:image:width" content="{OG_IMAGE_W}">
<meta property="og:image:height" content="{OG_IMAGE_H}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="{og_image}">
<meta name="theme-color" content="#2E7D46">
<meta name="furugacha-build" content="{ASSET_VERSION}">
<meta name="google-adsense-account" content="ca-pub-6256751733136266">
<link rel="icon" href="{asset("/assets/img/favicon.svg")}" type="image/svg+xml">
<link rel="stylesheet" href="{asset("/assets/css/style.css")}">
{jsonld_for(page)}{crumb_ld}
</head>
<body>
<a class="skip-link" href="#main">本文へスキップ</a>
{header_html(page['path'])}
{crumb_html}
<main id="main">
{body}
</main>
{FOOTER}
{scripts}
</body>
</html>
"""


def main() -> None:
    sync_versioned_js()   # HTMLが参照するリリース単位JSツリーを先に用意する
    written = []
    for page in PAGES:
        html = render(page)
        if page["path"] == "404.html":
            out = PUBLIC / "404.html"
        else:
            out = PUBLIC / page["path"] / "index.html" if page["path"] else PUBLIC / "index.html"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(html, encoding="utf-8")
        written.append(str(out.relative_to(PUBLIC)))

    # sitemap.xml
    urls = []
    for page in PAGES:
        if page.get("noindex") or page["path"] == "404.html":
            continue
        pr = "1.0" if page["path"] == "" else ("0.8" if page["ptype"] in ("page", "faq") else "0.6")
        urls.append(f"  <url><loc>{canonical(page['path'])}</loc><lastmod>{lastmod_for(page)}</lastmod><priority>{pr}</priority></url>")
    sitemap = ('<?xml version="1.0" encoding="UTF-8"?>\n'
               '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
               + "\n".join(urls) + "\n</urlset>\n")
    (PUBLIC / "sitemap.xml").write_text(sitemap, encoding="utf-8")

    (PUBLIC / "robots.txt").write_text(
        # noindexページはmetaで制御する(Disallowと併用するとクローラがnoindexを読めないため両立させない)
        f"User-agent: *\nAllow: /\n\nSitemap: {SITE_ORIGIN}/sitemap.xml\n",
        encoding="utf-8")

    print(f"generated {len(written)} pages + sitemap.xml + robots.txt")
    for w in written:
        print("  -", w)


if __name__ == "__main__":
    main()
