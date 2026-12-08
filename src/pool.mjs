// Runs jobs on up to `size` workers. cancel() terminates busy workers, so a long cjxl run stops at once.

export class CancelledError extends Error {

	constructor() {

		super( 'Cancelled' );
		this.name = 'CancelledError';

	}

}

export function createWorkerClient( worker ) {

	const pending = new Map();
	let nextId = 1;

	worker.onmessage = ( event ) => {

		const { id, result, error, progress } = event.data;
		const request = pending.get( id );
		if ( ! request ) return;

		if ( progress !== undefined ) {

			request.onProgress( progress );
			return;

		}

		pending.delete( id );
		if ( error !== undefined ) request.reject( new Error( error ) );
		else request.resolve( result );

	};

	worker.onerror = ( event ) => {

		const error = new Error( event.message || 'Worker error' );
		for ( const request of pending.values() ) request.reject( error );
		pending.clear();

	};

	return {
		call( type, payload, { transfer = [], onProgress = () => {} } = {} ) {

			const id = nextId ++;
			return new Promise( ( resolve, reject ) => {

				pending.set( id, { resolve, reject, onProgress } );
				worker.postMessage( { id, type, payload }, transfer );

			} );

		},
		terminate() {

			worker.terminate();
			for ( const request of pending.values() ) request.reject( new CancelledError() );
			pending.clear();

		},
	};

}

export function createPool( size, createWorker ) {

	const idle = [];
	const busy = new Set();
	const queue = [];
	let workerCount = 0;

	function next() {

		while ( queue.length > 0 && ( idle.length > 0 || workerCount < size ) ) {

			let client = idle.pop();
			if ( ! client ) {

				client = createWorkerClient( createWorker() );
				workerCount ++;

			}

			const job = queue.shift();
			busy.add( client );
			job.options.onStart?.();
			client.call( job.type, job.payload, job.options ).then( job.resolve, job.reject ).finally( () => {

				if ( ! busy.delete( client ) ) return;
				idle.push( client );
				next();

			} );

		}

	}

	return {
		run( type, payload, options = {} ) {

			return new Promise( ( resolve, reject ) => {

				queue.push( { type, payload, options, resolve, reject } );
				next();

			} );

		},
		cancel() {

			for ( const job of queue.splice( 0 ) ) job.reject( new CancelledError() );
			for ( const client of busy ) {

				busy.delete( client );
				client.terminate();
				workerCount --;

			}

		},
	};

}
