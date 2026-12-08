import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CancelledError, createPool } from '../src/pool.mjs';

// A stand-in for a Worker: answers each job after `delay` ms with payload * 2.
function fakeWorker( delay, log ) {

	const worker = {
		terminated: false,
		postMessage( { id, payload } ) {

			log.push( payload );
			setTimeout( () => {

				if ( ! worker.terminated ) worker.onmessage( { data: { id, result: payload * 2 } } );

			}, delay );

		},
		terminate() {

			worker.terminated = true;

		},
	};
	return worker;

}

test( 'runs jobs with limited concurrency', async () => {

	const log = [];
	let created = 0;
	const pool = createPool( 2, () => {

		created ++;
		return fakeWorker( 5, log );

	} );
	const results = await Promise.all( [ 1, 2, 3, 4, 5 ].map( ( value ) => pool.run( 'job', value ) ) );
	assert.deepEqual( results, [ 2, 4, 6, 8, 10 ] );
	assert.equal( created, 2 );

} );

test( 'cancel rejects running and queued jobs', async () => {

	const pool = createPool( 1, () => fakeWorker( 50, [] ) );
	const started = [];
	const running = pool.run( 'job', 1, { onStart: () => started.push( 1 ) } );
	const queued = pool.run( 'job', 2, { onStart: () => started.push( 2 ) } );
	pool.cancel();
	await assert.rejects( running, CancelledError );
	await assert.rejects( queued, CancelledError );
	assert.deepEqual( started, [ 1 ] );
	assert.equal( await pool.run( 'job', 3 ), 6 );

} );
