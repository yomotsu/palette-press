import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unzlibSync } from 'fflate';
import { bitDepthFor, encodePng8 } from '../src/lib/png8.mjs';

function readChunks( png ) {

	const view = new DataView( png.buffer, png.byteOffset );
	const chunks = {};
	let offset = 8;
	while ( offset < png.length ) {

		const length = view.getUint32( offset );
		const type = String.fromCharCode( ...png.subarray( offset + 4, offset + 8 ) );
		chunks[ type ] = png.subarray( offset + 8, offset + 8 + length );
		offset += 12 + length;

	}

	return chunks;

}

function unpack( raw, width, height, bitDepth ) {

	const rowBytes = Math.ceil( width * bitDepth / 8 );
	const indices = [];
	for ( let y = 0; y < height; y ++ ) {

		assert.equal( raw[ y * ( rowBytes + 1 ) ], 0 );
		for ( let x = 0; x < width; x ++ ) {

			const bit = x * bitDepth;
			const byte = raw[ y * ( rowBytes + 1 ) + 1 + ( bit >> 3 ) ];
			indices.push( ( byte >> ( 8 - bitDepth - ( bit & 7 ) ) ) & ( ( 1 << bitDepth ) - 1 ) );

		}

	}

	return indices;

}

test( 'picks the smallest bit depth for the palette size', () => {

	assert.deepEqual( [ 2, 3, 4, 5, 16, 17, 256 ].map( bitDepthFor ), [ 1, 2, 2, 4, 4, 8, 8 ] );

} );

for ( const colorCount of [ 2, 4, 16, 200 ] ) {

	test( `round-trips ${ colorCount } colors`, () => {

		const width = 7;
		const height = 5;
		const palette = Array.from( { length: colorCount }, ( value, i ) => [ i, 255 - i, i * 3 % 256, i === 0 ? 0 : 255 ] );
		const indices = Uint8Array.from( { length: width * height }, ( value, i ) => ( i * 7 ) % colorCount );
		const png = encodePng8( { width, height, indices, palette } );
		const chunks = readChunks( png );

		const header = new DataView( chunks.IHDR.buffer, chunks.IHDR.byteOffset );
		assert.equal( header.getUint32( 0 ), width );
		assert.equal( header.getUint32( 4 ), height );
		assert.equal( chunks.IHDR[ 8 ], bitDepthFor( colorCount ) );
		assert.equal( chunks.IHDR[ 9 ], 3 );
		assert.equal( chunks.PLTE.length, colorCount * 3 );
		assert.deepEqual( [ ...chunks.tRNS ], [ 0 ] );
		assert.ok( 'IEND' in chunks );
		assert.deepEqual( unpack( unzlibSync( chunks.IDAT ), width, height, chunks.IHDR[ 8 ] ), [ ...indices ] );

	} );

}

test( 'omits tRNS for opaque palettes', () => {

	const png = encodePng8( { width: 1, height: 1, indices: new Uint8Array( 1 ), palette: [ [ 1, 2, 3, 255 ] ] } );
	assert.ok( ! ( 'tRNS' in readChunks( png ) ) );

} );
