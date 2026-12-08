import createCjxl from '../vendor/cjxl/wasm/cjxl.mjs';
import createDjxl from '../vendor/cjxl/wasm/djxl.mjs';
import cjxlWasmUrl from '../vendor/cjxl/wasm/cjxl.wasm?url';
import djxlWasmUrl from '../vendor/cjxl/wasm/djxl.wasm?url';
import { createTool } from './lib/jxl-tool.mjs';
import { decodeHeif, HEIF_EXTENSIONS } from './lib/heif.mjs';
import { decodeNetpbm, decodePgx, NETPBM_EXTENSIONS, PGX_EXTENSIONS } from './lib/netpbm.mjs';
import { quantize, renderIndexed } from './lib/palette.mjs';
import { encodePng8 } from './lib/png8.mjs';
import { JXL_PALETTE_ARGS, jxlInput } from './lib/jxl-input.mjs';

const cjxl = createTool( createCjxl, () => WebAssembly.compileStreaming( fetch( cjxlWasmUrl ) ) );
const djxl = createTool( createDjxl, () => WebAssembly.compileStreaming( fetch( djxlWasmUrl ) ) );

// The preview worker keeps the last decoded image so changing settings does not decode again.
let cached = { key: null, image: null };

function extensionOf( name ) {

	const dot = name.lastIndexOf( '.' );
	return dot > 0 ? name.slice( dot ).toLowerCase() : '';

}

async function decodeWithBrowser( blob ) {

	const bitmap = await createImageBitmap( blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'default' } );
	try {

		const canvas = new OffscreenCanvas( bitmap.width, bitmap.height );
		const context = canvas.getContext( '2d', { willReadFrequently: true } );
		context.drawImage( bitmap, 0, 0 );
		const { data } = context.getImageData( 0, 0, bitmap.width, bitmap.height );
		return { width: bitmap.width, height: bitmap.height, data };

	} finally {

		bitmap.close();

	}

}

async function decode( name, file ) {

	const extension = extensionOf( name );
	if ( extension === '.jxl' ) {

		const bytes = new Uint8Array( await file.arrayBuffer() );
		const decoded = await djxl( [ 'input.jxl', 'output.png' ], { 'input.jxl': bytes }, 'output.png' );
		return decodeWithBrowser( new Blob( [ decoded ], { type: 'image/png' } ) );

	}

	if ( HEIF_EXTENSIONS.includes( extension ) ) return decodeHeif( new Uint8Array( await file.arrayBuffer() ) );
	if ( NETPBM_EXTENSIONS.includes( extension ) ) return decodeNetpbm( new Uint8Array( await file.arrayBuffer() ) );
	if ( PGX_EXTENSIONS.includes( extension ) ) return decodePgx( new Uint8Array( await file.arrayBuffer() ) );
	return decodeWithBrowser( file );

}

async function decodeCached( key, name, file ) {

	if ( cached.key !== key ) {

		cached = { key: null, image: null };
		cached = { key, image: await decode( name, file ) };

	}

	return cached.image;

}

function encode( image, indexed, format, effort ) {

	const indexedImage = { width: image.width, height: image.height, indices: indexed.indices, palette: indexed.palette };
	if ( format === 'png' ) return encodePng8( indexedImage );

	// libjxl's modular mode detects the limited color count and stores it as a palette transform.
	const input = jxlInput( indexedImage );
	return cjxl( [ input.name, 'output.jxl', '-d', '0', '-e', String( effort ), ...JXL_PALETTE_ARGS ], { [ input.name ]: input.bytes }, 'output.jxl' );

}

const handlers = {
	async convert( { name, file, options, format, effort } ) {

		const image = await decode( name, file );
		const indexed = quantize( image, { ...options, format } );
		const bytes = await encode( image, indexed, format, effort );
		return { result: { bytes, colors: indexed.palette.length, width: image.width, height: image.height }, transfer: [ bytes.buffer ] };

	},
	async preview( { key, name, file, options }, id ) {

		const image = await decodeCached( key, name, file );
		const indexed = quantize( image, options, ( progress ) => {

			self.postMessage( { id, progress } );

		} );
		const original = new Uint8ClampedArray( image.data );
		const reduced = renderIndexed( indexed );
		const result = {
			width: image.width,
			height: image.height,
			original,
			reduced,
			palette: indexed.palette,
			counts: indexed.counts,
			exact: indexed.exact,
		};
		return { result, transfer: [ original.buffer, reduced.buffer ] };

	},
};

self.onmessage = async ( event ) => {

	const { id, type, payload } = event.data;

	try {

		const { result, transfer } = await handlers[ type ]( payload, id );
		self.postMessage( { id, result }, transfer );

	} catch ( error ) {

		self.postMessage( { id, error: error && error.message ? error.message : String( error ) } );

	}

};
