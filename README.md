# PalettePress

画像を減色して、パレット形式の JPEG XL / PNG-8 に圧縮するブラウザ用ツールです。処理はすべてブラウザ内で行い、画像はどこにも送信しません。

https://yomotsu.github.io/palette-press/

## 使い方

1. 画像かフォルダをドロップする（「画像を追加」から選ぶ、ペーストするのでも可）。一覧に並ぶ
2. 右の設定で形式（JPEG XL / PNG-8）、色数（PNG-8 は 2〜256、JPEG XL は 2〜512）、ディザリングの有無を選ぶ
3. 一覧の「プレビュー」で、その画像の減色結果とパレットを確かめる。プレビューを開いたまま設定を変えると、その場で作り直す
4. チェックを付けた画像を「変換」（Enter）で変換する。色数はどの画像も同じで、パレットは画像ごとに作る
5. 行の「↓」で 1 枚ずつ、「まとめて ZIP で保存」で一括で保存する

JPEG XL は最大 512 色まで使え、可逆（`-d 0`）で保存します。エフォート（1〜10、初期値 10）を選べ、大きいほど小さくなりますが時間がかかります。

プレビューは JXLPress と同じ操作です。境目のハンドルをドラッグして比べ、ホイールやボタンで拡大縮小し、ドラッグで移動します。パレットの色をクリックすると、その色のカラーコードをコピーします。

### キーボードショートカット

| キー | 動作 |
|---|---|
| ⌘ / Ctrl + O | 画像を追加 |
| ⌘ / Ctrl + A | すべて選択（すべて選択済みなら選択を解除） |
| ⌘ / Ctrl + Backspace、Delete / Backspace | 選択した画像を一覧から削除 |
| ⇧ + ⌘ / Ctrl + Backspace | すべて削除 |
| ⌘ / Ctrl + V | クリップボードの画像を追加 |
| Enter | 選択した画像を変換 |
| Esc | プレビューを閉じる |
| + / − / 0 / 1 | プレビューの拡大 / 縮小 / 全体 / 100% |

入力形式は PNG / APNG / GIF / JPEG / HEIC / HEIF / WebP / AVIF / BMP / ICO / PPM / PGM / PBM / PNM / PAM / PFM / PGX / JPEG XL です。アニメーション画像は最初のフレームだけを使います。

## 仕組み

- デコード: ブラウザが読める形式は `createImageBitmap`、JPEG XL は djxl（WASM）、HEIC / HEIF は libheif-js（WASM）、Netpbm / PFM / PGX は自前のデコーダ
- 減色: pngquant にならった自前の実装（`src/lib/palette.mjs` ほか）。方式は固定
  - 色空間: アルファを乗算し、sRGB を線形寄りにして、チャンネルごとに見えやすさの重みを付ける。黒と白の両方の背景で差を測る（`color-space.mjs`）
  - パレット: 重み付きヒストグラムをメディアンカットで分け、k-means で詰め、色を割り当てるときに全画素でもう一度 k-means で寄せる（`mediancut.mjs`）
  - ディザリング: オン・オフのみ。Floyd–Steinberg の強さを場所ごとに変え、帯が出やすいなめらかな部分は強く、輪郭やノイズの部分は弱くする（`remap.mjs`）
- PNG-8: 自前のエンコーダ（`src/lib/png8.mjs`）。色数に合わせて 1 / 2 / 4 / 8 bit を選び、半透明の色だけ tRNS に書き、[fflate](https://github.com/101arrowz/fflate) のレベル 9 で圧縮する
- JPEG XL: 減色した画像を cjxl（WASM）で可逆（`-d 0`、エフォートは設定値）で圧縮する。256 色までは PNG-8、それより多いときは PAM で cjxl に渡し、`--modular_palette_colors=512` で libjxl にパレット変換を使わせる

処理は Web Worker で行い、変換は最大 4 つの Worker で並列に進めます。GitHub Pages では COOP / COEP ヘッダーを送れないため、cjxl / djxl はシングルスレッド版を使います。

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
