import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indexExactColors, normalizeTransparent, quantize, renderIndexed, samplePixels, snapAlpha, sortPalette } from '../src/lib/palette.mjs';
import { clampColors } from '../src/lib/colors.mjs';

test( 'clamps the color count to 2–256', () => {

	assert.deepEqual( [ 0, 2, 64.4, 300, 'x' ].map( clampColors ), [ 2, 2, 64, 256, 256 ] );

} );

test( 'folds fully transparent pixels into one color', () => {

	assert.deepEqual( [ ...normalizeTransparent( new Uint8ClampedArray( [ 9, 9, 9, 0, 9, 9, 9, 1 ] ) ) ], [ 0, 0, 0, 0, 9, 9, 9, 1 ] );

} );

test( 'gives up on exact indexing past the color limit', () => {

	const rgba = new Uint8ClampedArray( [ 1, 0, 0, 255, 2, 0, 0, 255, 3, 0, 0, 255 ] );
	assert.equal( indexExactColors( rgba, 2 ), null );
	assert.equal( indexExactColors( rgba, 3 ).palette.length, 3 );

} );

test( 'sorts translucent colors first, then by use', () => {

	const sorted = sortPalette( {
		indices: Uint8Array.from( [ 0, 1, 1, 2, 2, 2 ] ),
		palette: [ [ 0, 0, 0, 255 ], [ 1, 1, 1, 255 ], [ 2, 2, 2, 128 ], [ 3, 3, 3, 255 ] ],
	} );
	assert.deepEqual( sorted.palette, [ [ 2, 2, 2, 128 ], [ 1, 1, 1, 255 ], [ 0, 0, 0, 255 ] ] );
	assert.deepEqual( sorted.counts, [ 3, 2, 1 ] );
	assert.deepEqual( [ ...sorted.indices ], [ 2, 1, 1, 0, 0, 0 ] );

} );

test( 'reduces a gradient to the requested number of colors', async () => {

	const width = 64;
	const height = 16;
	const data = new Uint8ClampedArray( width * height * 4 );
	for ( let i = 0; i < width * height; i ++ ) data.set( [ ( i % width ) * 4, 128, 255 - ( i % width ) * 4, 255 ], i * 4 );

	const result = quantize( { width, height, data }, { colors: 8, dither: 'floyd-steinberg' } );
	assert.equal( result.exact, false );
	assert.ok( result.palette.length <= 8 );
	assert.equal( result.indices.length, width * height );
	assert.equal( renderIndexed( result ).length, data.length );

} );

test( 'keeps images that already fit the palette as they are', async () => {

	const data = new Uint8ClampedArray( [ 255, 0, 0, 255, 0, 0, 255, 255, 255, 0, 0, 255 ] );
	const result = quantize( { width: 3, height: 1, data }, { colors: 4 } );
	assert.equal( result.exact, true );
	assert.deepEqual( [ ...renderIndexed( result ) ], [ ...data ] );

} );

test( 'samples large images down to the limit', () => {

	const data = new Uint8ClampedArray( 1000 * 4 ).fill( 7 );
	assert.equal( samplePixels( data, 100 ).length, 400 );
	assert.equal( samplePixels( data, 2000 ), data );

} );

test( 'snaps nearly opaque and nearly clear palette alpha', () => {

	assert.deepEqual( [ 0, 5, 9, 128, 246, 250, 255 ].map( snapAlpha ), [ 0, 0, 9, 128, 246, 255, 255 ] );

} );
