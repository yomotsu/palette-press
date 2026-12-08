// Maps pixels to their nearest palette entry, optionally with error diffusion dithering.
// Works on typed arrays only, so it scales to photos of tens of megapixels.

// [ dx, dy, weight ] with the divisor last. dx is mirrored on right-to-left rows.
export const DITHER_KERNELS = {
	'floyd-steinberg': [ [ [ 1, 0, 7 ], [ - 1, 1, 3 ], [ 0, 1, 5 ], [ 1, 1, 1 ] ], 16 ],
	atkinson: [ [ [ 1, 0, 1 ], [ 2, 0, 1 ], [ - 1, 1, 1 ], [ 0, 1, 1 ], [ 1, 1, 1 ], [ 0, 2, 1 ] ], 8 ],
	jarvis: [ [ [ 1, 0, 7 ], [ 2, 0, 5 ], [ - 2, 1, 3 ], [ - 1, 1, 5 ], [ 0, 1, 7 ], [ 1, 1, 5 ], [ 2, 1, 3 ], [ - 2, 2, 1 ], [ - 1, 2, 3 ], [ 0, 2, 5 ], [ 1, 2, 3 ], [ 2, 2, 1 ] ], 48 ],
	stucki: [ [ [ 1, 0, 8 ], [ 2, 0, 4 ], [ - 2, 1, 2 ], [ - 1, 1, 4 ], [ 0, 1, 8 ], [ 1, 1, 4 ], [ 2, 1, 2 ], [ - 2, 2, 1 ], [ - 1, 2, 2 ], [ 0, 2, 4 ], [ 1, 2, 2 ], [ 2, 2, 1 ] ], 42 ],
	burkes: [ [ [ 1, 0, 8 ], [ 2, 0, 4 ], [ - 2, 1, 2 ], [ - 1, 1, 4 ], [ 0, 1, 8 ], [ 1, 1, 4 ], [ 2, 1, 2 ] ], 32 ],
	sierra: [ [ [ 1, 0, 5 ], [ 2, 0, 3 ], [ - 2, 1, 2 ], [ - 1, 1, 4 ], [ 0, 1, 5 ], [ 1, 1, 4 ], [ 2, 1, 2 ], [ - 1, 2, 2 ], [ 0, 2, 3 ], [ 1, 2, 2 ] ], 32 ],
	'sierra-lite': [ [ [ 1, 0, 2 ], [ - 1, 1, 1 ], [ 0, 1, 1 ] ], 4 ],
};

// Weighted RGB distance (green matters most to the eye), with color differences
// counting less as pixels get more transparent.
export function createNearest( palette ) {

	const count = palette.length;
	const red = new Float64Array( count );
	const green = new Float64Array( count );
	const blue = new Float64Array( count );
	const alpha = new Float64Array( count );
	palette.forEach( ( color, i ) => {

		red[ i ] = color[ 0 ];
		green[ i ] = color[ 1 ];
		blue[ i ] = color[ 2 ];
		alpha[ i ] = color[ 3 ];

	} );

	let opaqueCache = null;
	const translucentCache = new Map();

	function search( r, g, b, a ) {

		let best = 0;
		let bestDistance = Infinity;
		for ( let i = 0; i < count; i ++ ) {

			const dr = r - red[ i ];
			const dg = g - green[ i ];
			const db = b - blue[ i ];
			const da = a - alpha[ i ];
			const distance = ( 3 * dr * dr + 4 * dg * dg + 2 * db * db ) * ( a + alpha[ i ] ) / 510 + 6 * da * da;
			if ( distance < bestDistance ) {

				bestDistance = distance;
				best = i;

			}

		}

		return best;

	}

	return ( r, g, b, a ) => {

		if ( a === 255 ) {

			if ( opaqueCache === null ) opaqueCache = new Int16Array( 1 << 24 ).fill( - 1 );
			const key = ( r << 16 ) | ( g << 8 ) | b;
			let index = opaqueCache[ key ];
			if ( index < 0 ) index = opaqueCache[ key ] = search( r, g, b, a );
			return index;

		}

		const key = ( ( r << 24 ) | ( g << 16 ) | ( b << 8 ) | a ) >>> 0;
		let index = translucentCache.get( key );
		if ( index === undefined ) {

			index = search( r, g, b, a );
			translucentCache.set( key, index );

		}

		return index;

	};

}

function clampByte( value ) {

	return value <= 0 ? 0 : value >= 255 ? 255 : Math.round( value );

}

export function remap( { width, height, data }, palette, dither = 'none', onProgress = () => {} ) {

	const nearest = createNearest( palette );
	const indices = new Uint8Array( width * height );
	const kernel = DITHER_KERNELS[ dither ];
	const progressStep = Math.max( 1, Math.floor( height / 50 ) );

	if ( ! kernel ) {

		for ( let y = 0; y < height; y ++ ) {

			for ( let i = y * width, end = i + width; i < end; i ++ ) {

				const p = i * 4;
				indices[ i ] = nearest( data[ p ], data[ p + 1 ], data[ p + 2 ], data[ p + 3 ] );

			}

			if ( y % progressStep === 0 ) onProgress( y / height );

		}

		return indices;

	}

	const [ taps, divisor ] = kernel;
	const rows = Math.max( ...taps.map( ( tap ) => tap[ 1 ] ) ) + 1;
	const pad = 2;
	const stride = ( width + pad * 2 ) * 4;
	const errors = new Float32Array( stride * rows );

	for ( let y = 0; y < height; y ++ ) {

		// Serpentine scan keeps the diffusion from drifting in one direction.
		const reverse = y % 2 === 1;
		const direction = reverse ? - 1 : 1;
		const rowOffset = ( y % rows ) * stride;

		for ( let step = 0; step < width; step ++ ) {

			const x = reverse ? width - 1 - step : step;
			const i = y * width + x;
			const p = i * 4;
			const e = rowOffset + ( x + pad ) * 4;
			const r = data[ p ] + errors[ e ];
			const g = data[ p + 1 ] + errors[ e + 1 ];
			const b = data[ p + 2 ] + errors[ e + 2 ];
			const a = data[ p + 3 ] + errors[ e + 3 ];
			const index = nearest( clampByte( r ), clampByte( g ), clampByte( b ), clampByte( a ) );
			indices[ i ] = index;

			const color = palette[ index ];
			const errorR = r - color[ 0 ];
			const errorG = g - color[ 1 ];
			const errorB = b - color[ 2 ];
			const errorA = a - color[ 3 ];

			for ( let t = 0; t < taps.length; t ++ ) {

				const [ dx, dy, weight ] = taps[ t ];
				const targetX = x + dx * direction;
				if ( targetX < 0 || targetX >= width ) continue;
				const target = ( ( y + dy ) % rows ) * stride + ( targetX + pad ) * 4;
				const factor = weight / divisor;
				errors[ target ] += errorR * factor;
				errors[ target + 1 ] += errorG * factor;
				errors[ target + 2 ] += errorB * factor;
				errors[ target + 3 ] += errorA * factor;

			}

		}

		errors.fill( 0, rowOffset, rowOffset + stride );
		if ( y % progressStep === 0 ) onProgress( y / height );

	}

	return indices;

}
