import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeNetpbm, decodePgx } from '../src/lib/netpbm.mjs';

const encode = ( text, binary = [] ) => new Uint8Array( [ ...new TextEncoder().encode( text ), ...binary ] );
const pixels = ( image ) => [ ...image.data ];

test( 'decodes ASCII and binary PBM (1 is black)', () => {

	const ascii = decodeNetpbm( encode( 'P1\n# comment\n3 1\n010' ) );
	assert.deepEqual( pixels( ascii ), [ 255, 255, 255, 255, 0, 0, 0, 255, 255, 255, 255, 255 ] );
	const binary = decodeNetpbm( encode( 'P4\n3 1\n', [ 0b01000000 ] ) );
	assert.deepEqual( pixels( binary ), pixels( ascii ) );

} );

test( 'decodes PGM and 16-bit PPM', () => {

	assert.deepEqual( pixels( decodeNetpbm( encode( 'P2 2 1 15 0 15' ) ) ), [ 0, 0, 0, 255, 255, 255, 255, 255 ] );
	const ppm = decodeNetpbm( encode( 'P6 1 1 65535\n', [ 0xFF, 0xFF, 0x80, 0x00, 0x00, 0x00 ] ) );
	assert.deepEqual( pixels( ppm ), [ 255, 128, 0, 255 ] );

} );

test( 'decodes PAM with alpha', () => {

	const pam = decodeNetpbm( encode( 'P7\nWIDTH 1\nHEIGHT 1\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n', [ 1, 2, 3, 4 ] ) );
	assert.deepEqual( pixels( pam ), [ 1, 2, 3, 4 ] );

} );

test( 'decodes PFM bottom row first with sRGB encoding', () => {

	const floats = new Float32Array( [ 1, 1, 1, 0, 0, 0 ] );
	const pfm = decodeNetpbm( encode( 'PF\n1 2\n-1.0\n', new Uint8Array( floats.buffer ) ) );
	assert.deepEqual( pixels( pfm ), [ 0, 0, 0, 255, 255, 255, 255, 255 ] );

} );

test( 'decodes PGX', () => {

	const pgx = decodePgx( encode( 'PG ML + 16 2 1\n', [ 0xFF, 0xFF, 0x00, 0x00 ] ) );
	assert.deepEqual( pixels( pgx ), [ 255, 255, 255, 255, 0, 0, 0, 255 ] );

} );
