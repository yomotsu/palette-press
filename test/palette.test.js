import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indexExactColors, normalizeTransparent, quantize, renderIndexed, snapAlpha, sortPalette } from '../src/lib/palette.mjs';
import { clampColors, colorsToSlider, maxColorsFor, sliderRangeFor, sliderToColors } from '../src/lib/colors.mjs';

test( 'clamps the color count per format', () => {

	assert.deepEqual( [ 0, 2, 64.4, 300, 'x' ].map( ( value ) => clampColors( value, 'png' ) ), [ 2, 2, 64, 256, 256 ] );
	assert.deepEqual( [ 300, 2000, 'x' ].map( ( value ) => clampColors( value, 'jxl' ) ), [ 300, 1024, 1024 ] );
	assert.equal( maxColorsFor( 'jxl' ), 1024 );
	assert.equal( maxColorsFor( undefined ), 256 );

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

function gradient( width, height ) {

	const data = new Uint8ClampedArray( width * height * 4 );
	for ( let y = 0; y < height; y ++ ) {

		for ( let x = 0; x < width; x ++ ) data.set( [ x * 255 / ( width - 1 ), y * 255 / ( height - 1 ), 128, 255 ], ( y * width + x ) * 4 );

	}

	return { width, height, data };

}

function meanSquaredError( image, result ) {

	const rendered = renderIndexed( result );
	let sum = 0;
	for ( let i = 0; i < rendered.length; i ++ ) sum += ( rendered[ i ] - image.data[ i ] ) ** 2;
	return sum / rendered.length;

}

test( 'reduces a gradient to the requested number of colors', () => {

	const image = gradient( 64, 64 );
	for ( const dither of [ false, true ] ) {

		const result = quantize( image, { colors: 8, dither } );
		assert.equal( result.exact, false );
		assert.ok( result.palette.length <= 8 );
		assert.ok( result.indices instanceof Uint8Array );
		assert.equal( result.indices.length, 64 * 64 );

	}

} );

test( 'uses more colors for a closer match', () => {

	const image = gradient( 128, 128 );
	const errors = [ 4, 16, 64 ].map( ( colors ) => meanSquaredError( image, quantize( image, { colors, dither: false } ) ) );
	assert.ok( errors[ 0 ] > errors[ 1 ] && errors[ 1 ] > errors[ 2 ], errors.join( ' > ' ) );
	assert.ok( errors[ 2 ] < 100, `64 colors: ${ errors[ 2 ] }` );

} );

test( 'goes past 256 colors for JPEG XL with 16-bit indices', () => {

	const result = quantize( gradient( 256, 256 ), { colors: 1000, format: 'jxl', dither: false } );
	assert.ok( result.indices instanceof Uint16Array );
	assert.ok( result.palette.length > 256 && result.palette.length <= 1000, String( result.palette.length ) );

} );

test( 'caps PNG-8 at 256 colors', () => {

	const result = quantize( gradient( 256, 256 ), { colors: 1000, format: 'png', dither: false } );
	assert.ok( result.palette.length <= 256 );

} );

test( 'keeps fully transparent pixels transparent and opaque ones opaque', () => {

	const image = gradient( 64, 64 );
	for ( let i = 0; i < 64 * 16; i ++ ) image.data[ i * 4 + 3 ] = 0;
	const result = quantize( image, { colors: 16, dither: true } );
	const rendered = renderIndexed( result );
	for ( let i = 0; i < 64 * 64; i ++ ) assert.equal( rendered[ i * 4 + 3 ], i < 64 * 16 ? 0 : 255 );

} );

test( 'keeps images that already fit the palette as they are', async () => {

	const data = new Uint8ClampedArray( [ 255, 0, 0, 255, 0, 0, 255, 255, 255, 0, 0, 255 ] );
	const result = quantize( { width: 3, height: 1, data }, { colors: 4 } );
	assert.ok( result.indices instanceof Uint8Array );
	assert.equal( result.exact, true );
	assert.deepEqual( [ ...renderIndexed( result ) ], [ ...data ] );

} );

test( 'snaps nearly opaque and nearly clear palette alpha', () => {

	assert.deepEqual( [ 0, 5, 9, 128, 246, 250, 255 ].map( snapAlpha ), [ 0, 0, 9, 128, 246, 255, 255 ] );

} );

test( 'the PNG-8 slider steps through powers of two', () => {

	assert.deepEqual( sliderRangeFor( 'png' ), { min: 1, max: 8 } );
	assert.deepEqual( [ 1, 2, 3, 4, 8 ].map( ( position ) => sliderToColors( position, 'png' ) ), [ 2, 4, 8, 16, 256 ] );
	assert.deepEqual( [ 2, 16, 20, 24, 256 ].map( ( colors ) => colorsToSlider( colors, 'png' ) ), [ 1, 4, 4, 5, 8 ] );

} );

test( 'the JPEG XL slider stays linear', () => {

	assert.deepEqual( sliderRangeFor( 'jxl' ), { min: 2, max: 1024 } );
	assert.equal( sliderToColors( '300', 'jxl' ), 300 );
	assert.equal( colorsToSlider( 300, 'jxl' ), 300 );

} );
