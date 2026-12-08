import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jxlInput } from '../src/lib/jxl-input.mjs';

test( 'uses PNG-8 up to 256 colors', () => {

	const input = jxlInput( { width: 1, height: 1, indices: new Uint8Array( 1 ), palette: [ [ 1, 2, 3, 255 ] ] } );
	assert.equal( input.name, 'input.png' );
	assert.deepEqual( [ ...input.bytes.subarray( 1, 4 ) ], [ 0x50, 0x4E, 0x47 ] );

} );

test( 'writes PAM past 256 colors, with alpha only when needed', () => {

	const opaque = Array.from( { length: 300 }, ( value, i ) => [ i % 256, i >> 8, 7, 255 ] );
	const indices = Uint16Array.from( [ 299, 0 ] );
	const rgb = jxlInput( { width: 2, height: 1, indices, palette: opaque } );
	const text = new TextDecoder().decode( rgb.bytes );
	assert.equal( rgb.name, 'input.pam' );
	assert.match( text, /DEPTH 3\n/ );
	assert.deepEqual( [ ...rgb.bytes.subarray( -6 ) ], [ 43, 1, 7, 0, 0, 7 ] );

	const translucent = opaque.map( ( color, i ) => i === 0 ? [ 0, 0, 0, 0 ] : color );
	const rgba = jxlInput( { width: 2, height: 1, indices, palette: translucent } );
	assert.match( new TextDecoder().decode( rgba.bytes ), /DEPTH 4\n/ );
	assert.deepEqual( [ ...rgba.bytes.subarray( -8 ) ], [ 43, 1, 7, 255, 0, 0, 0, 0 ] );

} );
