import createCjxl from '../vendor/cjxl/wasm/cjxl.mjs';
import createDjxl from '../vendor/cjxl/wasm/djxl.mjs';
import cjxlWasmUrl from '../vendor/cjxl/wasm/cjxl.wasm?url';
import djxlWasmUrl from '../vendor/cjxl/wasm/djxl.wasm?url';
import { createTool } from './lib/jxl-tool.mjs';
import { decodeHeif, HEIF_EXTENSIONS } from './lib/heif.mjs';
import { decodeNetpbm, decodePgx, NETPBM_EXTENSIONS, PGX_EXTENSIONS } from './lib/netpbm.mjs';
import { quantize, renderIndexed } from './lib/palette.mjs';
import { encodePng8 } from './lib/png8.mjs';

const cjxl = createTool( createCjxl, () => WebAssembly.compileStreaming( fetch( cjxlWasmUrl ) ) );
const djxl = createTool( createDjxl, () => WebAssembly.compileStreaming( fetch( djxlWasmUrl ) ) );

let image = null;
let indexed = null;
let png = null;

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

async function decode( name, bytes ) {

	const extension = extensionOf( name );

	if ( extension === '.jxl' ) {

		const decoded = await djxl( [ 'input.jxl', 'output.png' ], { 'input.jxl': bytes }, 'output.png' );
		return decodeWithBrowser( new Blob( [ decoded ], { type: 'image/png' } ) );

	}

	if ( HEIF_EXTENSIONS.includes( extension ) ) return decodeHeif( bytes );
	if ( NETPBM_EXTENSIONS.includes( extension ) ) return decodeNetpbm( bytes );
	if ( PGX_EXTENSIONS.includes( extension ) ) return decodePgx( bytes );
	return decodeWithBrowser( new Blob( [ bytes ] ) );

}

async function encode( format, effort ) {

	if ( png === null ) png = encodePng8( { width: image.width, height: image.height, ...indexed } );
	if ( format === 'png' ) return png.slice();

	// libjxl's modular mode detects the small color count and stores it as a palette transform.
	return cjxl( [ 'input.png', 'output.jxl', '-d', '0', '-e', String( effort ) ], { 'input.png': png }, 'output.jxl' );

}

const handlers = {
	async load( { name, bytes } ) {

		image = null;
		indexed = null;
		png = null;
		image = await decode( name, bytes );
		const data = new Uint8ClampedArray( image.data );
		return { result: { width: image.width, height: image.height, data }, transfer: [ data.buffer ] };

	},
	async quantize( { options }, id ) {

		png = null;
		indexed = await quantize( image, options, ( progress ) => {

			self.postMessage( { id, progress } );

		} );
		const data = renderIndexed( indexed );
		const result = {
			width: image.width,
			height: image.height,
			data,
			palette: indexed.palette,
			counts: indexed.counts,
			exact: indexed.exact,
		};
		return { result, transfer: [ data.buffer ] };

	},
	async encode( { format, effort } ) {

		const bytes = await encode( format, effort );
		return { result: bytes, transfer: [ bytes.buffer ] };

	},
};

// Jobs run one at a time so a new request never sees a half-updated image.
let queue = Promise.resolve();

self.onmessage = ( event ) => {

	const { id, type, payload } = event.data;
	queue = queue.then( async () => {

		try {

			const { result, transfer } = await handlers[ type ]( payload, id );
			self.postMessage( { id, result }, transfer );

		} catch ( error ) {

			self.postMessage( { id, error: error && error.message ? error.message : String( error ) } );

		}

	} );

};
