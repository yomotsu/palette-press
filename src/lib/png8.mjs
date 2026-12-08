import { zlibSync } from 'fflate';

const PNG_SIGNATURE = [ 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A ];

let crcTable = null;

function crc32( bytes, start, end ) {

	if ( crcTable === null ) {

		crcTable = new Uint32Array( 256 );
		for ( let n = 0; n < 256; n ++ ) {

			let c = n;
			for ( let k = 0; k < 8; k ++ ) c = c & 1 ? 0xEDB88320 ^ ( c >>> 1 ) : c >>> 1;
			crcTable[ n ] = c >>> 0;

		}

	}

	let crc = 0xFFFFFFFF;
	for ( let i = start; i < end; i ++ ) crc = crcTable[ ( crc ^ bytes[ i ] ) & 0xFF ] ^ ( crc >>> 8 );
	return ( crc ^ 0xFFFFFFFF ) >>> 0;

}

function chunk( type, data ) {

	const bytes = new Uint8Array( 12 + data.length );
	const view = new DataView( bytes.buffer );
	view.setUint32( 0, data.length );
	for ( let i = 0; i < 4; i ++ ) bytes[ 4 + i ] = type.charCodeAt( i );
	bytes.set( data, 8 );
	view.setUint32( 8 + data.length, crc32( bytes, 4, 8 + data.length ) );
	return bytes;

}

export function bitDepthFor( colorCount ) {

	if ( colorCount <= 2 ) return 1;
	if ( colorCount <= 4 ) return 2;
	if ( colorCount <= 16 ) return 4;
	return 8;

}

// palette: array of [ r, g, b, a ]. indices: one palette index per pixel.
// Entries with alpha must come first so the tRNS chunk stays short; see sortPalette in palette.mjs.
export function encodePng8( { width, height, indices, palette } ) {

	if ( palette.length < 1 || palette.length > 256 ) throw new RangeError( 'PNG-8 needs 1 to 256 palette entries.' );

	const bitDepth = bitDepthFor( palette.length );
	const pixelsPerByte = 8 / bitDepth;
	const rowBytes = Math.ceil( width / pixelsPerByte );
	const raw = new Uint8Array( ( rowBytes + 1 ) * height );

	// Filter type 0 (None) on every row: the PNG spec recommends it for indexed images.
	for ( let y = 0; y < height; y ++ ) {

		const rowStart = y * ( rowBytes + 1 ) + 1;
		const pixelStart = y * width;

		if ( bitDepth === 8 ) {

			raw.set( indices.subarray( pixelStart, pixelStart + width ), rowStart );
			continue;

		}

		for ( let x = 0; x < width; x ++ ) {

			const shift = 8 - bitDepth * ( ( x % pixelsPerByte ) + 1 );
			raw[ rowStart + Math.floor( x / pixelsPerByte ) ] |= indices[ pixelStart + x ] << shift;

		}

	}

	const header = new Uint8Array( 13 );
	const headerView = new DataView( header.buffer );
	headerView.setUint32( 0, width );
	headerView.setUint32( 4, height );
	header[ 8 ] = bitDepth;
	header[ 9 ] = 3; // indexed color

	const plte = new Uint8Array( palette.length * 3 );
	let transparentCount = 0;
	for ( let i = 0; i < palette.length; i ++ ) {

		plte[ i * 3 ] = palette[ i ][ 0 ];
		plte[ i * 3 + 1 ] = palette[ i ][ 1 ];
		plte[ i * 3 + 2 ] = palette[ i ][ 2 ];
		if ( palette[ i ][ 3 ] < 255 ) transparentCount = i + 1;

	}

	const chunks = [
		chunk( 'IHDR', header ),
		// Declare sRGB so decoders do not apply a gamma guess.
		chunk( 'sRGB', new Uint8Array( [ 0 ] ) ),
		chunk( 'PLTE', plte ),
	];

	if ( transparentCount > 0 ) {

		const trns = new Uint8Array( transparentCount );
		for ( let i = 0; i < transparentCount; i ++ ) trns[ i ] = palette[ i ][ 3 ];
		chunks.push( chunk( 'tRNS', trns ) );

	}

	chunks.push( chunk( 'IDAT', zlibSync( raw, { level: 9, mem: 12 } ) ) );
	chunks.push( chunk( 'IEND', new Uint8Array( 0 ) ) );

	const size = PNG_SIGNATURE.length + chunks.reduce( ( total, part ) => total + part.length, 0 );
	const png = new Uint8Array( size );
	png.set( PNG_SIGNATURE, 0 );
	let offset = PNG_SIGNATURE.length;
	for ( const part of chunks ) {

		png.set( part, offset );
		offset += part.length;

	}

	return png;

}
