import { fromWorking, toWorking } from './color-space.mjs';
import { clampColors } from './colors.mjs';
import { buildHistogram, medianCut, refinePalette } from './mediancut.mjs';
import { buildDitherMap, buildSmoothnessMap, remapDithered, remapNearest } from './remap.mjs';

// Fully transparent pixels carry arbitrary RGB; fold them into one color so they take a single palette slot.
export function normalizeTransparent( rgba ) {

	const result = new Uint8ClampedArray( rgba );
	for ( let i = 3; i < result.length; i += 4 ) {

		if ( result[ i ] === 0 ) {

			result[ i - 3 ] = 0;
			result[ i - 2 ] = 0;
			result[ i - 1 ] = 0;

		}

	}

	return result;

}

// Returns the indexed image, or null when the image has more than maxColors colors.
export function indexExactColors( rgba, maxColors ) {

	const pixels = new Uint32Array( rgba.buffer, rgba.byteOffset, rgba.length / 4 );
	const indexByColor = new Map();
	const indices = maxColors > 256 ? new Uint16Array( pixels.length ) : new Uint8Array( pixels.length );
	const palette = [];

	for ( let i = 0; i < pixels.length; i ++ ) {

		let index = indexByColor.get( pixels[ i ] );
		if ( index === undefined ) {

			if ( palette.length === maxColors ) return null;
			index = palette.length;
			indexByColor.set( pixels[ i ], index );
			palette.push( [ rgba[ i * 4 ], rgba[ i * 4 + 1 ], rgba[ i * 4 + 2 ], rgba[ i * 4 + 3 ] ] );

		}

		indices[ i ] = index;

	}

	return { indices, palette };

}

// Translucent entries first (keeps tRNS short), then the most used colors.
export function sortPalette( { indices, palette } ) {

	const counts = new Array( palette.length ).fill( 0 );
	for ( let i = 0; i < indices.length; i ++ ) counts[ indices[ i ] ] ++;

	const order = palette.map( ( color, index ) => index ).filter( ( index ) => counts[ index ] > 0 );
	order.sort( ( a, b ) => {

		const translucentA = palette[ a ][ 3 ] < 255 ? 0 : 1;
		const translucentB = palette[ b ][ 3 ] < 255 ? 0 : 1;
		if ( translucentA !== translucentB ) return translucentA - translucentB;
		return counts[ b ] - counts[ a ];

	} );

	const remap = new Uint16Array( palette.length );
	order.forEach( ( oldIndex, newIndex ) => {

		remap[ oldIndex ] = newIndex;

	} );

	const sortedIndices = new indices.constructor( indices.length );
	for ( let i = 0; i < indices.length; i ++ ) sortedIndices[ i ] = remap[ indices[ i ] ];

	return {
		indices: sortedIndices,
		palette: order.map( ( index ) => palette[ index ] ),
		counts: order.map( ( index ) => counts[ index ] ),
	};

}

export function renderIndexed( { indices, palette } ) {

	const rgba = new Uint8ClampedArray( indices.length * 4 );
	for ( let i = 0; i < indices.length; i ++ ) rgba.set( palette[ indices[ i ] ], i * 4 );
	return rgba;

}

// Clusters mixing opaque and edge pixels average to alpha like 252; such entries would make opaque areas slightly see-through.
const ALPHA_SNAP = 8;

export function snapAlpha( alpha ) {

	if ( alpha >= 255 - ALPHA_SNAP ) return 255;
	if ( alpha <= ALPHA_SNAP ) return 0;
	return alpha;

}

function toWorkingPalette( colors ) {

	const palette = new Float32Array( colors.length * 4 );
	colors.forEach( ( color, i ) => toWorking( color[ 0 ], color[ 1 ], color[ 2 ], color[ 3 ], palette, i * 4 ) );
	return palette;

}

// Rounds the palette to 8-bit RGBA. Snapping alpha means the working copy is rebuilt from the rounded colors.
function roundPalette( palette ) {

	const colors = [];
	for ( let i = 0; i < palette.length; i += 4 ) {

		const color = fromWorking( palette[ i ], palette[ i + 1 ], palette[ i + 2 ], palette[ i + 3 ] );
		color[ 3 ] = snapAlpha( color[ 3 ] );
		if ( color[ 3 ] === 0 ) color.fill( 0 );
		colors.push( color );

	}

	return colors;

}

// pngquant-style: median cut on a weighted histogram, k-means refinement, one more k-means
// step against every pixel while remapping, then optional adaptive Floyd–Steinberg.
export function quantize( image, options = {}, onProgress = () => {} ) {

	const { width, height } = image;
	const colors = clampColors( options.colors, options.format );
	const source = normalizeTransparent( image.data );
	const dither = options.dither !== false && options.dither !== 'none';

	let indexed = indexExactColors( source, colors );
	const exact = indexed !== null;

	if ( ! exact ) {

		const target = { width, height, data: source };
		onProgress( 0 );
		const smoothness = buildSmoothnessMap( target );
		const histogram = buildHistogram( source, smoothness );
		onProgress( 10 );
		let palette = refinePalette( histogram, medianCut( histogram, colors ) );
		palette = toWorkingPalette( roundPalette( palette ) );
		onProgress( 30 );

		const nearest = remapNearest( target, palette, ( ratio ) => onProgress( 30 + ratio * 30 ) );
		for ( let k = 0; k < nearest.totals.length; k ++ ) {

			if ( nearest.totals[ k ] === 0 ) continue;
			for ( let c = 0; c < 4; c ++ ) palette[ k * 4 + c ] = nearest.sums[ k * 4 + c ] / nearest.totals[ k ];

		}

		const finalColors = roundPalette( palette );
		palette = toWorkingPalette( finalColors );

		let indices;
		if ( dither ) {

			const ditherMap = buildDitherMap( target, nearest.indices, smoothness );
			const maxError = Math.max( nearest.meanError * 2.4, 0.0025 );
			indices = remapDithered( target, palette, ditherMap, maxError, nearest.indices, ( ratio ) => onProgress( 60 + ratio * 40 ) );

		} else {

			indices = remapNearest( target, palette, ( ratio ) => onProgress( 60 + ratio * 40 ) ).indices;

		}

		indexed = { indices, palette: finalColors };

	}

	onProgress( 100 );
	return { ...sortPalette( indexed ), exact };

}
