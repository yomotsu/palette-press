# プロジェクト概要

PalettePress: 画像を減色して、パレット形式の JPEG XL / PNG-8 に変換するブラウザ用ツール。Vite + 素の JS。GitHub Pages で公開（https://yomotsu.github.io/palette-press/ 、リポジトリ yomotsu/palette-press）。

UI と操作は姉妹プロジェクト JXLPress（`../jxl-converter`）に合わせている。レイアウト、ラベル、キーボードショートカット、プレビュー（モーダル、比較ハンドル、ズーム、パン）は JXLPress を基準にし、変えるときも JXLPress と揃える。

使い方・仕組み・開発コマンドは README.md にある。ここには README にない判断と注意点だけを書く。

## ファイル構成

- `index.html`, `src/main.js`: UI（一覧、設定、プレビュー、書き出し）。`src/style.css` は JXLPress の style.css が土台
- `src/worker.js`: デコード → 減色 → エンコードを行う Web Worker。`convert` と `preview` の 2 つのジョブ。プレビュー用の Worker はデコード済み画像をキャッシュし、閉じると terminate してメモリを解放する
- `src/pool.mjs`: Worker プール（最大 4、`hardwareConcurrency - 1`）。中止は実行中の Worker を terminate する
- `src/files.mjs`: 対応拡張子、フォルダのドロップ、出力名、ZIP 内の名前の重複回避
- `src/palette-order.mjs`: プレビューのパレットの表示順（OKLCH の色相順）。ファイル内の並びとは別
- `src/i18n.mjs`: ja / en（navigator.languages で決める）
- `src/lib/`: 減色、エンコーダ、デコーダ、ヘッダ読み取り
  - `palette.mjs`, `remap.mjs`, `mediancut.mjs`, `color-space.mjs`, `colors.mjs`, `jxl-input.mjs`: pngquant にならった減色（別セッションが書いた）
  - `png8.mjs`（PNG-8 エンコーダ）、`netpbm.mjs`（PBM/PGM/PPM/PAM/PFM/PGX）、`heif.mjs`（libheif-js）、`jxl-tool.mjs`（cjxl/djxl の実行）、`image-size.mjs`（JXL / HEIF / Netpbm / PGX のヘッダから寸法を読む）
- `vendor/cjxl/wasm/`: cjxl / djxl の WASM。git 管理外。`npm run build-cjxl-wasm` で作るか、`../jxl-converter/vendor/cjxl/wasm/` からコピーする（libjxl v0.13.0、シングルスレッド版）

## 仕様（ユーザーの決定事項）

- 出力形式: JPEG XL / PNG-8。設定パネルの一番上に置く。形式ごとの説明と設定（JPEG XL は Effort）は `.FormatOptions` の同じ grid セルに重ね、選んでいない方を `visibility: hidden` にする。形式を切り替えても下の「減色」の位置が動かないようにするため
- 色数の上限: PNG-8 は 256、JPEG XL は 512（`colors.mjs` の `MAX_COLORS`）。初期値は 256
- PNG-8 の色数スライダーは等間隔（比例）で、2 のべき乗に吸着する。矢印キーで倍・半分にする。数値欄は任意の数を受け付ける
- JPEG XL から PNG-8 に切り替えたら、色数を 2 のべき乗に切り上げる（256 で頭打ち）
- JXL は `-d 0` 固定。エフォートは JPEG XL 選択時だけ表示する select で 5〜10（初期値 10）。1〜4 も選択肢に出すが disabled にする（理由は設計経緯）。256 色以下は PNG-8、それより多いときは PAM で cjxl に渡し、`--modular_palette_colors=<上限>` を付ける
- 減色の方式は固定（選択肢なし）。ディザリングはオン・オフのみ（初期値オン）
- 色数はどのファイルも同じで、パレットはファイルごとに作る
- パレットはプレビューのときだけ表示する。プレビューは一覧の「プレビュー」から開く（JXLPress と同じ）
- 一覧の画像名セルの一番下に `w000 x h000` を小さくグレーで表示する
- 一番下のボタンは「変換」、タイトルの右にバージョン（package.json の version）、WebNotice は設定パネルの下端に置く
- 形式の説明文に色数は書かない。色数とディザリングに説明文は付けない

## 設計経緯

- 最初は image-q で減色していたが、画素ごとに JS オブジェクトを作るため 48MP の写真で止まった。いまは pngquant 方式の自前実装で、image-q は依存から外した
- JXL の高速化を検討した結果（1200×800 の写真で計測）:
  - `-e 10` はスレッドを増やしても速くならない（0/2/4/8 スレッドで同じ時間）。マルチスレッド版の WASM と COOP/COEP（サービスワーカー）は導入していない
  - `-e 9 -g 3` は約 8 倍速く、サイズ差は 0〜5% だったが、ユーザーは `-e 10` を維持すると決めた。その後、エフォートを入力できるようにした（初期値は 10 のまま）
- JXL の上限を 1024 → 512 にした。1024 色（398 KB、PSNR 42.6 dB）は通常の非可逆 JXL `-d 1`（147 KB、41.7 dB）に負けるため
- `-e 1` のパレットについて: libjxl の高速ロスレス経路はパレットを使えるが、512 色以下で、かつ色が 16 bit ハッシュで衝突しないときに限る。256 色でもおよそ 4 割の確率で使われない
- e2〜e4 は、8 グループ（256px 角）を超える画像ではグループ単位の streaming モードになり、パレットを試さない（`enc_modular.cc` の `speed_tier < kCheetah`）。小さい画像では使う。e5 以上はどの大きさでも使う。このため選べるエフォートを 5〜10 にした

## 注意事項

- `src/lib/` の減色まわり（`palette.mjs`, `remap.mjs`, `mediancut.mjs`, `color-space.mjs`, `colors.mjs`, `jxl-input.mjs` とそのテスト）は別セッション（palette-press-8e）の担当だった。変更するときはそのセッションと調整するか、ユーザーに確認する
- Emscripten のツールは EXIT_RUNTIME 付きなので、実行ごとに新しいインスタンスを作る（コンパイル済みモジュールは使い回す）。Node では失敗時に `process.exitCode` が書き換わるため、テストで戻している
- `quantize()` の `indices` は 256 色を超えると Uint16Array になる。`encodePng8` は 256 色まで
- サムネイルの `<img>` に `loading="lazy"` を付けない。`hidden` のままでは読み込まれず、サムネイルも寸法も出ない
- HEIF の寸法は先頭 64 KB だけ読む。meta がそれより後ろにある場合は、プレビューか変換のあとに埋まる
- JXL の orientation による寸法の入れ替えは実装済みだが、回転した JXL のテストはない
- このセッションの設定では `git push` が拒否される。push はユーザーが行う
- GitHub Actions（`.github/workflows/pages.yml`）は main への push で WASM ビルド（キャッシュあり）→ テスト → ビルド → Pages 公開を行う
