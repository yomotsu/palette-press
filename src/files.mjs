import { HEIF_EXTENSIONS } from './lib/heif.mjs';
import { NETPBM_EXTENSIONS, PGX_EXTENSIONS } from './lib/netpbm.mjs';

export const SUPPORTED_EXTENSIONS = [
	'.png', '.apng', '.gif', '.jpg', '.jpeg', '.webp', '.avif', '.bmp', '.ico', '.jxl',
	...HEIF_EXTENSIONS, ...NETPBM_EXTENSIONS, ...PGX_EXTENSIONS,
];

// Browsers cannot show these, so their rows get a text placeholder instead of a thumbnail.
const NO_THUMBNAIL_EXTENSIONS = [ '.jxl', ...HEIF_EXTENSIONS, ...NETPBM_EXTENSIONS, ...PGX_EXTENSIONS ];

export function extensionOf( name ) {

	const dot = name.lastIndexOf( '.' );
	return dot > 0 ? name.slice( dot ).toLowerCase() : '';

}

export function isSupported( name ) {

	return ! name.startsWith( '.' ) && SUPPORTED_EXTENSIONS.includes( extensionOf( name ) );

}

export function hasThumbnail( name ) {

	return ! NO_THUMBNAIL_EXTENSIONS.includes( extensionOf( name ) );

}

function readEntries( reader ) {

	return new Promise( ( resolve, reject ) => reader.readEntries( resolve, reject ) );

}

function readFileEntry( entry ) {

	return new Promise( ( resolve, reject ) => entry.file( resolve, reject ) );

}

async function collectEntry( entry, directory, collected ) {

	if ( entry.name.startsWith( '.' ) ) return;

	if ( entry.isFile ) {

		try {

			collected.push( { file: await readFileEntry( entry ), directory } );

		} catch ( error ) {

			// Unreadable files are skipped like unsupported ones.

		}

		return;

	}

	if ( ! entry.isDirectory ) return;
	const path = directory ? `${ directory }/${ entry.name }` : entry.name;
	const reader = entry.createReader();
	const children = [];
	for ( ;; ) {

		const batch = await readEntries( reader ).catch( () => [] );
		if ( batch.length === 0 ) break;
		children.push( ...batch );

	}

	for ( const child of children ) await collectEntry( child, path, collected );

}

// Returns [ { file, directory } ] for supported images, walking dropped folders.
export async function filesFromDataTransfer( dataTransfer ) {

	const entries = [ ...dataTransfer.items ].map( ( item ) => item.webkitGetAsEntry?.() ).filter( Boolean );
	let collected;

	if ( entries.length > 0 ) {

		collected = [];
		for ( const entry of entries ) await collectEntry( entry, '', collected );

	} else {

		collected = [ ...dataTransfer.files ].map( ( file ) => ( { file, directory: '' } ) );

	}

	return collected.filter( ( { file } ) => isSupported( file.name ) );

}

export function outputName( name, format ) {

	const dot = name.lastIndexOf( '.' );
	const base = dot > 0 ? name.slice( 0, dot ) : name;
	return `${ base }.${ format === 'jxl' ? 'jxl' : 'png' }`;

}

// ZIP entries must be unique: "a.png" and "a.jpg" both become "a.png", so the later one gets "a-1.png".
export function uniquePaths( paths ) {

	const used = new Set();
	return paths.map( ( path ) => {

		let candidate = path;
		const dot = path.lastIndexOf( '.' );
		for ( let i = 1; used.has( candidate.toLowerCase() ); i ++ ) candidate = `${ path.slice( 0, dot ) }-${ i }${ path.slice( dot ) }`;
		used.add( candidate.toLowerCase() );
		return candidate;

	} );

}
