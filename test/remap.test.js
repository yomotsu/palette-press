import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNearest, DITHER_KERNELS, remap } from '../src/lib/remap.mjs';
import { DITHERS } from '../src/lib/options.mjs';

const palette = [ [ 0, 0, 0, 255 ], [ 255, 255, 255, 255 ], [ 255, 0, 0, 255 ], [ 0, 0, 0, 0 ] ];

test( 'every dither option has a kernel', () => {

	for ( const dither of DITHERS.filter( ( name ) => name !== 'none' ) ) assert.ok( dither in DITHER_KERNELS, dither );

} );

test( 'kernel weights add up to the divisor (Atkinson keeps 3/4 on purpose)', () => {

	for ( const [ name, [ taps, divisor ] ] of Object.entries( DITHER_KERNELS ) ) {

		const sum = taps.reduce( ( total, tap ) => total + tap[ 2 ], 0 );
		assert.equal( sum, name === 'atkinson' ? 6 : divisor, name );

	}

} );

test( 'finds the nearest color, including transparency', () => {

	const nearest = createNearest( palette );
	assert.equal( nearest( 10, 10, 10, 255 ), 0 );
	assert.equal( nearest( 240, 250, 245, 255 ), 1 );
	assert.equal( nearest( 200, 30, 20, 255 ), 2 );
	assert.equal( nearest( 200, 30, 20, 0 ), 3 );

} );

test( 'dithering a mid gray mixes black and white about evenly', () => {

	const width = 32;
	const height = 32;
	const data = new Uint8ClampedArray( width * height * 4 );
	for ( let i = 0; i < width * height; i ++ ) data.set( [ 128, 128, 128, 255 ], i * 4 );

	assert.ok( remap( { width, height, data }, palette, 'none' ).every( ( index ) => index === 1 ) );

	for ( const dither of Object.keys( DITHER_KERNELS ) ) {

		const indices = remap( { width, height, data }, palette, dither );
		const white = indices.filter( ( index ) => index === 1 ).length / indices.length;
		assert.ok( white > 0.35 && white < 0.65, `${ dither }: ${ white }` );

	}

} );
