import { buildPaletteSync, utils } from 'image-q';
import { clampColors } from './colors.mjs';
import { QUANTIZERS } from './options.mjs';
import { remap } from './remap.mjs';

// image-q keeps one object per pixel, so the palette is built from a sample of at most this many pixels.
const SAMPLE_LIMIT = 1 << 20;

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
	const indices = new Uint8Array( pixels.length );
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

	const remap = new Uint8Array( palette.length );
	order.forEach( ( oldIndex, newIndex ) => {

		remap[ oldIndex ] = newIndex;

	} );

	const sortedIndices = new Uint8Array( indices.length );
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

export function samplePixels( data, limit = SAMPLE_LIMIT ) {

	const pixelCount = data.length / 4;
	if ( pixelCount <= limit ) return data;

	// Jittered stride sampling: even coverage without locking onto periodic patterns.
	const sample = new Uint8ClampedArray( limit * 4 );
	const step = pixelCount / limit;
	let seed = 1;
	for ( let i = 0; i < limit; i ++ ) {

		seed = ( seed * 1103515245 + 12345 ) >>> 0;
		const pixel = Math.min( pixelCount - 1, Math.floor( ( i + seed / 0x100000000 ) * step ) );
		sample.set( data.subarray( pixel * 4, pixel * 4 + 4 ), i * 4 );

	}

	return sample;

}

// Clusters mixing opaque and edge pixels average to alpha like 252; such entries would make opaque areas slightly see-through.
const ALPHA_SNAP = 8;

export function snapAlpha( alpha ) {

	if ( alpha >= 255 - ALPHA_SNAP ) return 255;
	if ( alpha <= ALPHA_SNAP ) return 0;
	return alpha;

}

export function buildPalette( data, colors, quantizer = 'wuquant' ) {

	const sample = samplePixels( data );
	const container = utils.PointContainer.fromUint8Array( sample, sample.length / 4, 1 );
	const palette = buildPaletteSync( [ container ], {
		colorDistanceFormula: 'euclidean-bt709',
		paletteQuantization: QUANTIZERS.includes( quantizer ) ? quantizer : 'wuquant',
		colors,
	} );
	return palette.getPointContainer().getPointArray().map( ( point ) => [ point.r, point.g, point.b, snapAlpha( point.a ) ] );

}

export function quantize( { width, height, data }, options = {}, onProgress = () => {} ) {

	const colors = clampColors( options.colors );
	const source = normalizeTransparent( data );

	let indexed = indexExactColors( source, colors );
	const exact = indexed !== null;

	if ( ! exact ) {

		onProgress( 0 );
		const palette = buildPalette( source, colors, options.quantizer );
		onProgress( 20 );
		const indices = remap( { width, height, data: source }, palette, options.dither, ( ratio ) => onProgress( 20 + ratio * 80 ) );
		indexed = { indices, palette };

	}

	onProgress( 100 );
	return { ...sortPalette( indexed ), exact };

}
