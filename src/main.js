import { t, translateDocument } from './i18n.mjs';
import { clampColors } from './lib/colors.mjs';
import { QUANTIZERS, DITHERS } from './lib/options.mjs';

const FORMAT_NAMES = { jxl: 'JPEG XL', png: 'PNG-8' };
const MIME_TYPES = { jxl: 'image/jxl', png: 'image/png' };
const SETTINGS_KEY = 'palette-press:settings';

const $ = ( id ) => document.getElementById( id );
const elements = {
	colors: $( 'colors' ),
	colorsRange: $( 'colors-range' ),
	quantizer: $( 'quantizer' ),
	dither: $( 'dither' ),
	effort: $( 'effort' ),
	effortValue: $( 'effort-value' ),
	effortField: $( 'effort-field' ),
	preview: $( 'preview' ),
	download: $( 'download' ),
	status: $( 'status' ),
	stats: $( 'stats' ),
	statsSource: $( 'stats-source' ),
	statsOutput: $( 'stats-output' ),
	statsColors: $( 'stats-colors' ),
	stage: $( 'stage' ),
	dropZone: $( 'drop-zone' ),
	viewer: $( 'viewer' ),
	viewerScroll: $( 'viewer-scroll' ),
	viewerLabels: $( 'viewer-labels' ),
	fileName: $( 'file-name' ),
	choose: $( 'choose' ),
	frame: $( 'frame' ),
	originalCanvas: $( 'original-canvas' ),
	reducedCanvas: $( 'reduced-canvas' ),
	split: $( 'split' ),
	palette: $( 'palette' ),
	paletteCount: $( 'palette-count' ),
	paletteEmpty: $( 'palette-empty' ),
	fileInput: $( 'file-input' ),
};

const state = {
	file: null,
	busy: false,
	quantized: null,
	quantizedKey: null,
	output: null,
	outputKey: null,
};

// Worker RPC ----------------------------------------------------------------

const worker = new Worker( new URL( './worker.js', import.meta.url ), { type: 'module' } );
const pending = new Map();
let requestId = 0;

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

function call( type, payload, { transfer = [], onProgress = () => {} } = {} ) {

	const id = ++ requestId;
	return new Promise( ( resolve, reject ) => {

		pending.set( id, { resolve, reject, onProgress } );
		worker.postMessage( { id, type, payload }, transfer );

	} );

}

// Settings ------------------------------------------------------------------

function fillSelect( select, values, prefix ) {

	for ( const value of values ) {

		const option = document.createElement( 'option' );
		option.value = value;
		option.textContent = t( `${ prefix }.${ value }` );
		select.append( option );

	}

}

function readSettings() {

	return {
		colors: clampColors( elements.colors.value ),
		quantizer: elements.quantizer.value,
		dither: elements.dither.value,
		format: document.querySelector( 'input[name="format"]:checked' ).value,
		effort: Number( elements.effort.value ),
	};

}

function saveSettings() {

	try {

		localStorage.setItem( SETTINGS_KEY, JSON.stringify( readSettings() ) );

	} catch ( error ) {

		// Storage can be unavailable (private mode); settings then reset on reload.

	}

}

function restoreSettings() {

	let saved = null;
	try {

		saved = JSON.parse( localStorage.getItem( SETTINGS_KEY ) );

	} catch ( error ) {

		return;

	}

	if ( ! saved ) return;
	if ( saved.colors ) elements.colors.value = elements.colorsRange.value = clampColors( saved.colors );
	if ( QUANTIZERS.includes( saved.quantizer ) ) elements.quantizer.value = saved.quantizer;
	if ( DITHERS.includes( saved.dither ) ) elements.dither.value = saved.dither;
	if ( saved.format in FORMAT_NAMES ) document.querySelector( `input[name="format"][value="${ saved.format }"]` ).checked = true;
	if ( saved.effort >= 1 && saved.effort <= 10 ) elements.effort.value = saved.effort;

}

function quantizeKey( settings ) {

	return [ settings.colors, settings.quantizer, settings.dither ].join( '|' );

}

function outputKey( settings ) {

	return settings.format === 'jxl' ? `jxl|${ settings.effort }` : 'png';

}

// UI ------------------------------------------------------------------------

function formatBytes( bytes ) {

	if ( bytes < 1024 ) return `${ bytes } B`;
	if ( bytes < 1024 * 1024 ) return `${ ( bytes / 1024 ).toFixed( 1 ) } KB`;
	return `${ ( bytes / 1024 / 1024 ).toFixed( 2 ) } MB`;

}

function toHex( [ r, g, b ] ) {

	return '#' + [ r, g, b ].map( ( value ) => value.toString( 16 ).padStart( 2, '0' ) ).join( '' ).toUpperCase();

}

function setStatus( message, kind = '' ) {

	elements.status.textContent = message;
	elements.status.dataset.kind = kind;

}

function updateControls() {

	const settings = readSettings();
	elements.effortValue.textContent = settings.effort;
	elements.effortField.hidden = settings.format !== 'jxl';
	elements.preview.disabled = state.file === null || state.busy;

	const fresh = state.quantized !== null && state.quantizedKey === quantizeKey( settings );
	const ready = fresh && state.output !== null && state.outputKey === outputKey( settings );
	elements.download.disabled = ! ready || state.busy;

}

function drawImage( canvas, { width, height, data } ) {

	canvas.width = width;
	canvas.height = height;
	canvas.getContext( '2d' ).putImageData( new ImageData( data, width, height ), 0, 0 );

}

// Zoom levels count image pixels per device pixel; "fit" shrinks large images and never enlarges small ones.
function applyZoom() {

	const zoom = document.querySelector( 'input[name="zoom"]:checked' ).value;
	const { width, height } = elements.originalCanvas;
	let scale = Number( zoom ) / devicePixelRatio;

	if ( zoom === 'fit' ) {

		const available = elements.viewerScroll.getBoundingClientRect();
		scale = Math.min( 1, available.width / width, available.height / height );

	}

	elements.frame.classList.toggle( '-pixelated', scale * devicePixelRatio > 1 );
	elements.frame.style.width = `${ width * scale }px`;

}

function setSplit( ratio ) {

	const percent = Math.min( 100, Math.max( 0, ratio * 100 ) );
	elements.frame.style.setProperty( '--split', `${ percent }%` );

}

function renderPalette( palette, counts ) {

	const total = counts.reduce( ( sum, count ) => sum + count, 0 );
	const items = palette.map( ( color, index ) => {

		const hex = toHex( color );
		const item = document.createElement( 'li' );
		const swatch = document.createElement( 'button' );
		swatch.type = 'button';
		swatch.className = 'Palette__Swatch';
		swatch.style.setProperty( '--color', `rgb(${ color[ 0 ] } ${ color[ 1 ] } ${ color[ 2 ] } / ${ color[ 3 ] / 255 })` );
		const share = ( counts[ index ] / total * 100 ).toFixed( 2 );
		const alpha = color[ 3 ] < 255 ? ` α${ color[ 3 ] }` : '';
		swatch.title = `${ hex }${ alpha } — ${ share }%`;
		swatch.setAttribute( 'aria-label', swatch.title );
		swatch.addEventListener( 'click', () => copyColor( hex ) );
		item.append( swatch );
		return item;

	} );

	elements.palette.replaceChildren( ...items );
	elements.paletteCount.textContent = `${ palette.length }`;
	elements.paletteEmpty.hidden = palette.length > 0;

}

async function copyColor( hex ) {

	try {

		await navigator.clipboard.writeText( hex );
		setStatus( t( 'palette.copied', { hex } ) );

	} catch ( error ) {

		setStatus( hex );

	}

}

function showOutputStats() {

	if ( state.output === null ) {

		elements.statsOutput.textContent = '—';
		return;

	}

	const ratio = state.file ? ` (${ ( state.output.bytes.length / state.file.size * 100 ).toFixed( 1 ) }%)` : '';
	elements.statsOutput.textContent = `${ FORMAT_NAMES[ state.output.format ] } ${ formatBytes( state.output.bytes.length ) }${ ratio }`;

}

// Actions -------------------------------------------------------------------

async function openFile( file ) {

	if ( state.busy ) return;
	state.busy = true;
	state.file = null;
	state.quantized = null;
	state.output = null;
	updateControls();
	setStatus( t( 'status.loading' ) );

	try {

		const bytes = new Uint8Array( await file.arrayBuffer() );
		const image = await call( 'load', { name: file.name, bytes }, { transfer: [ bytes.buffer ] } );
		state.file = file;

		elements.dropZone.hidden = true;
		elements.viewer.hidden = false;
		elements.reducedCanvas.hidden = true;
		elements.frame.classList.remove( '-compare' );
		elements.split.hidden = true;
		elements.viewerLabels.hidden = true;
		elements.fileName.textContent = file.name;
		drawImage( elements.originalCanvas, image );
		applyZoom();

		elements.stats.hidden = false;
		elements.statsSource.textContent = `${ image.width }×${ image.height } · ${ formatBytes( file.size ) }`;
		elements.statsColors.textContent = '—';
		showOutputStats();
		renderPalette( [], [] );
		setStatus( '' );

	} catch ( error ) {

		setStatus( t( 'error.load', { error: error.message } ), 'error' );

	} finally {

		state.busy = false;
		updateControls();

	}

}

async function encodeOutput( settings ) {

	setStatus( t( 'status.encoding', { format: FORMAT_NAMES[ settings.format ] } ) );
	const bytes = await call( 'encode', { format: settings.format, effort: settings.effort } );
	state.output = { format: settings.format, bytes };
	state.outputKey = outputKey( settings );
	showOutputStats();

}

async function runPreview() {

	if ( state.file === null || state.busy ) return;
	state.busy = true;
	updateControls();
	const settings = readSettings();

	try {

		if ( state.quantized === null || state.quantizedKey !== quantizeKey( settings ) ) {

			state.output = null;
			setStatus( t( 'status.quantizing', { progress: 0 } ) );
			const result = await call( 'quantize', { options: settings }, {
				onProgress: ( progress ) => setStatus( t( 'status.quantizing', { progress: Math.round( progress ) } ) ),
			} );
			state.quantized = result;
			state.quantizedKey = quantizeKey( settings );

			drawImage( elements.reducedCanvas, result );
			elements.reducedCanvas.hidden = false;
			elements.frame.classList.add( '-compare' );
			elements.split.hidden = false;
			elements.viewerLabels.hidden = false;
			setSplit( 0.5 );
			renderPalette( result.palette, result.counts );
			elements.statsColors.textContent = `${ result.palette.length }`;

		}

		if ( state.output === null || state.outputKey !== outputKey( settings ) ) await encodeOutput( settings );
		setStatus( state.quantized.exact ? t( 'status.exact', { count: settings.colors } ) : '' );

	} catch ( error ) {

		setStatus( t( 'error.process', { error: error.message } ), 'error' );

	} finally {

		state.busy = false;
		updateControls();

	}

}

function download() {

	if ( elements.download.disabled ) return;
	const { format, bytes } = state.output;
	const baseName = state.file.name.replace( /\.[^.]+$/, '' );
	const url = URL.createObjectURL( new Blob( [ bytes ], { type: MIME_TYPES[ format ] } ) );
	const link = document.createElement( 'a' );
	link.href = url;
	link.download = `${ baseName }_${ state.quantized.palette.length }c.${ format === 'jxl' ? 'jxl' : 'png' }`;
	link.click();
	setTimeout( () => URL.revokeObjectURL( url ), 1000 );

}

function onSettingsChange() {

	saveSettings();
	updateControls();
	const settings = readSettings();

	if ( state.quantized === null || state.busy ) return;

	if ( state.quantizedKey !== quantizeKey( settings ) ) {

		setStatus( t( 'status.stale' ), 'stale' );
		return;

	}

	// Only the output format changed: re-encode the current palette image right away.
	if ( state.outputKey !== outputKey( settings ) ) runPreview();

}

// Events --------------------------------------------------------------------

fillSelect( elements.quantizer, QUANTIZERS, 'quantizer' );
fillSelect( elements.dither, DITHERS, 'dither' );
translateDocument();
restoreSettings();
updateControls();

elements.colorsRange.addEventListener( 'input', () => {

	elements.colors.value = elements.colorsRange.value;
	onSettingsChange();

} );

elements.colors.addEventListener( 'input', () => {

	elements.colorsRange.value = clampColors( elements.colors.value );
	onSettingsChange();

} );

elements.colors.addEventListener( 'change', () => {

	elements.colors.value = clampColors( elements.colors.value );

} );

for ( const control of [ elements.quantizer, elements.dither ] ) control.addEventListener( 'change', onSettingsChange );
for ( const radio of document.querySelectorAll( 'input[name="format"]' ) ) radio.addEventListener( 'change', onSettingsChange );
elements.effort.addEventListener( 'input', () => {

	elements.effortValue.textContent = elements.effort.value;

} );
elements.effort.addEventListener( 'change', onSettingsChange );
for ( const radio of document.querySelectorAll( 'input[name="zoom"]' ) ) radio.addEventListener( 'change', applyZoom );
new ResizeObserver( () => {

	if ( state.file !== null ) applyZoom();

} ).observe( elements.viewerScroll );

elements.preview.addEventListener( 'click', runPreview );
elements.download.addEventListener( 'click', download );
elements.dropZone.addEventListener( 'click', () => elements.fileInput.click() );
elements.choose.addEventListener( 'click', () => elements.fileInput.click() );
elements.fileInput.addEventListener( 'change', () => {

	if ( elements.fileInput.files.length > 0 ) openFile( elements.fileInput.files[ 0 ] );
	elements.fileInput.value = '';

} );

document.addEventListener( 'keydown', ( event ) => {

	if ( event.key !== 'Enter' || event.isComposing ) return;
	if ( event.target instanceof HTMLButtonElement || event.target instanceof HTMLSelectElement ) return;
	event.preventDefault();
	runPreview();

} );

document.addEventListener( 'paste', ( event ) => {

	const file = [ ...event.clipboardData.files ][ 0 ];
	if ( file ) openFile( file );

} );

document.addEventListener( 'dragover', ( event ) => {

	event.preventDefault();
	elements.stage.classList.add( '-dragging' );

} );

document.addEventListener( 'dragleave', ( event ) => {

	if ( event.relatedTarget === null ) elements.stage.classList.remove( '-dragging' );

} );

document.addEventListener( 'drop', ( event ) => {

	event.preventDefault();
	elements.stage.classList.remove( '-dragging' );
	const file = [ ...event.dataTransfer.files ][ 0 ];
	if ( file ) openFile( file );

} );

// Drag on the image to move the original / reduced split.
elements.frame.addEventListener( 'pointerdown', ( event ) => {

	if ( elements.split.hidden || event.button !== 0 ) return;
	event.preventDefault();
	elements.frame.setPointerCapture( event.pointerId );

	const move = ( moveEvent ) => {

		const rect = elements.frame.getBoundingClientRect();
		setSplit( ( moveEvent.clientX - rect.left ) / rect.width );

	};

	move( event );
	elements.frame.addEventListener( 'pointermove', move );
	elements.frame.addEventListener( 'pointerup', () => elements.frame.removeEventListener( 'pointermove', move ), { once: true } );

} );
