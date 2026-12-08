export const HEIF_EXTENSIONS = [ '.heic', '.heif' ];

let libheifPromise = null;

function loadLibheif() {

	if ( libheifPromise === null ) {

		libheifPromise = import( 'libheif-js/wasm-bundle.js' ).then( ( { default: libheif } ) => libheif ).catch( ( error ) => {

			libheifPromise = null;
			throw error;

		} );

	}

	return libheifPromise;

}

export async function decodeHeif( bytes ) {

	const libheif = await loadLibheif();
	const decoder = new libheif.HeifDecoder();
	const images = decoder.decode( bytes );
	if ( ! images || images.length === 0 ) throw new Error( 'No image found in the HEIF file.' );

	try {

		const image = images.find( ( candidate ) => candidate.is_primary() ) || images[ 0 ];
		const width = image.get_width();
		const height = image.get_height();
		const target = { data: new Uint8ClampedArray( width * height * 4 ), width, height };

		const data = await new Promise( ( resolve, reject ) => {

			image.display( target, ( result ) => {

				if ( result && result.data ) resolve( new Uint8ClampedArray( result.data ) );
				else reject( new Error( 'Could not decode the HEIF image.' ) );

			} );

		} );

		return { width, height, data };

	} finally {

		for ( const image of images ) image.free();

	}

}
