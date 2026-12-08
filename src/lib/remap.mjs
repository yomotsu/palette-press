// Maps pixels to palette entries in the working color space. Dithering is Floyd–Steinberg
// with a per-pixel strength in the spirit of pngquant: full strength in smooth areas where
// banding shows, less on edges and noise where dither only adds fuzz.

import { toWorking, WEIGHT_A } from './color-space.mjs';
import { createFinder } from './mediancut.mjs';

// Strength 0–255 per pixel from local contrast: 255 is flat, 0 is a hard edge or noise.
export function buildSmoothnessMap( { width, height, data } ) {

	const map = new Uint8Array( width * height );
	const rows = [ new Float32Array( width ), new Float32Array( width ), new Float32Array( width ) ];
	const working = new Float32Array( 4 );

	const fillRow = ( row, y ) => {

		for ( let x = 0; x < width; x ++ ) {

			const p = ( y * width + x ) * 4;
			toWorking( data[ p ], data[ p + 1 ], data[ p + 2 ], data[ p + 3 ], working );
			row[ x ] = working[ 0 ] * 0.25 + working[ 1 ] + working[ 2 ] + working[ 3 ];

		}

	};

	fillRow( rows[ 1 ], 0 );
	rows[ 0 ].set( rows[ 1 ] );

	for ( let y = 0; y < height; y ++ ) {

		if ( y + 1 < height ) fillRow( rows[ 2 ], y + 1 );
		else rows[ 2 ].set( rows[ 1 ] );
		const [ up, row, down ] = rows;

		for ( let x = 0; x < width; x ++ ) {

			const left = row[ x > 0 ? x - 1 : x ];
			const right = row[ x + 1 < width ? x + 1 : x ];
			const center = row[ x ];
			const gradient = Math.max( Math.abs( right - left ), Math.abs( down[ x ] - up[ x ] ) ) * 0.5;
			const curvature = ( Math.abs( 2 * center - left - right ) + Math.abs( 2 * center - up[ x ] - down[ x ] ) ) * 0.25;
			const contrast = Math.max( gradient, curvature );
			map[ y * width + x ] = Math.round( 255 * Math.max( 0, 1 - contrast * 6 ) );

		}

		rows.push( rows.shift() );

	}

	return map;

}

function createIndexArray( length, paletteSize ) {

	return paletteSize > 256 ? new Uint16Array( length ) : new Uint8Array( length );

}

// Nearest-color pass. Also returns per-entry sums so the palette can take one more
// k-means step on the full image, and the mean error used to cap dithering.
export function remapNearest( { width, height, data }, palette, onProgress = () => {} ) {

	const count = palette.length / 4;
	const find = createFinder( palette );
	const indices = createIndexArray( width * height, count );
	const sums = new Float64Array( count * 4 );
	const totals = new Float64Array( count );
	const working = new Float32Array( 4 );
	const opaqueCache = new Int16Array( 1 << 24 ).fill( - 1 );
	const translucentCache = new Map();
	const progressStep = Math.max( 1, Math.floor( height / 25 ) );
	let error = 0;

	for ( let y = 0; y < height; y ++ ) {

		for ( let i = y * width, end = i + width; i < end; i ++ ) {

			const p = i * 4;
			const r = data[ p ];
			const g = data[ p + 1 ];
			const b = data[ p + 2 ];
			const a = data[ p + 3 ];
			toWorking( r, g, b, a, working );

			let index;
			if ( a === 255 ) {

				const key = ( r << 16 ) | ( g << 8 ) | b;
				index = opaqueCache[ key ];
				if ( index < 0 ) index = opaqueCache[ key ] = find( working[ 0 ], working[ 1 ], working[ 2 ], working[ 3 ] );

			} else {

				const key = ( ( r << 24 ) | ( g << 16 ) | ( b << 8 ) | a ) >>> 0;
				index = translucentCache.get( key );
				if ( index === undefined ) {

					index = find( working[ 0 ], working[ 1 ], working[ 2 ], working[ 3 ] );
					translucentCache.set( key, index );

				}

			}

			indices[ i ] = index;
			totals[ index ] ++;
			for ( let c = 0; c < 4; c ++ ) {

				const delta = working[ c ] - palette[ index * 4 + c ];
				sums[ index * 4 + c ] += working[ c ];
				error += delta * delta;

			}

		}

		if ( y % progressStep === 0 ) onProgress( y / height );

	}

	return { indices, sums, totals, meanError: error / ( width * height ) };

}

// More dither where the nearest-color result has runs of one index (gradients that would band),
// scaled down where the source itself has edges or noise.
export function buildDitherMap( { width, height }, nearestIndices, smoothness ) {

	const map = new Uint8Array( width * height );
	for ( let y = 0; y < height; y ++ ) {

		for ( let x = 0; x < width; x ++ ) {

			const i = y * width + x;
			const index = nearestIndices[ i ];
			let same = 0;
			for ( let dy = - 1; dy <= 1; dy ++ ) {

				const ny = y + dy;
				if ( ny < 0 || ny >= height ) continue;
				for ( let dx = - 1; dx <= 1; dx ++ ) {

					const nx = x + dx;
					if ( ( dx === 0 && dy === 0 ) || nx < 0 || nx >= width ) continue;
					if ( nearestIndices[ ny * width + nx ] === index ) same ++;

				}

			}

			map[ i ] = Math.round( smoothness[ i ] * ( same + 1 ) / 9 );

		}

	}

	return map;

}

// Never diffuse the whole error: a small leak keeps error from piling up across flat areas.
const DITHER_STRENGTH = 15 / 16;

// hints: the undithered indices, used as a first guess for each pixel's search.
export function remapDithered( { width, height, data }, palette, ditherMap, maxError, hints = null, onProgress = () => {} ) {

	const count = palette.length / 4;
	const find = createFinder( palette );
	const indices = createIndexArray( width * height, count );
	const transparent = find( 0, 0, 0, 0 );
	const stride = ( width + 2 ) * 4;
	const errors = new Float32Array( stride * 2 );
	const working = new Float32Array( 4 );
	const input = new Float32Array( 4 );
	const progressStep = Math.max( 1, Math.floor( height / 25 ) );

	for ( let y = 0; y < height; y ++ ) {

		// Serpentine scan keeps the diffusion from drifting in one direction.
		const reverse = y % 2 === 1;
		const direction = reverse ? - 1 : 1;
		const current = ( y % 2 ) * stride;
		const next = ( ( y + 1 ) % 2 ) * stride;

		for ( let step = 0; step < width; step ++ ) {

			const x = reverse ? width - 1 - step : step;
			const i = y * width + x;
			const p = i * 4;
			const e = current + ( x + 1 ) * 4;

			if ( data[ p + 3 ] === 0 ) {

				indices[ i ] = transparent;
				continue;

			}

			toWorking( data[ p ], data[ p + 1 ], data[ p + 2 ], data[ p + 3 ], working );
			const level = ditherMap[ i ] / 255 * DITHER_STRENGTH;
			for ( let c = 0; c < 4; c ++ ) input[ c ] = working[ c ] + errors[ e + c ] * level;

			// Keep the result a valid premultiplied color.
			input[ 0 ] = Math.min( WEIGHT_A, Math.max( 0, input[ 0 ] ) );
			for ( let c = 1; c < 4; c ++ ) input[ c ] = Math.max( 0, input[ c ] );

			const index = find( input[ 0 ], input[ 1 ], input[ 2 ], input[ 3 ], hints === null ? - 1 : hints[ i ] );
			indices[ i ] = index;

			// Large errors come from colors the palette cannot reach; spreading them in full makes speckles.
			const damping = find.lastDistance() > maxError ? 0.75 : 1;
			// The padding column at each end absorbs taps that fall outside the row.
			const ahead = current + ( x + 1 + direction ) * 4;
			const below = next + ( x + 1 ) * 4;
			const belowAhead = below + direction * 4;
			const belowBehind = below - direction * 4;
			for ( let c = 0; c < 4; c ++ ) {

				const delta = ( input[ c ] - palette[ index * 4 + c ] ) * damping;
				errors[ ahead + c ] += delta * ( 7 / 16 );
				errors[ belowBehind + c ] += delta * ( 3 / 16 );
				errors[ below + c ] += delta * ( 5 / 16 );
				errors[ belowAhead + c ] += delta * ( 1 / 16 );

			}

		}

		errors.fill( 0, current, current + stride );
		if ( y % progressStep === 0 ) onProgress( y / height );

	}

	return indices;

}
