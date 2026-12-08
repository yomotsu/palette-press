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

// The PNG-8 slider moves through powers of two (2, 4, … 256): its value is the exponent.
// The JPEG XL slider is linear. The number field accepts any count either way.
export function sliderRangeFor( format ) {

	if ( format === 'png' ) return { min: 1, max: Math.log2( maxColorsFor( format ) ) };
	return { min: MIN_COLORS, max: maxColorsFor( format ) };

}

export function sliderToColors( position, format ) {

	const value = Number( position );
	return format === 'png' ? 2 ** value : clampColors( value, format );

}

export function colorsToSlider( colors, format ) {

	return format === 'png' ? Math.round( Math.log2( colors ) ) : colors;

}
