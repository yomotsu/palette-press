export const MIN_COLORS = 2;
export const MAX_COLORS = 256;

export function clampColors( value ) {

	const colors = Math.round( Number( value ) );
	if ( ! Number.isFinite( colors ) ) return MAX_COLORS;
	return Math.min( MAX_COLORS, Math.max( MIN_COLORS, colors ) );

}
