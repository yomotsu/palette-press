import { toWorking } from './color-space.mjs';

// Palette colors are stored as [ a, r, g, b ] working-space quadruples in a Float32Array.

// Finds the nearest palette entry. Entries are sorted by green, the heaviest channel, so the
// search can stop once the green gap alone exceeds the best distance found.
export function createFinder( palette ) {

	const count = palette.length / 4;
	const order = Array.from( { length: count }, ( value, i ) => i ).sort( ( a, b ) => palette[ a * 4 + 2 ] - palette[ b * 4 + 2 ] );
	const sorted = new Float32Array( count * 4 );
	const greens = new Float32Array( count );
	order.forEach( ( index, i ) => {

		sorted.set( palette.subarray( index * 4, index * 4 + 4 ), i * 4 );
		greens[ i ] = palette[ index * 4 + 2 ];

	} );

	const positions = new Int32Array( count );
	order.forEach( ( index, i ) => {

		positions[ index ] = i;

	} );

	let lastDistance = 0;

	// Same measure as difference() in color-space.mjs, inlined: this is the hottest loop.
	function distanceTo( position, a, r, g, b ) {

		const o = position * 4;
		const alphaDifference = sorted[ o ] - a;
		const blackR = r - sorted[ o + 1 ];
		const whiteR = blackR + alphaDifference;
		const blackG = g - sorted[ o + 2 ];
		const whiteG = blackG + alphaDifference;
		const blackB = b - sorted[ o + 3 ];
		const whiteB = blackB + alphaDifference;
		return Math.max( blackR * blackR, whiteR * whiteR ) + Math.max( blackG * blackG, whiteG * whiteG ) + Math.max( blackB * blackB, whiteB * whiteB );

	}

	// hint: a palette index likely to be close (e.g. the pixel's undithered match); a tight
	// first bound lets the search stop sooner.
	function find( a, r, g, b, hint = - 1 ) {

		let low = 0;
		let high = count;
		while ( low < high ) {

			const middle = ( low + high ) >> 1;
			if ( greens[ middle ] < g ) low = middle + 1;
			else high = middle;

		}

		let best = - 1;
		let bestDistance = Infinity;
		if ( hint >= 0 ) {

			best = positions[ hint ];
			bestDistance = distanceTo( best, a, r, g, b );

		}

		let left = low - 1;
		let right = low;

		while ( left >= 0 || right < count ) {

			const leftGap = left >= 0 ? g - greens[ left ] : Infinity;
			const rightGap = right < count ? greens[ right ] - g : Infinity;
			const useLeft = leftGap < rightGap;
			const gap = useLeft ? leftGap : rightGap;
			if ( gap * gap >= bestDistance ) break;

			const candidate = useLeft ? left -- : right ++;
			const distance = distanceTo( candidate, a, r, g, b );
			if ( distance < bestDistance ) {

				bestDistance = distance;
				best = candidate;

			}

		}

		lastDistance = bestDistance;
		return order[ best ];

	}

	find.lastDistance = () => lastDistance;
	return find;

}

const HISTOGRAM_LIMIT = 1 << 17;
const SAMPLE_LIMIT = 1 << 21;

// Groups similar pixels into weighted entries. Bits are dropped only when the image has
// too many distinct colors; each entry keeps the exact average of its pixels.
export function buildHistogram( data, importance = null ) {

	const pixelCount = data.length / 4;
	const step = Math.max( 1, pixelCount / SAMPLE_LIMIT );
	const working = new Float32Array( 4 );

	for ( let ignoreBits = 0; ignoreBits < 8; ignoreBits ++ ) {

		const mask = ( 0xFF << ignoreBits ) & 0xFF;
		const slots = new Map();
		const sums = [];
		const weights = [];
		let overflow = false;

		for ( let s = 0; s < pixelCount; s += step ) {

			const pixel = Math.floor( s );
			const p = pixel * 4;
			const key = ( ( ( data[ p ] & mask ) << 24 ) | ( ( data[ p + 1 ] & mask ) << 16 ) | ( ( data[ p + 2 ] & mask ) << 8 ) | ( data[ p + 3 ] & mask ) ) >>> 0;
			let slot = slots.get( key );
			if ( slot === undefined ) {

				if ( weights.length === HISTOGRAM_LIMIT ) {

					overflow = true;
					break;

				}

				slot = weights.length;
				slots.set( key, slot );
				weights.push( 0 );
				sums.push( 0, 0, 0, 0 );

			}

			// Smooth areas count more: errors there show up as banding.
			const weight = importance === null ? 1 : 0.5 + importance[ pixel ] / 510;
			toWorking( data[ p ], data[ p + 1 ], data[ p + 2 ], data[ p + 3 ], working );
			sums[ slot * 4 ] += working[ 0 ] * weight;
			sums[ slot * 4 + 1 ] += working[ 1 ] * weight;
			sums[ slot * 4 + 2 ] += working[ 2 ] * weight;
			sums[ slot * 4 + 3 ] += working[ 3 ] * weight;
			weights[ slot ] += weight;

		}

		if ( overflow ) continue;

		const colors = new Float32Array( weights.length * 4 );
		for ( let i = 0; i < weights.length; i ++ ) {

			for ( let c = 0; c < 4; c ++ ) colors[ i * 4 + c ] = sums[ i * 4 + c ] / weights[ i ];

		}

		return { colors, weights: Float32Array.from( weights ) };

	}

	throw new Error( 'Could not build a color histogram.' );

}

function describeBox( colors, weights, order, start, end ) {

	const mean = [ 0, 0, 0, 0 ];
	let total = 0;
	for ( let i = start; i < end; i ++ ) {

		const entry = order[ i ];
		const weight = weights[ entry ];
		total += weight;
		for ( let c = 0; c < 4; c ++ ) mean[ c ] += colors[ entry * 4 + c ] * weight;

	}

	for ( let c = 0; c < 4; c ++ ) mean[ c ] /= total;

	const variance = [ 0, 0, 0, 0 ];
	for ( let i = start; i < end; i ++ ) {

		const entry = order[ i ];
		for ( let c = 0; c < 4; c ++ ) {

			const delta = colors[ entry * 4 + c ] - mean[ c ];
			variance[ c ] += delta * delta * weights[ entry ];

		}

	}

	// Variance summed over channels and weighted by the box's pixels: the box costing the most error splits first.
	const error = end - start > 1 ? variance[ 0 ] + variance[ 1 ] + variance[ 2 ] + variance[ 3 ] : 0;
	return { start, end, total, mean, variance, error };

}

// Weighted median cut: split the costliest box across its spread until there are enough boxes.
export function medianCut( { colors, weights }, colorCount ) {

	const entryCount = weights.length;
	const order = Array.from( { length: entryCount }, ( value, i ) => i );
	const boxes = [ describeBox( colors, weights, order, 0, entryCount ) ];

	while ( boxes.length < colorCount ) {

		let target = - 1;
		for ( let i = 0; i < boxes.length; i ++ ) {

			if ( boxes[ i ].error > 0 && ( target < 0 || boxes[ i ].error > boxes[ target ].error ) ) target = i;

		}

		if ( target < 0 ) break;

		// Project onto the per-channel spread, a cheap stand-in for the principal axis.
		const { start, end, total, variance } = boxes[ target ];
		const key = ( entry ) => colors[ entry * 4 ] * variance[ 0 ] + colors[ entry * 4 + 1 ] * variance[ 1 ] + colors[ entry * 4 + 2 ] * variance[ 2 ] + colors[ entry * 4 + 3 ] * variance[ 3 ];
		const slice = order.slice( start, end ).sort( ( a, b ) => key( a ) - key( b ) );
		for ( let i = 0; i < slice.length; i ++ ) order[ start + i ] = slice[ i ];

		let split = start + 1;
		let accumulated = weights[ order[ start ] ];
		while ( split < end - 1 && accumulated + weights[ order[ split ] ] <= total / 2 ) accumulated += weights[ order[ split ++ ] ];

		boxes.splice( target, 1, describeBox( colors, weights, order, start, split ), describeBox( colors, weights, order, split, end ) );

	}

	const palette = new Float32Array( boxes.length * 4 );
	boxes.forEach( ( box, i ) => palette.set( box.mean, i * 4 ) );
	return palette;

}

// Lloyd iterations: move each palette color to the weighted mean of the entries nearest to it.
export function refinePalette( { colors, weights }, palette, maxIterations = 8 ) {

	const count = palette.length / 4;
	let previousError = Infinity;

	for ( let iteration = 0; iteration < maxIterations; iteration ++ ) {

		const find = createFinder( palette );
		const sums = new Float64Array( count * 4 );
		const totals = new Float64Array( count );
		let error = 0;

		for ( let i = 0; i < weights.length; i ++ ) {

			const index = find( colors[ i * 4 ], colors[ i * 4 + 1 ], colors[ i * 4 + 2 ], colors[ i * 4 + 3 ] );
			const weight = weights[ i ];
			error += find.lastDistance() * weight;
			totals[ index ] += weight;
			for ( let c = 0; c < 4; c ++ ) sums[ index * 4 + c ] += colors[ i * 4 + c ] * weight;

		}

		for ( let k = 0; k < count; k ++ ) {

			if ( totals[ k ] === 0 ) continue;
			for ( let c = 0; c < 4; c ++ ) palette[ k * 4 + c ] = sums[ k * 4 + c ] / totals[ k ];

		}

		if ( previousError - error <= previousError * 0.005 ) break;
		previousError = error;

	}

	return palette;

}
