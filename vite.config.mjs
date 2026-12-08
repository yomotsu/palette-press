import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const repoRoot = dirname( fileURLToPath( import.meta.url ) );
const wasmDirectory = resolve( repoRoot, 'vendor/cjxl/wasm' );
const requiredWasmFiles = [ 'cjxl.mjs', 'cjxl.wasm', 'djxl.mjs', 'djxl.wasm' ];
const nodeModuleShimId = '\0palette-press-node-module-shim';
const packageJson = JSON.parse( readFileSync( resolve( repoRoot, 'package.json' ), 'utf8' ) );

// The Emscripten glue imports node:module on its Node.js path; the browser never takes it.
function nodeModuleShimPlugin() {

	return {
		name: 'palette-press-node-module-shim',
		enforce: 'pre',
		resolveId( source ) {

			if ( source === 'node:module' ) return nodeModuleShimId;

		},
		load( id ) {

			if ( id !== nodeModuleShimId ) return;
			return 'export function createRequire() { throw new Error( \'Node.js modules are unavailable in the browser.\' ); }';

		},
	};

}

function wasmCheckPlugin() {

	return {
		name: 'palette-press-wasm-check',
		buildStart() {

			const missingFiles = requiredWasmFiles.filter( ( file ) => ! existsSync( resolve( wasmDirectory, file ) ) );
			if ( missingFiles.length > 0 ) this.error( `Missing WebAssembly files: ${ missingFiles.join( ', ' ) }. Run npm run build-cjxl-wasm first.` );

		},
	};

}

export default defineConfig( {
	base: './',
	plugins: [ nodeModuleShimPlugin(), wasmCheckPlugin() ],
	define: {
		__APP_VERSION__: JSON.stringify( packageJson.version ),
	},
	worker: {
		format: 'es',
		plugins: () => [ nodeModuleShimPlugin() ],
	},
	build: {
		outDir: 'dist',
		emptyOutDir: true,
	},
} );
