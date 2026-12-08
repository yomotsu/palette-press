// Runs an Emscripten-built libjxl tool (cjxl / djxl) once on in-memory files.
// The tools are built with EXIT_RUNTIME, so each run needs a fresh instance; the compiled module is reused.

export function createTool( factory, loadWasm ) {

	let compiledPromise = null;

	return async function run( args, inputs, outputName ) {

		if ( compiledPromise === null ) {

			compiledPromise = Promise.resolve().then( loadWasm ).catch( ( error ) => {

				compiledPromise = null;
				throw error;

			} );

		}

		const compiled = await compiledPromise;
		const output = [];
		let abortReason = null;
		const module = await factory( {
			print: ( line ) => output.push( String( line ) ),
			printErr: ( line ) => output.push( String( line ) ),
			onAbort: ( reason ) => {

				abortReason = reason;

			},
			instantiateWasm: ( imports, receiveInstance ) => {

				WebAssembly.instantiate( compiled, imports ).then( ( instance ) => receiveInstance( instance, compiled ) );
				return {};

			},
		} );

		module.FS.mkdir( '/work' );
		module.FS.chdir( '/work' );
		for ( const [ name, bytes ] of Object.entries( inputs ) ) module.FS.writeFile( name, bytes );

		let code;
		try {

			code = module.callMain( [ ...args, '--num_threads=0' ] );
			if ( typeof code !== 'number' ) code = 0;

		} catch ( error ) {

			if ( error && error.name === 'ExitStatus' ) {

				code = error.status;

			} else {

				throw new Error( `${ error && error.message ? error.message : error }\n${ output.join( '\n' ) }` );

			}

		}

		if ( abortReason !== null ) throw new Error( `Aborted(${ abortReason })\n${ output.join( '\n' ) }` );
		if ( code !== 0 || ! module.FS.analyzePath( outputName ).exists ) throw new Error( output.join( '\n' ) || `Exit code ${ code }` );
		return module.FS.readFile( outputName );

	};

}
