import { test } from 'node:test';
import assert from 'node:assert/strict';
import { difference, fromWorking, toWorking } from '../src/lib/color-space.mjs';
import { buildHistogram, createFinder, medianCut, refinePalette } from '../src/lib/mediancut.mjs';
import { buildDitherMap, buildSmoothnessMap, remapDithered, remapNearest } from '../src/lib/remap.mjs';

function workingPalette( colors ) {

	const palette = new Float32Array( colors.length * 4 );
	colors.forEach( ( color, i ) => toWorking( ...color, palette, i * 4 ) );
	return palette;

}

function solid( width, height, color ) {

	const data = new Uint8ClampedArray( width * height * 4 );
	for ( let i = 0; i < width * height; i ++ ) data.set( color, i * 4 );
	return { width, height, data };

}

test( 'working space round-trips 8-bit colors', () => {

	const working = new Float32Array( 4 );
	for ( const color of [ [ 0, 0, 0, 255 ], [ 255, 255, 255, 255 ], [ 12, 200, 99, 255 ], [ 40, 80, 120, 128 ] ] ) {

		toWorking( ...color, working );
		assert.deepEqual( fromWorking( ...working ), color );

	}

	assert.deepEqual( fromWorking( 0, 0, 0, 0 ), [ 0, 0, 0, 0 ] );

} );

test( 'difference tells colors apart on black and on white', () => {

	const palette = workingPalette( [ [ 0, 0, 0, 255 ], [ 0, 0, 0, 0 ], [ 255, 255, 255, 255 ] ] );
	assert.equal( difference( palette, 0, palette, 0 ), 0 );
	// Transparent differs from opaque black because they look different over white.
	assert.ok( difference( palette, 0, palette, 4 ) > 0 );
	assert.ok( difference( palette, 0, palette, 8 ) > difference( palette, 0, palette, 4 ) / 2 );

} );

test( 'the sorted finder matches a brute-force search', () => {

	const colors = Array.from( { length: 200 }, ( value, i ) => [ ( i * 37 ) % 256, ( i * 91 ) % 256, ( i * 53 ) % 256, i % 5 === 0 ? 128 : 255 ] );
	const palette = workingPalette( colors );
	const find = createFinder( palette );
	const query = new Float32Array( 4 );

	for ( let n = 0; n < 500; n ++ ) {

		toWorking( ( n * 7 ) % 256, ( n * 13 ) % 256, ( n * 29 ) % 256, n % 3 === 0 ? 200 : 255, query );
		let best = Infinity;
		for ( let k = 0; k < colors.length; k ++ ) best = Math.min( best, difference( query, 0, palette, k * 4 ) );
		for ( const hint of [ - 1, n % colors.length ] ) {

			const index = find( query[ 0 ], query[ 1 ], query[ 2 ], query[ 3 ], hint );
			assert.ok( Math.abs( difference( query, 0, palette, index * 4 ) - best ) < 1e-9 );

		}

	}

} );

test( 'median cut finds the distinct colors of an image', () => {

	const data = new Uint8ClampedArray( 4 * 400 );
	const colors = [ [ 255, 0, 0, 255 ], [ 0, 255, 0, 255 ], [ 0, 0, 255, 255 ], [ 0, 0, 0, 0 ] ];
	for ( let i = 0; i < 400; i ++ ) data.set( colors[ i % 4 ], i * 4 );
	const histogram = buildHistogram( data );
	assert.equal( histogram.weights.length, 4 );

	const palette = refinePalette( histogram, medianCut( histogram, 4 ) );
	const found = [];
	for ( let i = 0; i < palette.length; i += 4 ) found.push( fromWorking( palette[ i ], palette[ i + 1 ], palette[ i + 2 ], palette[ i + 3 ] ).join() );
	assert.deepEqual( found.sort(), colors.map( ( color ) => color.join() ).sort() );

} );

test( 'smoothness is high on flat areas and low on edges', () => {

	const image = solid( 8, 8, [ 100, 100, 100, 255 ] );
	for ( let y = 0; y < 8; y ++ ) for ( let x = 4; x < 8; x ++ ) image.data.set( [ 255, 255, 255, 255 ], ( y * 8 + x ) * 4 );
	const map = buildSmoothnessMap( image );
	assert.equal( map[ 8 + 1 ], 255 );
	assert.ok( map[ 8 + 4 ] < 64 );

} );

test( 'dithering a mid gray mixes black and white about evenly', () => {

	const image = solid( 32, 32, [ 128, 128, 128, 255 ] );
	const palette = workingPalette( [ [ 0, 0, 0, 255 ], [ 255, 255, 255, 255 ] ] );
	const nearest = remapNearest( image, palette );
	assert.equal( new Set( nearest.indices ).size, 1 );

	const ditherMap = buildDitherMap( image, nearest.indices, buildSmoothnessMap( image ) );
	const indices = remapDithered( image, palette, ditherMap, Infinity );
	const white = indices.filter( ( index ) => index === 1 ).length / indices.length;
	assert.ok( white > 0.3 && white < 0.7, String( white ) );

} );

test( 'no dithering where the dither map is zero', () => {

	const image = solid( 16, 16, [ 128, 128, 128, 255 ] );
	const palette = workingPalette( [ [ 0, 0, 0, 255 ], [ 255, 255, 255, 255 ] ] );
	const nearest = remapNearest( image, palette );
	const indices = remapDithered( image, palette, new Uint8Array( 256 ), Infinity );
	assert.deepEqual( [ ...indices ], [ ...nearest.indices ] );

} );
