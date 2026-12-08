// Display order for palette swatches: transparent first, then grays from dark to light,
// then colors around the hue wheel, each hue band from dark to light.
// Hue and chroma come from OKLCH so the bands match how colors look.

const HUE_BANDS = 24;
const GRAY_CHROMA = 0.02;

function linear( value ) {

	const v = value / 255;
	return v <= 0.04045 ? v / 12.92 : Math.pow( ( v + 0.055 ) / 1.055, 2.4 );

}

export function toOklch( [ r, g, b ] ) {

	const lr = linear( r );
	const lg = linear( g );
	const lb = linear( b );
	const l = Math.cbrt( 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb );
	const m = Math.cbrt( 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb );
	const s = Math.cbrt( 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb );
	const lightness = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
	const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
	const bb = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
	const hue = ( Math.atan2( bb, a ) * 180 / Math.PI + 360 ) % 360;
	return { lightness, chroma: Math.hypot( a, bb ), hue };

}

function sortKey( color ) {

	if ( color[ 3 ] === 0 ) return [ 0, 0, 0 ];
	const { lightness, chroma, hue } = toOklch( color );
	if ( chroma < GRAY_CHROMA ) return [ 1, 0, lightness ];
	return [ 2, Math.floor( hue / ( 360 / HUE_BANDS ) ), lightness ];

}

// Returns palette indices in display order.
export function displayOrder( palette ) {

	const keys = palette.map( sortKey );
	return palette.map( ( color, index ) => index ).sort( ( a, b ) => {

		for ( let i = 0; i < 3; i ++ ) {

			if ( keys[ a ][ i ] !== keys[ b ][ i ] ) return keys[ a ][ i ] - keys[ b ][ i ];

		}

		return a - b;

	} );

}
