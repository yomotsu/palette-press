# PalettePress

画像を減色して、パレット形式の JPEG XL / PNG-8 に圧縮するブラウザ用ツールです。処理はすべてブラウザ内で行い、画像はどこにも送信しません。

https://yomotsu.github.io/palette-press/

## 使い方

1. 画像をドロップ（クリックして選択、ペーストも可）
2. 色数（2〜256）、パレット生成の方式、ディザリングを選ぶ
3. 「プレビュー」（Enter）で減色後の画像とパレットを表示
4. 出力形式（JPEG XL / PNG-8）を選んでダウンロード

プレビューは元画像と減色後の画像を左右に並べて表示し、画像をドラッグすると境目を動かせます。パレットの色をクリックすると、その色のカラーコードをコピーします。

入力形式は PNG / APNG / GIF / JPEG / HEIC / HEIF / WebP / AVIF / BMP / ICO / PPM / PGM / PBM / PNM / PAM / PFM / PGX / JPEG XL です。アニメーション画像は最初のフレームだけを使います。

## 仕組み

- デコード: ブラウザが読める形式は `createImageBitmap`、JPEG XL は djxl（WASM）、HEIC / HEIF は libheif-js（WASM）、Netpbm / PFM / PGX は自前のデコーダ
- パレット生成: [image-q](https://github.com/ibezkrovnyi/image-quantization)（Wu / NeuQuant / RGBQuant）。大きな画像は最大 約100万画素を標本にしてパレットを作る
- 色の割り当てとディザリング: 自前の実装（`src/lib/remap.mjs`）。Floyd–Steinberg / Atkinson / Jarvis / Stucki / Burkes / Sierra / Sierra Lite をセルペンタイン走査で行う
- PNG-8: 自前のエンコーダ（`src/lib/png8.mjs`）。色数に合わせて 1 / 2 / 4 / 8 bit を選び、半透明の色だけ tRNS に書き、[fflate](https://github.com/101arrowz/fflate) のレベル 9 で圧縮する
- JPEG XL: 減色した PNG-8 を cjxl（WASM）で可逆圧縮（`-d 0`）する。libjxl のモジュラーモードが少ない色数を検出して、パレット変換で保存する

処理は Web Worker で行います。GitHub Pages では COOP / COEP ヘッダーを送れないため、cjxl / djxl はシングルスレッド版を使います。

## 開発

```sh
npm install
npm run build-cjxl-wasm   # cjxl / djxl の WASM をビルド（emsdk などを .build-cjxl-wasm/ に入れる）
npm run dev
npm test
npm run build             # dist/ に出力
```

`build-cjxl-wasm` には git、curl、python3 が必要です。WASM は `vendor/cjxl/wasm/` に出力され、リポジトリには含めません。

`main` へのプッシュで GitHub Actions が WASM をビルド（キャッシュあり）、テスト、ビルドを行い、GitHub Pages に公開します。

## ライセンス

MIT。同梱するサードパーティのソフトウェアのライセンスは [public/licenses/THIRD_PARTY_NOTICES.txt](public/licenses/THIRD_PARTY_NOTICES.txt) にあります。HEIC / HEIF のデコードに使う libheif-js（libheif / libde265 を含む）は LGPL-3.0 で、改変せずに別ファイルとして配信しています。
