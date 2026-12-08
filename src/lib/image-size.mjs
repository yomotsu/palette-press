// Image dimensions from file headers, for formats the browser cannot show as a thumbnail.
// Each reader returns { width, height } after orientation, or null when the header is not in the bytes given.

import { HEIF_EXTENSIONS } from './heif.mjs';
import { NETPBM_EXTENSIONS, PGX_EXTENSIONS, readNetpbmSize, readPgxSize } from './netpbm.mjs';

const JXL_CONTAINER_SIGNATURE = [ 0, 0, 0, 0x0C, 0x4A, 0x58, 0x4C, 0x20, 0x0D, 0x0A, 0x87, 0x0A ];
const JXL_RATIOS = [ [ 1, 1 ], [ 12, 10 ], [ 4, 3 ], [ 3, 2 ], [ 16, 9 ], [ 5, 4 ], [ 2, 1 ] ];

function readUint32( bytes, offset ) {

	return ( ( bytes[ offset ] << 24 ) | ( bytes[ offset + 1 ] << 16 ) | ( bytes[ offset + 2 ] << 8 ) | bytes[ offset + 3 ] ) >>> 0;

}

// ISO BMFF boxes (JPEG XL container, HEIF) between start and end.
function readBoxes( bytes, start, end ) {

	const boxes = [];
	let offset = start;

	while ( offset + 8 <= end ) {

		let size = readUint32( bytes, offset );
		const type = String.fromCharCode( ...bytes.subarray( offset + 4, offset + 8 ) );
		let header = 8;

		if ( size === 1 ) {

			if ( offset + 16 > end ) break;
			size = readUint32( bytes, offset + 8 ) * 0x100000000 + readUint32( bytes, offset + 12 );
			header = 16;

		} else if ( size === 0 ) {

			size = end - offset;

		}

		if ( size < header ) break;
		boxes.push( { type, start: offset + header, end: Math.min( offset + size, end ) } );
		offset += size;

	}

	return boxes;

}

// JPEG XL codestream: SizeHeader, then ImageMetadata for the orientation. Bits are read LSB first.
function readJxlCodestreamSize( bytes, offset ) {

	if ( bytes[ offset ] !== 0xFF || bytes[ offset + 1 ] !== 0x0A ) return null;
	let position = ( offset + 2 ) * 8;

	const bits = ( count ) => {

		let value = 0;
		for ( let i = 0; i < count; i ++, position ++ ) {

			const byte = bytes[ position >> 3 ];
			if ( byte === undefined ) throw new RangeError( 'Truncated JPEG XL header.' );
			value += ( ( byte >> ( position & 7 ) ) & 1 ) * 2 ** i;

		}

		return value;

	};
	const sizeU32 = () => 1 + bits( [ 9, 13, 18, 30 ][ bits( 2 ) ] );

	const small = bits( 1 );
	const height = small ? ( bits( 5 ) + 1 ) * 8 : sizeU32();
	const ratio = bits( 3 );
	let width;
	if ( ratio === 0 ) width = small ? ( bits( 5 ) + 1 ) * 8 : sizeU32();
	else width = Math.floor( height * JXL_RATIOS[ ratio - 1 ][ 0 ] / JXL_RATIOS[ ratio - 1 ][ 1 ] );

	let orientation = 1;
	if ( ! bits( 1 ) && bits( 1 ) ) orientation = 1 + bits( 3 );
	return orientation > 4 ? { width: height, height: width } : { width, height };

}

export function readJxlSize( bytes ) {

	try {

		if ( ! JXL_CONTAINER_SIGNATURE.every( ( value, i ) => bytes[ i ] === value ) ) return readJxlCodestreamSize( bytes, 0 );

		for ( const box of readBoxes( bytes, 0, bytes.length ) ) {

			if ( box.type === 'jxlc' ) return readJxlCodestreamSize( bytes, box.start );
			// Partial codestream boxes start with a 4-byte index.
			if ( box.type === 'jxlp' ) return readJxlCodestreamSize( bytes, box.start + 4 );

		}

		return null;

	} catch ( error ) {

		return null;

	}

}

// HEIF: the primary item's ispe property, swapped when its irot turns it by 90° or 270°.
export function readHeifSize( bytes ) {

	try {

		const meta = readBoxes( bytes, 0, bytes.length ).find( ( box ) => box.type === 'meta' );
		if ( ! meta ) return null;
		const children = readBoxes( bytes, meta.start + 4, meta.end );
		const pitm = children.find( ( box ) => box.type === 'pitm' );
		const iprp = children.find( ( box ) => box.type === 'iprp' );
		if ( ! pitm || ! iprp ) return null;

		const pitmVersion = bytes[ pitm.start ];
		const primaryId = pitmVersion === 0 ? ( bytes[ pitm.start + 4 ] << 8 ) | bytes[ pitm.start + 5 ] : readUint32( bytes, pitm.start + 4 );
		const iprpChildren = readBoxes( bytes, iprp.start, iprp.end );
		const ipco = iprpChildren.find( ( box ) => box.type === 'ipco' );
		if ( ! ipco ) return null;
		const properties = readBoxes( bytes, ipco.start, ipco.end );

		const associated = [];
		for ( const ipma of iprpChildren.filter( ( box ) => box.type === 'ipma' ) ) {

			const version = bytes[ ipma.start ];
			const wideIndex = bytes[ ipma.start + 3 ] & 1;
			let offset = ipma.start + 4;
			const entryCount = readUint32( bytes, offset );
			offset += 4;

			for ( let i = 0; i < entryCount; i ++ ) {

				const itemId = version < 1 ? ( bytes[ offset ] << 8 ) | bytes[ offset + 1 ] : readUint32( bytes, offset );
				offset += version < 1 ? 2 : 4;
				const count = bytes[ offset ++ ];

				for ( let j = 0; j < count; j ++ ) {

					// The top bit marks the property as essential; the rest is a 1-based index into ipco.
					const index = wideIndex ? ( ( bytes[ offset ] << 8 ) | bytes[ offset + 1 ] ) & 0x7FFF : bytes[ offset ] & 0x7F;
					offset += wideIndex ? 2 : 1;
					if ( itemId === primaryId && index > 0 ) associated.push( properties[ index - 1 ] );

				}

			}

		}

		const ispe = associated.find( ( box ) => box && box.type === 'ispe' );
		if ( ! ispe ) return null;
		const width = readUint32( bytes, ispe.start + 4 );
		const height = readUint32( bytes, ispe.start + 8 );
		const irot = associated.find( ( box ) => box && box.type === 'irot' );
		const quarterTurns = irot ? bytes[ irot.start ] & 3 : 0;
		return quarterTurns % 2 === 1 ? { width: height, height: width } : { width, height };

	} catch ( error ) {

		return null;

	}

}

export function readImageSize( bytes, extension ) {

	if ( extension === '.jxl' ) return readJxlSize( bytes );
	if ( HEIF_EXTENSIONS.includes( extension ) ) return readHeifSize( bytes );
	if ( NETPBM_EXTENSIONS.includes( extension ) ) return readNetpbmSize( bytes );
	if ( PGX_EXTENSIONS.includes( extension ) ) return readPgxSize( bytes );
	return null;

}
