import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createTool } from '../src/lib/jxl-tool.mjs';
import { encodePng8 } from '../src/lib/png8.mjs';

const wasmDirectory = new URL( '../vendor/cjxl/wasm/', import.meta.url );
const available = existsSync( new URL( 'cjxl.wasm', wasmDirectory ) );

async function loadTool( name ) {

	const { default: factory } = await import( new URL( `${ name }.mjs`, wasmDirectory ) );
	return createTool( factory, () => WebAssembly.compile( readFileSync( new URL( `${ name }.wasm`, wasmDirectory ) ) ) );

}

test( 'encodes PNG-8 to lossless JPEG XL and decodes it back', { skip: ! available && 'WASM not built' }, async () => {

	const cjxl = await loadTool( 'cjxl' );
	const djxl = await loadTool( 'djxl' );
	const width = 32;
	const height = 32;
	const palette = [ [ 0, 0, 0, 0 ], [ 255, 0, 0, 255 ], [ 0, 128, 255, 255 ], [ 250, 250, 250, 255 ] ];
	const indices = Uint8Array.from( { length: width * height }, ( value, i ) => ( ( i % width ) >> 3 ) % 4 );
	const png = encodePng8( { width, height, indices, palette } );

	const jxl = await cjxl( [ 'input.png', 'output.jxl', '-d', '0', '-e', '7' ], { 'input.png': png }, 'output.jxl' );
	assert.deepEqual( [ ...jxl.subarray( 0, 2 ) ], [ 0xFF, 0x0A ] );

	// Second run checks that a fresh instance is created per call.
	const again = await cjxl( [ 'input.png', 'output.jxl', '-d', '0', '-e', '7' ], { 'input.png': png }, 'output.jxl' );
	assert.deepEqual( again, jxl );

	const pam = await djxl( [ 'input.jxl', 'output.pam' ], { 'input.jxl': jxl }, 'output.pam' );
	const header = new TextDecoder().decode( pam.subarray( 0, 80 ) );
	const headerEnd = header.indexOf( 'ENDHDR\n' ) + 7;
	const rgba = pam.subarray( headerEnd );
	for ( let i = 0; i < width * height; i ++ ) assert.deepEqual( [ ...rgba.subarray( i * 4, i * 4 + 4 ) ], palette[ indices[ i ] ] );

} );

test( 'reports tool failures', { skip: ! available && 'WASM not built' }, async () => {

	const cjxl = await loadTool( 'cjxl' );
	await assert.rejects( cjxl( [ 'input.png', 'output.jxl' ], { 'input.png': new Uint8Array( [ 1, 2, 3 ] ) }, 'output.jxl' ) );
	// Under Node.js the Emscripten glue copies the tool's exit status to process.exitCode.
	process.exitCode = 0;

} );

test( 'keeps more than 256 palette colors lossless through PAM input', { skip: ! available && 'WASM not built' }, async () => {

	const { jxlInput, JXL_PALETTE_ARGS } = await import( '../src/lib/jxl-input.mjs' );
	const cjxl = await loadTool( 'cjxl' );
	const djxl = await loadTool( 'djxl' );
	const width = 40;
	const height = 30;
	const palette = Array.from( { length: 600 }, ( value, i ) => [ ( i * 7 ) % 256, ( i * 13 ) % 256, ( i * 29 ) % 256, 255 ] );
	const indices = Uint16Array.from( { length: width * height }, ( value, i ) => ( i * 17 ) % 600 );
	const input = jxlInput( { width, height, indices, palette } );
	assert.equal( input.name, 'input.pam' );

	const jxl = await cjxl( [ input.name, 'output.jxl', '-d', '0', '-e', '7', ...JXL_PALETTE_ARGS ], { [ input.name ]: input.bytes }, 'output.jxl' );
	const pam = await djxl( [ 'input.jxl', 'output.pam' ], { 'input.jxl': jxl }, 'output.pam' );
	const headerEnd = new TextDecoder().decode( pam.subarray( 0, 80 ) ).indexOf( 'ENDHDR\n' ) + 7;
	const rgb = pam.subarray( headerEnd );
	for ( let i = 0; i < width * height; i ++ ) assert.deepEqual( [ ...rgb.subarray( i * 3, i * 3 + 3 ) ], palette[ indices[ i ] ].slice( 0, 3 ) );

} );
