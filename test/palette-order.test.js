import { test } from 'node:test';
import assert from 'node:assert/strict';
import { displayOrder, toOklch } from '../src/palette-order.mjs';

test( 'computes OKLCH hue for primaries', () => {

	assert.ok( Math.abs( toOklch( [ 255, 0, 0, 255 ] ).hue - 29 ) < 1 );
	assert.ok( Math.abs( toOklch( [ 0, 0, 255, 255 ] ).hue - 264 ) < 1 );
	assert.ok( toOklch( [ 128, 128, 128, 255 ] ).chroma < 1e-4 );

} );

test( 'orders transparent, then grays dark to light, then colors by hue', () => {

	const palette = [
		[ 0, 0, 255, 255 ], // blue
		[ 255, 255, 255, 255 ], // white
		[ 0, 0, 0, 0 ], // transparent
		[ 255, 0, 0, 255 ], // red
		[ 0, 0, 0, 255 ], // black
		[ 0, 160, 0, 255 ], // green
		[ 128, 0, 0, 255 ], // dark red
	];
	const order = displayOrder( palette ).map( ( index ) => palette[ index ] );
	assert.deepEqual( order, [
		[ 0, 0, 0, 0 ],
		[ 0, 0, 0, 255 ],
		[ 255, 255, 255, 255 ],
		[ 128, 0, 0, 255 ],
		[ 255, 0, 0, 255 ],
		[ 0, 160, 0, 255 ],
		[ 0, 0, 255, 255 ],
	] );

} );
