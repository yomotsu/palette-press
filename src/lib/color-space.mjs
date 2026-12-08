// The working color space follows pngquant's: premultiplied alpha, values raised from the
// sRGB curve toward linear, and per-channel weights that roughly match how visible each
// channel's error is. Distances are measured against both a black and a white background,
// so two colors that only look alike on one background are still told apart.

const GAMMA = 0.5499 / 0.45455;
export const WEIGHT_A = 0.625;
export const WEIGHT_R = 0.5;
export const WEIGHT_G = 1;
export const WEIGHT_B = 0.45;

const toLinear = new Float32Array( 256 );
for ( let i = 0; i < 256; i ++ ) toLinear[ i ] = Math.pow( i / 255, GAMMA );

// Writes the working-space color of an 8-bit RGBA pixel into target at offset.
export function toWorking( r, g, b, a, target, offset = 0 ) {

	const alpha = a / 255;
	target[ offset ] = alpha * WEIGHT_A;
	target[ offset + 1 ] = toLinear[ r ] * alpha * WEIGHT_R;
	target[ offset + 2 ] = toLinear[ g ] * alpha * WEIGHT_G;
	target[ offset + 3 ] = toLinear[ b ] * alpha * WEIGHT_B;

}

function channelToByte( value, weight, alpha ) {

	const linear = Math.min( 1, Math.max( 0, value / ( weight * alpha ) ) );
	return Math.round( Math.pow( linear, 1 / GAMMA ) * 255 );

}

export function fromWorking( a, r, g, b ) {

	const alpha = Math.min( 1, Math.max( 0, a / WEIGHT_A ) );
	if ( alpha < 1 / 512 ) return [ 0, 0, 0, 0 ];
	return [
		channelToByte( r, WEIGHT_R, alpha ),
		channelToByte( g, WEIGHT_G, alpha ),
		channelToByte( b, WEIGHT_B, alpha ),
		Math.round( alpha * 255 ),
	];

}

function channelDifference( x, y, alphaDifference ) {

	const black = x - y;
	const white = black + alphaDifference;
	return Math.max( black * black, white * white );

}

// Colors are [ a, r, g, b ] in the working space, read from arrays at the given offsets.
export function difference( p, pOffset, q, qOffset ) {

	const alphaDifference = q[ qOffset ] - p[ pOffset ];
	return channelDifference( p[ pOffset + 1 ], q[ qOffset + 1 ], alphaDifference ) +
		channelDifference( p[ pOffset + 2 ], q[ qOffset + 2 ], alphaDifference ) +
		channelDifference( p[ pOffset + 3 ], q[ qOffset + 3 ], alphaDifference );

}
