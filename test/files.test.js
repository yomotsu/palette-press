import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasThumbnail, isSupported, outputName, uniquePaths } from '../src/files.mjs';

test( 'accepts the supported input formats, JPEG XL included', () => {

	for ( const name of [ 'a.png', 'b.JPG', 'c.jxl', 'd.heic', 'e.pam', 'f.pgx', 'g.webp' ] ) assert.ok( isSupported( name ), name );
	for ( const name of [ 'a.txt', '.hidden.png', 'noext' ] ) assert.ok( ! isSupported( name ), name );

} );

test( 'shows thumbnails only for formats the browser can display', () => {

	assert.ok( hasThumbnail( 'a.png' ) );
	assert.ok( ! hasThumbnail( 'a.jxl' ) );
	assert.ok( ! hasThumbnail( 'a.ppm' ) );

} );

test( 'names outputs after the input', () => {

	assert.equal( outputName( 'photo.jpeg', 'jxl' ), 'photo.jxl' );
	assert.equal( outputName( 'icon.png', 'png' ), 'icon.png' );
	assert.equal( outputName( 'a.b.gif', 'png' ), 'a.b.png' );

} );

test( 'renames clashing ZIP entries', () => {

	assert.deepEqual( uniquePaths( [ 'a.png', 'A.png', 'x/a.png', 'a.png' ] ), [ 'a.png', 'A-1.png', 'x/a.png', 'a-2.png' ] );

} );
