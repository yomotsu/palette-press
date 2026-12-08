// Decoders for the raw formats cjxl reads but browsers do not: PBM / PGM / PPM / PNM / PAM / PFM / PGX.

export const NETPBM_EXTENSIONS = [ '.pbm', '.pgm', '.ppm', '.pnm', '.pam', '.pfm' ];
export const PGX_EXTENSIONS = [ '.pgx' ];

function isWhitespace( byte ) {

	return byte === 0x20 || byte === 0x09 || byte === 0x0A || byte === 0x0D || byte === 0x0B || byte === 0x0C;

}

function createReader( bytes, offset ) {

	const reader = {
		offset,
		token() {

			while ( reader.offset < bytes.length ) {

				const byte = bytes[ reader.offset ];
				if ( byte === 0x23 ) {

					while ( reader.offset < bytes.length && bytes[ reader.offset ] !== 0x0A && bytes[ reader.offset ] !== 0x0D ) reader.offset ++;

				} else if ( isWhitespace( byte ) ) {

					reader.offset ++;

				} else {

					break;

				}

			}

			let token = '';
			while ( reader.offset < bytes.length && ! isWhitespace( bytes[ reader.offset ] ) && bytes[ reader.offset ] !== 0x23 ) {

				token += String.fromCharCode( bytes[ reader.offset ] );
				reader.offset ++;

			}

			if ( token === '' ) throw new Error( 'Unexpected end of file.' );
			return token;

		},
		integer() {

			const value = Number( reader.token() );
			if ( ! Number.isInteger( value ) || value < 0 ) throw new Error( 'Invalid header value.' );
			return value;

		},
	};

	return reader;

}

function checkSize( width, height ) {

	if ( width < 1 || height < 1 || width * height > 0x10000000 ) throw new Error( 'Invalid image size.' );

}

function toImage( width, height, channels, readSample ) {

	checkSize( width, height );
	const data = new Uint8ClampedArray( width * height * 4 );

	for ( let i = 0; i < width * height; i ++ ) {

		const sample = ( channel ) => readSample( i * channels + channel );

		if ( channels <= 2 ) {

			const gray = sample( 0 );
			data[ i * 4 ] = gray;
			data[ i * 4 + 1 ] = gray;
			data[ i * 4 + 2 ] = gray;
			data[ i * 4 + 3 ] = channels === 2 ? sample( 1 ) : 255;

		} else {

			data[ i * 4 ] = sample( 0 );
			data[ i * 4 + 1 ] = sample( 1 );
			data[ i * 4 + 2 ] = sample( 2 );
			data[ i * 4 + 3 ] = channels === 4 ? sample( 3 ) : 255;

		}

	}

	return { width, height, data };

}

function binarySampleReader( bytes, offset, maxval, sampleCount ) {

	const bytesPerSample = maxval > 255 ? 2 : 1;
	if ( offset + sampleCount * bytesPerSample > bytes.length ) throw new Error( 'Image data is truncated.' );

	return ( index ) => {

		const position = offset + index * bytesPerSample;
		const value = bytesPerSample === 2 ? ( bytes[ position ] << 8 ) | bytes[ position + 1 ] : bytes[ position ];
		return Math.round( Math.min( value, maxval ) * 255 / maxval );

	};

}

function decodePbm( bytes, binary, reader ) {

	const width = reader.integer();
	const height = reader.integer();
	checkSize( width, height );
	const bits = new Uint8Array( width * height );

	if ( binary ) {

		const offset = reader.offset + 1;
		const rowBytes = Math.ceil( width / 8 );
		if ( offset + rowBytes * height > bytes.length ) throw new Error( 'Image data is truncated.' );
		for ( let y = 0; y < height; y ++ ) {

			for ( let x = 0; x < width; x ++ ) {

				bits[ y * width + x ] = ( bytes[ offset + y * rowBytes + ( x >> 3 ) ] >> ( 7 - ( x & 7 ) ) ) & 1;

			}

		}

	} else {

		// ASCII bits may be written without separators.
		let i = 0;
		while ( i < bits.length ) {

			const digits = reader.token();
			for ( const digit of digits ) {

				if ( i < bits.length ) bits[ i ++ ] = digit === '1' ? 1 : 0;

			}

		}

	}

	// PBM: 1 is black.
	return toImage( width, height, 1, ( index ) => bits[ index ] ? 0 : 255 );

}

function decodePam( bytes, reader ) {

	const header = {};
	for ( ;; ) {

		const key = reader.token();
		if ( key === 'ENDHDR' ) break;
		if ( key === 'TUPLTYPE' ) {

			reader.token();
			continue;

		}

		header[ key ] = reader.integer();

	}

	const { WIDTH: width, HEIGHT: height, DEPTH: depth, MAXVAL: maxval } = header;
	if ( ! width || ! height || ! depth || depth > 4 || ! maxval || maxval > 65535 ) throw new Error( 'Unsupported PAM header.' );
	return toImage( width, height, depth, binarySampleReader( bytes, reader.offset + 1, maxval, width * height * depth ) );

}

function linearToSrgb( value ) {

	const linear = Math.min( 1, Math.max( 0, value ) );
	const encoded = linear <= 0.0031308 ? linear * 12.92 : 1.055 * Math.pow( linear, 1 / 2.4 ) - 0.055;
	return Math.round( encoded * 255 );

}

function decodePfm( bytes, channels, reader ) {

	const width = reader.integer();
	const height = reader.integer();
	const scale = Number( reader.token() );
	if ( ! Number.isFinite( scale ) || scale === 0 ) throw new Error( 'Invalid PFM scale.' );
	checkSize( width, height );

	const offset = reader.offset + 1;
	const littleEndian = scale < 0;
	if ( offset + width * height * channels * 4 > bytes.length ) throw new Error( 'Image data is truncated.' );
	const view = new DataView( bytes.buffer, bytes.byteOffset + offset );

	// PFM stores linear light, bottom row first.
	return toImage( width, height, channels, ( index ) => {

		const pixel = Math.floor( index / channels );
		const channel = index % channels;
		const x = pixel % width;
		const y = height - 1 - Math.floor( pixel / width );
		return linearToSrgb( view.getFloat32( ( ( y * width + x ) * channels + channel ) * 4, littleEndian ) );

	} );

}

export function decodeNetpbm( bytes ) {

	const magic = String.fromCharCode( bytes[ 0 ], bytes[ 1 ] );
	const reader = createReader( bytes, 2 );

	switch ( magic ) {

		case 'P1' :
			return decodePbm( bytes, false, reader );

		case 'P4' :
			return decodePbm( bytes, true, reader );

		case 'P2' :
		case 'P3' :
		case 'P5' :
		case 'P6' : {

			const channels = magic === 'P2' || magic === 'P5' ? 1 : 3;
			const width = reader.integer();
			const height = reader.integer();
			const maxval = reader.integer();
			if ( maxval < 1 || maxval > 65535 ) throw new Error( 'Invalid maxval.' );
			checkSize( width, height );

			if ( magic === 'P5' || magic === 'P6' ) {

				return toImage( width, height, channels, binarySampleReader( bytes, reader.offset + 1, maxval, width * height * channels ) );

			}

			const samples = new Uint8Array( width * height * channels );
			for ( let i = 0; i < samples.length; i ++ ) samples[ i ] = Math.round( Math.min( reader.integer(), maxval ) * 255 / maxval );
			return toImage( width, height, channels, ( index ) => samples[ index ] );

		}

		case 'P7' :
			return decodePam( bytes, reader );

		case 'PF' :
			return decodePfm( bytes, 3, reader );

		case 'Pf' :
			return decodePfm( bytes, 1, reader );

		default :
			throw new Error( 'Not a Netpbm image.' );

	}

}

// PGX (JPEG 2000 conformance format): "PG ML +8 640 480\n" then one grayscale sample per pixel.
export function decodePgx( bytes ) {

	let headerEnd = bytes.indexOf( 0x0A );
	if ( headerEnd < 0 ) throw new Error( 'Not a PGX image.' );
	const header = new TextDecoder().decode( bytes.subarray( 0, headerEnd ) );
	const match = /^PG\s*(ML|LM)\s*([+-]?)\s*(\d+)\s+(\d+)\s+(\d+)\s*$/.exec( header );
	if ( ! match ) throw new Error( 'Not a PGX image.' );

	const bigEndian = match[ 1 ] === 'ML';
	const signed = match[ 2 ] === '-';
	const depth = Number( match[ 3 ] );
	const width = Number( match[ 4 ] );
	const height = Number( match[ 5 ] );
	if ( depth < 1 || depth > 32 ) throw new Error( 'Unsupported PGX bit depth.' );
	checkSize( width, height );

	const bytesPerSample = depth <= 8 ? 1 : depth <= 16 ? 2 : 4;
	headerEnd ++;
	if ( headerEnd + width * height * bytesPerSample > bytes.length ) throw new Error( 'Image data is truncated.' );
	const view = new DataView( bytes.buffer, bytes.byteOffset + headerEnd );
	const max = Math.pow( 2, depth ) - 1;
	const offset = signed ? Math.pow( 2, depth - 1 ) : 0;

	return toImage( width, height, 1, ( index ) => {

		let value;
		if ( bytesPerSample === 1 ) value = signed ? view.getInt8( index ) : view.getUint8( index );
		else if ( bytesPerSample === 2 ) value = signed ? view.getInt16( index * 2, ! bigEndian ) : view.getUint16( index * 2, ! bigEndian );
		else value = signed ? view.getInt32( index * 4, ! bigEndian ) : view.getUint32( index * 4, ! bigEndian );
		return Math.round( Math.min( max, Math.max( 0, value + offset ) ) * 255 / max );

	} );

}

// Reads only the header: { width, height } or null.
export function readNetpbmSize( bytes ) {

	try {

		const magic = String.fromCharCode( bytes[ 0 ], bytes[ 1 ] );
		const reader = createReader( bytes, 2 );

		if ( magic === 'P7' ) {

			const header = {};
			for ( ;; ) {

				const key = reader.token();
				if ( key === 'ENDHDR' ) break;
				if ( key === 'WIDTH' || key === 'HEIGHT' ) header[ key ] = reader.integer();

			}

			return header.WIDTH && header.HEIGHT ? { width: header.WIDTH, height: header.HEIGHT } : null;

		}

		if ( ! /^P[1-6]$|^P[Ff]$/.test( magic ) ) return null;
		return { width: reader.integer(), height: reader.integer() };

	} catch ( error ) {

		return null;

	}

}

export function readPgxSize( bytes ) {

	const header = new TextDecoder().decode( bytes.subarray( 0, Math.min( bytes.length, 128 ) ) );
	const match = /^PG\s*(?:ML|LM)\s*[+-]?\s*\d+\s+(\d+)\s+(\d+)/.exec( header );
	return match ? { width: Number( match[ 1 ] ), height: Number( match[ 2 ] ) } : null;

}
