# PalettePress

画像を減色して、パレット形式の JPEG XL / PNG-8 に圧縮するブラウザ用ツールです。処理はすべてブラウザ内で行い、画像はどこにも送信しません。

https://yomotsu.github.io/palette-press/

## 使い方

1. 画像かフォルダをドロップする（「画像を追加」から選ぶ、ペーストするのでも可）。一覧に並ぶ
2. 右の設定で色数（2〜256）、パレット生成の方式、ディザリング、出力形式（JPEG XL / PNG-8）を選ぶ
3. 一覧の「プレビュー」で、その画像の減色結果とパレットを確かめる。プレビューを開いたまま設定を変えると、その場で作り直す
4. チェックを付けた画像を「書き出し」（Enter）で変換する。色数はどの画像も同じで、パレットは画像ごとに作る
5. 行の「↓」で 1 枚ずつ、「まとめて ZIP で保存」で一括で保存する

JPEG XL は可逆・最大エフォート（`-d 0 -e 10`）で保存します。大きな画像は時間がかかります。

プレビューは JXLPress と同じ操作です。境目のハンドルをドラッグして比べ、ホイールやボタンで拡大縮小し、ドラッグで移動します。パレットの色をクリックすると、その色のカラーコードをコピーします。

入力形式は PNG / APNG / GIF / JPEG / HEIC / HEIF / WebP / AVIF / BMP / ICO / PPM / PGM / PBM / PNM / PAM / PFM / PGX / JPEG XL です。アニメーション画像は最初のフレームだけを使います。

## 仕組み

- デコード: ブラウザが読める形式は `createImageBitmap`、JPEG XL は djxl（WASM）、HEIC / HEIF は libheif-js（WASM）、Netpbm / PFM / PGX は自前のデコーダ
- パレット生成: [image-q](https://github.com/ibezkrovnyi/image-quantization)（Wu / NeuQuant / RGBQuant）。大きな画像は最大 約100万画素を標本にしてパレットを作る
- 色の割り当てとディザリング: 自前の実装（`src/lib/remap.mjs`）。Floyd–Steinberg / Atkinson / Jarvis / Stucki / Burkes / Sierra / Sierra Lite をセルペンタイン走査で行う
- PNG-8: 自前のエンコーダ（`src/lib/png8.mjs`）。色数に合わせて 1 / 2 / 4 / 8 bit を選び、半透明の色だけ tRNS に書き、[fflate](https://github.com/101arrowz/fflate) のレベル 9 で圧縮する
- JPEG XL: 減色した PNG-8 を cjxl（WASM）で可逆・最大エフォート（`-d 0 -e 10`）で圧縮する。libjxl のモジュラーモードが少ない色数を検出して、パレット変換で保存する

処理は Web Worker で行い、書き出しは最大 4 つの Worker で並列に進めます。GitHub Pages では COOP / COEP ヘッダーを送れないため、cjxl / djxl はシングルスレッド版を使います。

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
