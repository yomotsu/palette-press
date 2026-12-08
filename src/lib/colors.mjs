export const MIN_COLORS = 2;

// PNG-8 palettes stop at 256 entries; libjxl stores up to 1024 colors as a palette.
const MAX_COLORS = { png: 256, jxl: 1024 };

export function maxColorsFor( format ) {

	return MAX_COLORS[ format ] ?? MAX_COLORS.png;

}

export function clampColors( value, format ) {

	const max = maxColorsFor( format );
	const colors = Math.round( Number( value ) );
	if ( ! Number.isFinite( colors ) ) return max;
	return Math.min( max, Math.max( MIN_COLORS, colors ) );

}
