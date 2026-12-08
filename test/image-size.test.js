import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createTool } from '../src/lib/jxl-tool.mjs';
import { readHeifSize, readImageSize, readJxlSize } from '../src/lib/image-size.mjs';

const wasmDirectory = new URL( '../vendor/cjxl/wasm/', import.meta.url );
const available = existsSync( new URL( 'cjxl.wasm', wasmDirectory ) );
const text = ( value ) => new TextEncoder().encode( value );

function pam( width, height ) {

	const header = text( `P7\nWIDTH ${ width }\nHEIGHT ${ height }\nDEPTH 3\nMAXVAL 255\nTUPLTYPE RGB\nENDHDR\n` );
	const bytes = new Uint8Array( header.length + width * height * 3 );
	bytes.set( header );
	return bytes;

}

test( 'reads JPEG XL sizes from bare codestreams and containers', { skip: ! available && 'WASM not built' }, async () => {

	const { default: factory } = await import( new URL( 'cjxl.mjs', wasmDirectory ) );
	const cjxl = createTool( factory, () => WebAssembly.compile( readFileSync( new URL( 'cjxl.wasm', wasmDirectory ) ) ) );

	// 64×48: multiples of 8 (short form). 100×37: long form. 1920×1080: 16:9 ratio code. 3000×7: wide.
	for ( const [ width, height ] of [ [ 64, 48 ], [ 100, 37 ], [ 1920, 1080 ], [ 3000, 7 ] ] ) {

		for ( const container of [ '0', '1' ] ) {

			const jxl = await cjxl( [ 'in.pam', 'out.jxl', '-d', '0', '-e', '1', `--container=${ container }` ], { 'in.pam': pam( width, height ) }, 'out.jxl' );
			assert.deepEqual( readJxlSize( jxl ), { width, height }, `${ width }×${ height } container=${ container }` );

		}

	}

} );

test( 'reads the primary HEIF item size', () => {

	assert.deepEqual( readHeifSize( new Uint8Array( readFileSync( new URL( 'fixtures/p3-exif.heic', import.meta.url ) ) ) ), { width: 64, height: 48 } );

} );

test( 'reads Netpbm and PGX headers', () => {

	assert.deepEqual( readImageSize( text( 'P6\n# comment\n640 480\n255\n' ), '.ppm' ), { width: 640, height: 480 } );
	assert.deepEqual( readImageSize( text( 'P7\nWIDTH 12\nHEIGHT 34\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n' ), '.pam' ), { width: 12, height: 34 } );
	assert.deepEqual( readImageSize( text( 'Pf\n7 9\n-1.0\n' ), '.pfm' ), { width: 7, height: 9 } );
	assert.deepEqual( readImageSize( text( 'PG ML + 16 320 200\n' ), '.pgx' ), { width: 320, height: 200 } );

} );

test( 'returns null for headers it cannot read', () => {

	assert.equal( readImageSize( new Uint8Array( [ 1, 2, 3 ] ), '.jxl' ), null );
	assert.equal( readImageSize( new Uint8Array( 4 ), '.heic' ), null );
	assert.equal( readImageSize( text( 'P6\n' ), '.ppm' ), null );
	assert.equal( readImageSize( text( 'x' ), '.png' ), null );

} );
