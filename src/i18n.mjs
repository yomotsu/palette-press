const messages = {
	en: {
		'app.tagline': 'Reduce colors and save as palette-based JPEG XL or PNG-8',
		'drop.title': 'Drop an image here',
		'drop.subtitle': 'or click to choose, or paste',
		'drop.formats': 'PNG / JPEG / GIF / WebP / AVIF / HEIC / JPEG XL / PPM and more',
		'settings.colors': 'Colors',
		'settings.quantizer': 'Palette',
		'settings.dither': 'Dithering',
		'settings.format': 'Output',
		'settings.effort': 'JXL effort',
		'quantizer.wuquant': 'Wu (fast, balanced)',
		'quantizer.neuquant': 'NeuQuant',
		'quantizer.rgbquant': 'RGBQuant',
		'dither.none': 'None',
		'dither.floyd-steinberg': 'Floyd–Steinberg',
		'dither.atkinson': 'Atkinson',
		'dither.jarvis': 'Jarvis',
		'dither.stucki': 'Stucki',
		'dither.burkes': 'Burkes',
		'dither.sierra': 'Sierra',
		'dither.sierra-lite': 'Sierra Lite',
		'effort.hint': 'Higher is smaller but slower',
		'button.preview': 'Preview',
		'button.download': 'Download',
		'button.choose': 'Choose image',
		'status.loading': 'Loading image…',
		'status.quantizing': 'Reducing colors… {progress}%',
		'status.encoding': 'Encoding {format}…',
		'status.stale': 'Settings changed. Press Preview to update.',
		'status.exact': 'The image already had {count} colors or fewer, so no colors were merged.',
		'stats.source': 'Original',
		'stats.output': 'Output',
		'stats.colors': 'Colors',
		'viewer.original': 'Original',
		'viewer.reduced': 'Reduced',
		'viewer.fit': 'Fit',
		'palette.title': 'Palette',
		'palette.empty': 'Press Preview to build the palette.',
		'palette.copied': 'Copied {hex}',
		'error.load': 'Could not open this image: {error}',
		'error.process': 'Processing failed: {error}',
		'footer.licenses': 'Licenses',
	},
	ja: {
		'app.tagline': '減色してパレット形式の JPEG XL / PNG-8 に圧縮',
		'drop.title': '画像をここにドロップ',
		'drop.subtitle': 'クリックして選択、またはペーストもできます',
		'drop.formats': 'PNG / JPEG / GIF / WebP / AVIF / HEIC / JPEG XL / PPM など',
		'settings.colors': '色数',
		'settings.quantizer': 'パレット生成',
		'settings.dither': 'ディザリング',
		'settings.format': '出力形式',
		'settings.effort': 'JXL エフォート',
		'quantizer.wuquant': 'Wu（高速・標準）',
		'quantizer.neuquant': 'NeuQuant',
		'quantizer.rgbquant': 'RGBQuant',
		'dither.none': 'なし',
		'dither.floyd-steinberg': 'Floyd–Steinberg',
		'dither.atkinson': 'Atkinson',
		'dither.jarvis': 'Jarvis',
		'dither.stucki': 'Stucki',
		'dither.burkes': 'Burkes',
		'dither.sierra': 'Sierra',
		'dither.sierra-lite': 'Sierra Lite',
		'effort.hint': '大きいほど小さくなりますが時間がかかります',
		'button.preview': 'プレビュー',
		'button.download': 'ダウンロード',
		'button.choose': '画像を選択',
		'status.loading': '画像を読み込み中…',
		'status.quantizing': '減色中… {progress}%',
		'status.encoding': '{format} に圧縮中…',
		'status.stale': '設定が変わりました。プレビューで更新してください。',
		'status.exact': '元画像が {count} 色以下のため、色はそのまま使っています。',
		'stats.source': '元画像',
		'stats.output': '出力',
		'stats.colors': '色数',
		'viewer.original': '元画像',
		'viewer.reduced': '減色後',
		'viewer.fit': '全体',
		'palette.title': 'パレット',
		'palette.empty': 'プレビューするとパレットが表示されます。',
		'palette.copied': '{hex} をコピーしました',
		'error.load': '画像を開けませんでした: {error}',
		'error.process': '処理に失敗しました: {error}',
		'footer.licenses': 'ライセンス',
	},
};

export const locale = ( navigator.languages || [ navigator.language ] ).some( ( language ) => /^ja\b/i.test( language ) ) ? 'ja' : 'en';

export function t( key, values = {} ) {

	const template = messages[ locale ][ key ] ?? messages.en[ key ] ?? key;
	return template.replace( /\{(\w+)\}/g, ( match, name ) => ( name in values ? String( values[ name ] ) : match ) );

}

export function translateDocument( root = document ) {

	document.documentElement.lang = locale;
	for ( const element of root.querySelectorAll( '[data-i18n]' ) ) element.textContent = t( element.dataset.i18n );

}
