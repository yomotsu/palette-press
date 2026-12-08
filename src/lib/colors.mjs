export const MIN_COLORS = 2;

// PNG-8 palettes stop at 256 entries. JPEG XL could store more; the app caps it at 512.
const MAX_COLORS = { png: 256, jxl: 512 };

export function maxColorsFor( format ) {

	return MAX_COLORS[ format ] ?? MAX_COLORS.png;

}

export function clampColors( value, format ) {

	const max = maxColorsFor( format );
	const colors = Math.round( Number( value ) );
	if ( ! Number.isFinite( colors ) ) return max;
	return Math.min( max, Math.max( MIN_COLORS, colors ) );

}
