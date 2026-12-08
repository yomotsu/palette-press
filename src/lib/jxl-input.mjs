import { maxColorsFor } from './colors.mjs';
import { encodePng8 } from './png8.mjs';

// cjxl input for an indexed image. PNG-8 is the smallest file up to 256 colors;
// past that a raw PAM carries the pixels and libjxl rebuilds the palette itself.
export function jxlInput( { width, height, indices, palette } ) {

	if ( palette.length <= 256 ) return { name: 'input.png', bytes: encodePng8( { width, height, indices, palette } ) };

	const opaque = palette.every( ( color ) => color[ 3 ] === 255 );
	const channels = opaque ? 3 : 4;
	const header = new TextEncoder().encode( `P7\nWIDTH ${ width }\nHEIGHT ${ height }\nDEPTH ${ channels }\nMAXVAL 255\nTUPLTYPE ${ opaque ? 'RGB' : 'RGB_ALPHA' }\nENDHDR\n` );
	const bytes = new Uint8Array( header.length + width * height * channels );
	bytes.set( header, 0 );

	for ( let i = 0, offset = header.length; i < indices.length; i ++, offset += channels ) {

		const color = palette[ indices[ i ] ];
		bytes[ offset ] = color[ 0 ];
		bytes[ offset + 1 ] = color[ 1 ];
		bytes[ offset + 2 ] = color[ 2 ];
		if ( channels === 4 ) bytes[ offset + 3 ] = color[ 3 ];

	}

	return { name: 'input.pam', bytes };

}

// Make sure libjxl stores every count the app allows as a palette, whatever its own default.
export const JXL_PALETTE_ARGS = [ `--modular_palette_colors=${ maxColorsFor( 'jxl' ) }` ];
