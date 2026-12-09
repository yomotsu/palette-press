import { zipSync } from 'fflate';
import { t, translateDocument } from './i18n.mjs';
import { clampColors, maxColorsFor, MIN_COLORS } from './lib/colors.mjs';
import { displayOrder } from './palette-order.mjs';
import { readImageSize } from './lib/image-size.mjs';
import { extensionOf, filesFromDataTransfer, hasThumbnail, isSupported, outputName, uniquePaths } from './files.mjs';
import { CancelledError, createPool, createWorkerClient } from './pool.mjs';

const STATUS_LABELS = {
	waiting: 'status.waiting',
	running: 'status.running',
	done: 'status.done',
	error: 'status.error',
	cancelled: 'status.cancelled',
};
const FINISHED = [ 'done', 'error', 'cancelled' ];
const MIME_TYPES = { jxl: 'image/jxl', png: 'image/png' };
const FORMAT_TAGS = { jxl: 'JXL', png: 'PNG' };
const DEFAULT_SETTINGS = { format: 'jxl', effort: 7, colors: 256, dither: true };
// libjxl 0.13 skips the palette at efforts 2–4 on images over 8 groups (256 px squares),
// and at effort 1 whenever two palette colors share a 16-bit hash, so the app starts at 5.
// The select still lists 1–10, with 1–4 disabled.
const MIN_EFFORT = 5;
const MAX_EFFORT = 10;
const SETTINGS_KEY = 'palette-press:settings';
const PREVIEW_MAX_ZOOM = 3;
const PREVIEW_ZOOM_STEP = 10; // percentage points for the + / − buttons and keys
// Each worker holds a decoded image and its own cjxl memory, so keep the pool small.
const CONCURRENCY = Math.max( 1, Math.min( 4, ( navigator.hardwareConcurrency || 2 ) - 1 ) );

const $ = ( selector ) => document.querySelector( selector );
const elements = {
	add: $( '#add' ),
	clearDone: $( '#clear-done' ),
	clearAll: $( '#clear-all' ),
	dropZone: $( '#drop-zone' ),
	empty: $( '#empty' ),
	fileTable: $( '#file-table' ),
	fileRows: $( '#file-rows' ),
	selectAll: $( '#select-all' ),
	summary: $( '#summary' ),
	progressBar: $( '#progress-bar' ),
	progressSpinner: $( '#progress-spinner' ),
	cancel: $( '#cancel' ),
	convert: $( '#convert' ),
	convertLabel: $( '#convert-label' ),
	rowTemplate: $( '#row-template' ),
	fileInput: $( '#file-input' ),
	colors: $( '#colors' ),
	colorsNumber: $( '#colors-number' ),
	dither: $( '#dither' ),
	effort: $( '#effort' ),
	formatPanels: [ ...document.querySelectorAll( '.FormatOptions__Panel' ) ],
	saveZip: $( '#save-zip' ),
	resetSettings: $( '#reset-settings' ),
	appVersion: $( '#app-version' ),
	previewOverlay: $( '#preview-overlay' ),
	previewModal: $( '#preview-modal' ),
	previewTitle: $( '#preview-title' ),
	previewMeta: $( '#preview-meta' ),
	previewZoomOut: $( '#preview-zoom-out' ),
	previewZoomValue: $( '#preview-zoom-value' ),
	previewZoomIn: $( '#preview-zoom-in' ),
	previewFit: $( '#preview-fit' ),
	preview100: $( '#preview-100' ),
	previewClose: $( '#preview-close' ),
	previewStage: $( '#preview-stage' ),
	previewLoading: $( '#preview-loading' ),
	previewCompare: $( '#preview-compare' ),
	previewReduced: $( '#preview-reduced' ),
	previewOriginalClip: $( '#preview-original-clip' ),
	previewOriginal: $( '#preview-original' ),
	previewDivider: $( '#preview-divider' ),
	previewPalette: $( '#preview-palette' ),
	previewPaletteNote: $( '#preview-palette-note' ),
};

const rows = [];
let nextItemId = 1;
let lastSelectedItem = null;
let settings = { ...DEFAULT_SETTINGS };
let convertRunning = false;
let cancelRequested = false;
let spinnerTimer = null;
let spinnerProgress = - 1;

const createWorker = () => new Worker( new URL( './worker.js', import.meta.url ), { type: 'module' } );
const pool = createPool( CONCURRENCY, createWorker );
let previewClient = null;

// Settings ------------------------------------------------------------------

// libjxl's SpeedTier names (lib/jxl/common.h); effort n is tier 10 - n.
const EFFORT_NAMES = [ '', 'lightning', 'thunder', 'falcon', 'cheetah', 'hare', 'wombat', 'squirrel', 'kitten', 'tortoise', 'glacier' ];

function fillEffortOptions() {

	for ( let effort = 1; effort <= MAX_EFFORT; effort ++ ) {

		const option = document.createElement( 'option' );
		option.value = effort;
		option.textContent = `${ effort } (${ EFFORT_NAMES[ effort ] })`;
		option.disabled = effort < MIN_EFFORT;
		elements.effort.append( option );

	}

}

function clampEffort( value ) {

	const effort = Math.round( Number( value ) );
	if ( ! Number.isFinite( effort ) ) return DEFAULT_SETTINGS.effort;
	return Math.min( MAX_EFFORT, Math.max( MIN_EFFORT, effort ) );

}

function normalizeSettings( value ) {

	const source = value && typeof value === 'object' ? value : {};
	const format = source.format === 'png' ? 'png' : 'jxl';
	return {
		format,
		colors: source.colors === undefined ? DEFAULT_SETTINGS.colors : clampColors( source.colors, format ),
		// Settings saved before dithering became on/off held a kernel name; only 'none' meant off.
		dither: typeof source.dither === 'boolean' ? source.dither : source.dither !== 'none',
		effort: clampEffort( source.effort ),
	};

}

function loadSettings() {

	try {

		return normalizeSettings( JSON.parse( localStorage.getItem( SETTINGS_KEY ) ) );

	} catch ( error ) {

		return { ...DEFAULT_SETTINGS };

	}

}

function saveSettings() {

	try {

		localStorage.setItem( SETTINGS_KEY, JSON.stringify( settings ) );

	} catch ( error ) {

		// Without storage (private mode) the settings reset on reload.

	}

}

function renderSettings() {

	elements.colors.min = MIN_COLORS;
	elements.colors.max = maxColorsFor( settings.format );
	elements.colors.value = settings.colors;
	elements.colorsNumber.max = maxColorsFor( settings.format );
	elements.colorsNumber.value = settings.colors;
	elements.dither.checked = settings.dither;
	elements.effort.value = settings.effort;
	document.querySelector( `input[name="format"][value="${ settings.format }"]` ).checked = true;
	for ( const panel of elements.formatPanels ) panel.classList.toggle( '-inactive', panel.dataset.format !== settings.format );

}

// The PNG-8 slider is linear like JPEG XL's, so the thumb sits in proportion to the count,
// but it snaps to the nearest power of two.
function nearestPowerOfTwo( value ) {

	const lower = 2 ** Math.floor( Math.log2( value ) );
	return value - lower < lower * 2 - value ? lower : lower * 2;

}

function sliderColors( value ) {

	const colors = clampColors( value, settings.format );
	return settings.format === 'png' ? Math.min( maxColorsFor( 'png' ), nearestPowerOfTwo( colors ) ) : colors;

}

// Arrow keys would move a snapping slider by one and land back on the same power of two,
// so on PNG-8 they double or halve the count instead.
function handleColorsKeydown( event ) {

	if ( settings.format !== 'png' ) return;
	const up = event.key === 'ArrowUp' || event.key === 'ArrowRight' || event.key === 'PageUp';
	const down = event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'PageDown';
	if ( ! up && ! down ) return;
	event.preventDefault();
	updateSettings( { colors: sliderColors( up ? settings.colors * 2 : settings.colors / 2 ) } );

}

function reductionOptions() {

	return { colors: settings.colors, dither: settings.dither, format: settings.format };

}

// Switching to PNG-8 rounds the count up to a power of two, the steps its slider uses.
// Clamping first keeps it at 256 or below.
function colorsForFormat( colors, format ) {

	const clamped = clampColors( colors, format );
	return format === 'png' ? 2 ** Math.ceil( Math.log2( clamped ) ) : clamped;

}

function updateSettings( changes ) {

	const reductionBefore = JSON.stringify( reductionOptions() );
	settings = normalizeSettings( { ...settings, ...changes } );
	saveSettings();
	renderSettings();
	if ( JSON.stringify( reductionOptions() ) !== reductionBefore ) schedulePreview();

}

// File list -----------------------------------------------------------------

function formatSize( size ) {

	if ( size < 1024 ) return `${ size } B`;
	if ( size < 1024 * 1024 ) return `${ ( size / 1024 ).toFixed( 1 ) } KB`;
	return `${ ( size / 1024 / 1024 ).toFixed( 2 ) } MB`;

}

function refreshEmptyState() {

	const empty = rows.length === 0;
	elements.empty.hidden = ! empty;
	elements.fileTable.hidden = empty;
	updateSelectionUI();

}

function setItemChecked( item, checked ) {

	item.checked = checked;
	item.dom.select.checked = checked;
	item.dom.row.classList.toggle( '-checked', checked );

}

function updateSelectionUI() {

	const checkedCount = rows.filter( ( item ) => item.checked ).length;
	elements.selectAll.checked = rows.length > 0 && checkedCount === rows.length;
	elements.selectAll.indeterminate = checkedCount > 0 && checkedCount < rows.length;
	elements.selectAll.disabled = rows.length === 0;
	elements.convertLabel.textContent = checkedCount > 0 ? t( 'convert.count', { count: checkedCount } ) : t( 'convert.button' );
	elements.convert.disabled = ! elements.previewModal.hidden || checkedCount === 0 || convertRunning;

}

function setAllChecked( checked ) {

	for ( const item of rows ) setItemChecked( item, checked );
	updateSelectionUI();

}

function toggleRowChecked( item, event ) {

	const targetIndex = rows.indexOf( item );
	const anchorIndex = rows.indexOf( lastSelectedItem );
	const checked = ! item.checked;

	if ( event.shiftKey && anchorIndex >= 0 && targetIndex >= 0 ) {

		const start = Math.min( anchorIndex, targetIndex );
		const end = Math.max( anchorIndex, targetIndex );
		for ( let i = start; i <= end; i ++ ) setItemChecked( rows[ i ], checked );

	} else {

		setItemChecked( item, checked );

	}

	lastSelectedItem = item;
	updateSelectionUI();

}

function updateSummary() {

	const finished = rows.filter( ( item ) => FINISHED.includes( item.status ) );
	const done = rows.filter( ( item ) => item.status === 'done' );
	const inputSize = done.reduce( ( total, item ) => total + item.file.size, 0 );
	const outputSize = done.reduce( ( total, item ) => total + item.output.bytes.length, 0 );
	const ratio = inputSize > 0 ? ` (${ Math.round( outputSize / inputSize * 100 ) }%)` : '';

	elements.summary.textContent = rows.length === 0 ? '' : t( 'summary.progress', {
		done: finished.length,
		total: rows.length,
		inputSize: formatSize( inputSize ),
		outputSize: formatSize( outputSize ),
		ratio,
	} );
	elements.progressBar.style.width = `${ rows.length ? finished.length / rows.length * 100 : 0 }%`;
	updateProgressSpinner( finished.length );
	updateSaveZipButton();

}

// The bar only moves when a file finishes, so show a spinner while it sits still for a while.
const SPINNER_IDLE_MS = 2000;

function updateProgressSpinner( finishedCount ) {

	if ( ! convertRunning ) {

		clearTimeout( spinnerTimer );
		spinnerTimer = null;
		spinnerProgress = - 1;
		elements.progressSpinner.hidden = true;
		return;

	}

	if ( finishedCount === spinnerProgress ) return;
	spinnerProgress = finishedCount;
	clearTimeout( spinnerTimer );
	elements.progressSpinner.hidden = finishedCount > 0;
	spinnerTimer = setTimeout( () => {

		if ( convertRunning ) elements.progressSpinner.hidden = false;

	}, SPINNER_IDLE_MS );

}

function updateSaveZipButton() {

	elements.saveZip.disabled = ! elements.previewModal.hidden || ! rows.some( ( item ) => item.status === 'done' );

}

function updatePreviewActionStates() {

	const previewOpen = ! elements.previewModal.hidden;
	elements.previewOverlay.hidden = ! previewOpen;
	elements.add.disabled = previewOpen;
	elements.clearDone.disabled = previewOpen;
	elements.clearAll.disabled = previewOpen;
	updateSelectionUI();
	updateSaveZipButton();

}

function renderRow( item ) {

	const { row, select, name, dir, inputSize, dimensions, outputSize, outputFormat, ratio, colors, status, download, remove } = item.dom;
	select.checked = item.checked;
	row.classList.toggle( '-checked', item.checked );
	name.textContent = item.file.name;
	dir.textContent = item.directory;
	dir.title = item.directory;
	inputSize.textContent = formatSize( item.file.size );
	dimensions.textContent = item.size ? `w${ item.size.width } x h${ item.size.height }` : '';
	outputSize.textContent = item.output ? formatSize( item.output.bytes.length ) : '—';
	outputFormat.hidden = ! item.output;
	outputFormat.textContent = item.output ? FORMAT_TAGS[ item.output.format ] : '';
	outputFormat.className = item.output ? `FileTable__RowFormat -${ item.output.format }` : 'FileTable__RowFormat';
	// How much smaller the output is than the original. When it grew, the increase is shown
	// with a plus sign instead (1.3 times the size is +30%), so the value never drops below -100%.
	const saved = item.output && item.file.size > 0 ? ( 1 - item.output.bytes.length / item.file.size ) * 100 : null;
	ratio.textContent = saved === null ? '—' : saved < 0 ? `+${ ( - saved ).toFixed( 1 ) }%` : `${ saved.toFixed( 1 ) }%`;
	ratio.classList.toggle( '-smaller', saved !== null && saved > 0 );
	ratio.classList.toggle( '-larger', saved !== null && saved < 0 );
	colors.textContent = item.output ? String( item.output.colors ) : '—';
	status.textContent = t( STATUS_LABELS[ item.status ] );
	status.className = `Status -${ item.status }`;
	status.title = item.status === 'error' ? item.message : '';
	download.classList.toggle( '-unavailable', item.status !== 'done' );
	remove.disabled = item.status === 'running';

}

function setItemSize( item, width, height ) {

	if ( ! width || ! height || ! rows.includes( item ) ) return;
	if ( item.size && item.size.width === width && item.size.height === height ) return;
	item.size = { width, height };
	renderRow( item );

}

// Formats without a thumbnail get their size from the file header. A header past the first
// 64 KB (rare HEIF layouts) leaves the size blank until a preview or conversion decodes the image.
async function loadHeaderSize( item ) {

	const bytes = new Uint8Array( await item.file.slice( 0, 0x10000 ).arrayBuffer() );
	const size = readImageSize( bytes, extensionOf( item.file.name ) );
	if ( size ) setItemSize( item, size.width, size.height );

}

function loadThumbnail( item ) {

	item.dom.thumbnailPlaceholder.textContent = extensionOf( item.file.name ).slice( 1 ).toUpperCase();
	if ( ! hasThumbnail( item.file.name ) ) {

		loadHeaderSize( item ).catch( () => {} );
		return;

	}

	item.thumbnailUrl = URL.createObjectURL( item.file );
	item.dom.thumbnailImage.addEventListener( 'load', () => {

		item.dom.thumbnailImage.hidden = false;
		item.dom.thumbnailPlaceholder.hidden = true;
		// Like createImageBitmap in the worker, the image element applies the EXIF orientation.
		setItemSize( item, item.dom.thumbnailImage.naturalWidth, item.dom.thumbnailImage.naturalHeight );

	}, { once: true } );
	item.dom.thumbnailImage.src = item.thumbnailUrl;

}

function addItem( file, directory ) {

	const fragment = elements.rowTemplate.content.cloneNode( true );
	translateDocument( fragment );
	const row = fragment.querySelector( 'tr' );
	const item = {
		id: nextItemId ++,
		file,
		directory,
		status: 'waiting',
		checked: true,
		output: null,
		message: '',
		thumbnailUrl: null,
		size: null,
		dom: {
			row,
			select: row.querySelector( '.FileTable__RowSelect' ),
			thumbnailPlaceholder: row.querySelector( '.FileCell__Placeholder' ),
			thumbnailImage: row.querySelector( '.FileCell__Image' ),
			name: row.querySelector( '.FileCell__Name' ),
			dir: row.querySelector( '.FileCell__Dir' ),
			inputSize: row.querySelector( '.FileTable__RowInputSize' ),
			dimensions: row.querySelector( '.FileCell__Dimensions' ),
			outputSize: row.querySelector( '.FileTable__RowOutputSize' ),
			outputFormat: row.querySelector( '.FileTable__RowFormat' ),
			ratio: row.querySelector( '.FileTable__RowRatio' ),
			colors: row.querySelector( '.FileTable__RowColors' ),
			status: row.querySelector( '.Status' ),
			preview: row.querySelector( '.FileTable__RowPreview' ),
			download: row.querySelector( '.FileTable__RowDownload' ),
			remove: row.querySelector( '.FileTable__RowRemove' ),
		},
	};

	item.dom.preview.addEventListener( 'click', () => openPreview( item ) );
	item.dom.download.addEventListener( 'click', () => downloadItem( item ) );
	item.dom.remove.addEventListener( 'click', () => removeItem( item ) );
	item.dom.select.addEventListener( 'change', () => {

		setItemChecked( item, item.dom.select.checked );
		lastSelectedItem = item;
		updateSelectionUI();

	} );
	row.addEventListener( 'click', ( event ) => {

		if ( event.target.closest( 'button, input' ) ) return;
		toggleRowChecked( item, event );

	} );

	rows.push( item );
	elements.fileRows.append( fragment );
	renderRow( item );
	loadThumbnail( item );

}

function addFiles( entries ) {

	const supported = entries.filter( ( { file } ) => isSupported( file.name ) );
	if ( supported.length === 0 ) return;
	for ( const { file, directory } of supported ) addItem( file, directory );
	refreshEmptyState();
	updateSummary();

}

function removeItem( item ) {

	if ( item.status === 'running' ) return;
	const index = rows.indexOf( item );
	if ( index < 0 ) return;
	rows.splice( index, 1 );
	if ( item.thumbnailUrl ) URL.revokeObjectURL( item.thumbnailUrl );
	if ( lastSelectedItem === item ) lastSelectedItem = null;
	item.dom.row.remove();
	refreshEmptyState();
	updateSummary();

}

function clearRows( predicate ) {

	for ( const item of [ ...rows ] ) {

		if ( item.status !== 'running' && predicate( item ) ) removeItem( item );

	}

}

function removeSelectedItems() {

	clearRows( ( item ) => item.checked );

}

// Output --------------------------------------------------------------------

function triggerDownload( blob, name ) {

	const url = URL.createObjectURL( blob );
	const anchor = document.createElement( 'a' );
	anchor.href = url;
	anchor.download = name;
	document.body.append( anchor );
	anchor.click();
	anchor.remove();
	setTimeout( () => URL.revokeObjectURL( url ), 1000 );

}

function downloadItem( item ) {

	if ( ! item.output ) return;
	const { bytes, format } = item.output;
	triggerDownload( new Blob( [ bytes ], { type: MIME_TYPES[ format ] } ), outputName( item.file.name, format ) );

}

function zipBaseName() {

	const date = new Date();
	const pad = ( value ) => String( value ).padStart( 2, '0' );
	return `palette-press-${ date.getFullYear() }${ pad( date.getMonth() + 1 ) }${ pad( date.getDate() ) }-${ pad( date.getHours() ) }${ pad( date.getMinutes() ) }${ pad( date.getSeconds() ) }`;

}

function saveZip() {

	const done = rows.filter( ( item ) => item.status === 'done' );
	if ( done.length === 0 ) return;
	const baseName = zipBaseName();
	const paths = uniquePaths( done.map( ( item ) => {

		const name = outputName( item.file.name, item.output.format );
		return item.directory ? `${ item.directory }/${ name }` : name;

	} ) );
	const entries = {};
	done.forEach( ( item, i ) => {

		// Both formats are already compressed; storing skips a pointless deflate pass.
		entries[ `${ baseName }/${ paths[ i ] }` ] = [ item.output.bytes, { level: 0 } ];

	} );
	triggerDownload( new Blob( [ zipSync( entries ) ], { type: 'application/zip' } ), `${ baseName }.zip` );

}

// Convert -------------------------------------------------------------------

async function convertItems() {

	if ( convertRunning ) return;
	const queue = rows.filter( ( item ) => item.checked );
	if ( queue.length === 0 ) return;

	const options = reductionOptions();
	const format = settings.format;
	const effort = settings.effort;
	convertRunning = true;
	cancelRequested = false;
	elements.convert.hidden = true;
	elements.cancel.hidden = false;
	refreshEmptyState();

	for ( const item of queue ) {

		item.status = 'waiting';
		item.output = null;
		item.message = '';
		renderRow( item );

	}

	updateSummary();

	// Every file gets its own palette: the worker quantizes each image separately with the same color count.
	const jobs = queue.map( async ( item ) => {

		try {

			const result = await pool.run( 'convert', { name: item.file.name, file: item.file, options, format, effort }, {
				onStart: () => {

					item.status = 'running';
					renderRow( item );

				},
			} );
			item.status = 'done';
			item.output = { bytes: result.bytes, colors: result.colors, format };
			setItemSize( item, result.width, result.height );

		} catch ( error ) {

			item.status = error instanceof CancelledError || cancelRequested ? 'cancelled' : 'error';
			item.message = error.message;

		} finally {

			renderRow( item );
			updateSummary();

		}

	} );

	try {

		await Promise.all( jobs );

	} finally {

		convertRunning = false;
		elements.cancel.hidden = true;
		elements.convert.hidden = false;
		refreshEmptyState();
		updateSummary();

	}

}

function cancelConvert() {

	cancelRequested = true;
	pool.cancel();

}

// Preview -------------------------------------------------------------------

let previewItem = null;
let previewGeneration = 0;
let previewTimer = null;
let imageWidth = 0;
let imageHeight = 0;
let comparisonPercent = 50;
let comparisonX = 0;
let comparisonY = 0;
let comparisonScale = 1;
let comparisonStageWidth = 0;
let comparisonStageHeight = 0;
let fitMode = true;
let zoom = 1;
let dividerPointer = null;
let panPointer = null;

function getPreviewClient() {

	if ( previewClient === null ) previewClient = createWorkerClient( createWorker() );
	return previewClient;

}

function setPreviewMessage( message, kind = '' ) {

	elements.previewLoading.hidden = message === '';
	elements.previewLoading.textContent = message;
	elements.previewLoading.classList.toggle( '-error', kind === 'error' );

}

function toHex( [ r, g, b ] ) {

	return '#' + [ r, g, b ].map( ( value ) => value.toString( 16 ).padStart( 2, '0' ) ).join( '' ).toUpperCase();

}

async function copyColor( hex ) {

	try {

		await navigator.clipboard.writeText( hex );
		elements.previewPaletteNote.textContent = t( 'preview.copied', { hex } );

	} catch ( error ) {

		elements.previewPaletteNote.textContent = hex;

	}

}

function renderPalette( palette, counts ) {

	const total = counts.reduce( ( sum, count ) => sum + count, 0 );
	elements.previewPalette.replaceChildren( ...displayOrder( palette ).map( ( index ) => {

		const color = palette[ index ];
		const hex = toHex( color );
		const item = document.createElement( 'li' );
		const swatch = document.createElement( 'button' );
		swatch.type = 'button';
		swatch.className = 'Palette__Swatch';
		swatch.style.setProperty( '--color', `rgba( ${ color[ 0 ] }, ${ color[ 1 ] }, ${ color[ 2 ] }, ${ color[ 3 ] / 255 } )` );
		const alpha = color[ 3 ] < 255 ? ` α${ color[ 3 ] }` : '';
		swatch.title = `${ hex }${ alpha } — ${ ( counts[ index ] / total * 100 ).toFixed( 2 ) }%`;
		swatch.setAttribute( 'aria-label', swatch.title );
		swatch.addEventListener( 'click', () => copyColor( hex ) );
		item.append( swatch );
		return item;

	} ) );

}

function drawCanvas( canvas, width, height, data ) {

	canvas.width = width;
	canvas.height = height;
	canvas.getContext( '2d' ).putImageData( new ImageData( data, width, height ), 0, 0 );

}

async function refreshPreview() {

	const item = previewItem;
	if ( ! item ) return;
	const generation = ++ previewGeneration;
	const options = reductionOptions();
	setPreviewMessage( t( 'preview.loading', { progress: 0 } ) );

	try {

		const result = await getPreviewClient().call( 'preview', { key: item.id, name: item.file.name, file: item.file, options }, {
			onProgress: ( progress ) => {

				if ( generation === previewGeneration ) setPreviewMessage( t( 'preview.loading', { progress: Math.round( progress ) } ) );

			},
		} );
		if ( generation !== previewGeneration ) return;

		setItemSize( item, result.width, result.height );
		const firstImage = imageWidth === 0;
		imageWidth = result.width;
		imageHeight = result.height;
		drawCanvas( elements.previewOriginal, result.width, result.height, result.original );
		drawCanvas( elements.previewReduced, result.width, result.height, result.reduced );
		renderPalette( result.palette, result.counts );
		elements.previewMeta.textContent = t( 'preview.meta', { width: result.width, height: result.height, colors: result.palette.length } );
		elements.previewPaletteNote.textContent = result.exact ? t( 'preview.exact' ) : '';
		elements.previewCompare.hidden = false;
		elements.previewDivider.hidden = false;
		setPreviewMessage( '' );
		if ( firstImage ) fitMode = true;
		updateCompareLayout();

	} catch ( error ) {

		if ( generation !== previewGeneration || error instanceof CancelledError ) return;
		setPreviewMessage( t( 'error.preview', { error: error.message } ), 'error' );

	}

}

// Settings changes while the preview is open re-run it; the worker keeps the decoded image.
function schedulePreview() {

	if ( ! previewItem ) return;
	clearTimeout( previewTimer );
	previewTimer = setTimeout( refreshPreview, 300 );

}

function openPreview( item ) {

	closePreview();
	previewItem = item;
	comparisonPercent = 50;
	imageWidth = 0;
	imageHeight = 0;
	comparisonX = 0;
	comparisonY = 0;
	comparisonScale = 1;
	fitMode = true;
	zoom = 1;
	elements.previewTitle.textContent = item.file.name;
	elements.previewMeta.textContent = '';
	elements.previewPaletteNote.textContent = '';
	elements.previewPalette.replaceChildren();
	elements.previewZoomValue.textContent = '100%';
	elements.previewCompare.hidden = true;
	elements.previewDivider.hidden = true;
	elements.previewModal.hidden = false;
	updatePreviewActionStates();
	updateComparePosition();
	refreshPreview();

}

function closePreview() {

	if ( ! previewItem ) return;
	previewGeneration ++;
	clearTimeout( previewTimer );
	previewTimer = null;
	previewItem = null;
	dividerPointer = null;
	panPointer = null;
	elements.previewStage.classList.remove( '-panning' );
	elements.previewModal.hidden = true;
	// The worker caches the decoded image; restarting it frees that memory and stops a running preview.
	if ( previewClient ) previewClient.terminate();
	previewClient = null;
	for ( const canvas of [ elements.previewOriginal, elements.previewReduced ] ) {

		canvas.width = 0;
		canvas.height = 0;

	}

	updatePreviewActionStates();

}

function previewFitScale( stageWidth, stageHeight, width, height ) {

	return Math.min( stageWidth / width, stageHeight / height );

}

function clampPreviewZoom( value, stageWidth, stageHeight ) {

	const minimum = Math.min( 0.1, previewFitScale( stageWidth, stageHeight, imageWidth, imageHeight ) );
	return Math.max( minimum, Math.min( PREVIEW_MAX_ZOOM, value ) );

}

function currentPreviewZoom( stageWidth, stageHeight ) {

	return fitMode ? Math.min( PREVIEW_MAX_ZOOM, previewFitScale( stageWidth, stageHeight, imageWidth, imageHeight ) ) : zoom;

}

function formatPreviewZoom( scale ) {

	const percent = scale * 100;
	return `${ Number( percent.toFixed( percent < 10 ? 1 : 0 ) ) }%`;

}

function updateComparePosition() {

	const percent = Math.max( 0, Math.min( 100, comparisonPercent ) );
	const dividerX = elements.previewStage.clientWidth * percent / 100;
	const clipWidth = Math.min( imageWidth * comparisonScale, Math.max( 0, dividerX - comparisonX ) );
	elements.previewOriginalClip.style.width = `${ clipWidth }px`;
	elements.previewDivider.style.left = `calc(${ percent }% - 1px)`;
	elements.previewDivider.setAttribute( 'aria-valuenow', String( Math.round( percent ) ) );

}

function updateCompareLayout() {

	if ( ! imageWidth || ! imageHeight || elements.previewModal.hidden ) return;

	const stageWidth = elements.previewStage.clientWidth;
	const stageHeight = elements.previewStage.clientHeight;
	comparisonScale = currentPreviewZoom( stageWidth, stageHeight );
	const width = imageWidth * comparisonScale;
	const height = imageHeight * comparisonScale;

	if ( fitMode ) {

		comparisonX = ( stageWidth - width ) / 2;
		comparisonY = ( stageHeight - height ) / 2;

	} else {

		comparisonX = width <= stageWidth ? ( stageWidth - width ) / 2 : Math.min( 0, Math.max( stageWidth - width, comparisonX ) );
		comparisonY = height <= stageHeight ? ( stageHeight - height ) / 2 : Math.min( 0, Math.max( stageHeight - height, comparisonY ) );

	}

	elements.previewCompare.style.width = `${ width }px`;
	elements.previewCompare.style.height = `${ height }px`;
	elements.previewCompare.style.left = `${ comparisonX }px`;
	elements.previewCompare.style.top = `${ comparisonY }px`;
	for ( const canvas of [ elements.previewOriginal, elements.previewReduced ] ) {

		canvas.style.width = `${ width }px`;
		canvas.style.height = `${ height }px`;

	}

	elements.previewCompare.classList.toggle( '-pixelated', comparisonScale >= 2 );
	elements.previewZoomValue.textContent = formatPreviewZoom( comparisonScale );
	comparisonStageWidth = stageWidth;
	comparisonStageHeight = stageHeight;
	updateComparePosition();

}

function updateDividerFromPointer( clientX ) {

	const rect = elements.previewStage.getBoundingClientRect();
	comparisonPercent = ( clientX - rect.left ) / rect.width * 100;
	updateComparePosition();

}

function zoomPreviewTo( requestedZoom, anchorX, anchorY ) {

	if ( ! imageWidth || ! imageHeight ) return;
	const stageWidth = elements.previewStage.clientWidth;
	const stageHeight = elements.previewStage.clientHeight;
	const oldScale = currentPreviewZoom( stageWidth, stageHeight );
	const nextScale = clampPreviewZoom( requestedZoom, stageWidth, stageHeight );
	fitMode = false;
	zoom = nextScale;
	comparisonX = anchorX - ( anchorX - comparisonX ) / oldScale * nextScale;
	comparisonY = anchorY - ( anchorY - comparisonY ) / oldScale * nextScale;
	updateCompareLayout();

}

function zoomPreviewBy( factor, anchorX = elements.previewStage.clientWidth / 2, anchorY = elements.previewStage.clientHeight / 2 ) {

	if ( ! imageWidth || ! imageHeight ) return;
	zoomPreviewTo( currentPreviewZoom( elements.previewStage.clientWidth, elements.previewStage.clientHeight ) * factor, anchorX, anchorY );

}

// Steps by PREVIEW_ZOOM_STEP %, snapping an off-grid zoom such as 18% to the next multiple (20% up, 10% down).
function stepPreviewZoom( direction ) {

	if ( ! imageWidth || ! imageHeight ) return;
	const stageWidth = elements.previewStage.clientWidth;
	const stageHeight = elements.previewStage.clientHeight;
	const steps = currentPreviewZoom( stageWidth, stageHeight ) * 100 / PREVIEW_ZOOM_STEP;
	const target = direction > 0 ? Math.floor( steps + 1e-6 ) + 1 : Math.ceil( steps - 1e-6 ) - 1;
	zoomPreviewTo( target * PREVIEW_ZOOM_STEP / 100, stageWidth / 2, stageHeight / 2 );

}

function setPreviewFit() {

	fitMode = true;
	updateCompareLayout();

}

function setPreview100() {

	zoomPreviewTo( 1, elements.previewStage.clientWidth / 2, elements.previewStage.clientHeight / 2 );

}

function handlePreviewResize() {

	if ( ! imageWidth || ! imageHeight || elements.previewModal.hidden ) return;
	if ( ! fitMode ) {

		comparisonX += ( elements.previewStage.clientWidth - comparisonStageWidth ) / 2;
		comparisonY += ( elements.previewStage.clientHeight - comparisonStageHeight ) / 2;

	}

	updateCompareLayout();

}

const TEXT_ENTRY_SELECTOR = 'textarea, input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=button])';

function isTextEntry( element ) {

	return element instanceof Element && element.matches( TEXT_ENTRY_SELECTOR );

}

// The same shortcuts as JXLPress's menu: Cmd/Ctrl + O, A, Backspace (Delete), and Shift + Backspace.
function menuCommandFor( event ) {

	if ( isTextEntry( event.target ) ) return null;
	if ( ! event.metaKey && ! event.ctrlKey ) return null;
	const key = event.key.toLowerCase();
	if ( key === 'o' ) return 'add';
	if ( key === 'a' ) return 'select-all';
	if ( key === 'backspace' && event.shiftKey ) return 'remove-all';
	if ( key === 'backspace' || key === 'delete' ) return 'remove-selected';
	return null;

}

function handleMenuCommand( command ) {

	if ( ! elements.previewModal.hidden ) return;

	if ( command === 'add' ) {

		elements.fileInput.click();

	} else if ( command === 'select-all' ) {

		// Toggle: when everything is already checked, Cmd/Ctrl + A clears the selection.
		setAllChecked( ! ( rows.length > 0 && rows.every( ( item ) => item.checked ) ) );

	} else if ( command === 'remove-selected' ) {

		removeSelectedItems();

	} else if ( command === 'remove-all' ) {

		clearRows( () => true );

	}

}

function setupPreviewEvents() {

	elements.previewClose.addEventListener( 'click', closePreview );
	elements.previewOverlay.addEventListener( 'click', closePreview );
	elements.previewZoomOut.addEventListener( 'click', () => stepPreviewZoom( - 1 ) );
	elements.previewZoomIn.addEventListener( 'click', () => stepPreviewZoom( 1 ) );
	elements.previewFit.addEventListener( 'click', setPreviewFit );
	elements.preview100.addEventListener( 'click', setPreview100 );

	elements.previewDivider.addEventListener( 'pointerdown', ( event ) => {

		event.preventDefault();
		dividerPointer = event.pointerId;
		elements.previewDivider.setPointerCapture( event.pointerId );
		updateDividerFromPointer( event.clientX );

	} );
	elements.previewDivider.addEventListener( 'pointermove', ( event ) => {

		if ( event.pointerId === dividerPointer ) updateDividerFromPointer( event.clientX );

	} );
	const stopDivider = ( event ) => {

		if ( event.pointerId === dividerPointer ) dividerPointer = null;

	};
	elements.previewDivider.addEventListener( 'pointerup', stopDivider );
	elements.previewDivider.addEventListener( 'pointercancel', stopDivider );
	elements.previewDivider.addEventListener( 'keydown', ( event ) => {

		if ( event.key === 'ArrowLeft' ) comparisonPercent = Math.max( 0, comparisonPercent - 2 );
		else if ( event.key === 'ArrowRight' ) comparisonPercent = Math.min( 100, comparisonPercent + 2 );
		else return;

		event.preventDefault();
		updateComparePosition();

	} );

	elements.previewStage.addEventListener( 'wheel', ( event ) => {

		event.preventDefault();
		const rect = elements.previewStage.getBoundingClientRect();
		const anchorX = event.clientX - rect.left;
		const anchorY = event.clientY - rect.top;
		if ( event.ctrlKey ) {

			zoomPreviewBy( Math.exp( - event.deltaY * 0.01 ), anchorX, anchorY );

		} else {

			const deltaY = event.deltaY * ( event.deltaMode === 1 ? 16 : 1 );
			zoomPreviewBy( Math.exp( - deltaY * 0.0015 ), anchorX, anchorY );

		}

	}, { passive: false } );

	elements.previewStage.addEventListener( 'pointerdown', ( event ) => {

		if ( event.button !== 0 || ! imageWidth || ! imageHeight || event.target.closest( '.Preview__Divider' ) ) return;
		panPointer = {
			id: event.pointerId,
			x: event.clientX,
			y: event.clientY,
			left: comparisonX,
			top: comparisonY,
			scale: currentPreviewZoom( elements.previewStage.clientWidth, elements.previewStage.clientHeight ),
		};
		elements.previewStage.setPointerCapture( event.pointerId );
		elements.previewStage.classList.add( '-panning' );

	} );
	elements.previewStage.addEventListener( 'pointermove', ( event ) => {

		if ( ! panPointer || event.pointerId !== panPointer.id ) return;
		fitMode = false;
		zoom = panPointer.scale;
		comparisonX = panPointer.left + event.clientX - panPointer.x;
		comparisonY = panPointer.top + event.clientY - panPointer.y;
		updateCompareLayout();

	} );
	const stopPan = ( event ) => {

		if ( panPointer && event.pointerId !== panPointer.id ) return;
		panPointer = null;
		elements.previewStage.classList.remove( '-panning' );

	};
	elements.previewStage.addEventListener( 'pointerup', stopPan );
	elements.previewStage.addEventListener( 'pointercancel', stopPan );
	elements.previewStage.addEventListener( 'dblclick', ( event ) => {

		if ( event.target.closest( '.Preview__Divider' ) || ! imageWidth || ! imageHeight ) return;
		event.preventDefault();
		if ( fitMode ) {

			const rect = elements.previewStage.getBoundingClientRect();
			zoomPreviewTo( 1, event.clientX - rect.left, event.clientY - rect.top );

		} else {

			setPreviewFit();

		}

	} );

	window.addEventListener( 'resize', handlePreviewResize );

}

// Events --------------------------------------------------------------------

function setupEvents() {

	elements.colors.addEventListener( 'input', () => updateSettings( { colors: sliderColors( elements.colors.value ) } ) );
	elements.colors.addEventListener( 'keydown', handleColorsKeydown );
	elements.colorsNumber.addEventListener( 'change', () => updateSettings( { colors: elements.colorsNumber.value } ) );
	elements.dither.addEventListener( 'change', () => updateSettings( { dither: elements.dither.checked } ) );
	elements.effort.addEventListener( 'change', () => updateSettings( { effort: elements.effort.value } ) );
	for ( const radio of document.querySelectorAll( 'input[name="format"]' ) ) {

		radio.addEventListener( 'change', () => updateSettings( { format: radio.value, colors: colorsForFormat( settings.colors, radio.value ) } ) );

	}

	elements.resetSettings.addEventListener( 'click', () => updateSettings( DEFAULT_SETTINGS ) );
	elements.selectAll.addEventListener( 'change', () => setAllChecked( elements.selectAll.checked ) );
	elements.add.addEventListener( 'click', () => elements.fileInput.click() );
	elements.fileInput.addEventListener( 'change', () => {

		addFiles( [ ...elements.fileInput.files ].map( ( file ) => ( { file, directory: '' } ) ) );
		elements.fileInput.value = '';

	} );
	elements.clearDone.addEventListener( 'click', () => clearRows( ( item ) => FINISHED.includes( item.status ) ) );
	elements.clearAll.addEventListener( 'click', () => clearRows( () => true ) );
	elements.saveZip.addEventListener( 'click', saveZip );
	elements.convert.addEventListener( 'click', convertItems );
	elements.cancel.addEventListener( 'click', cancelConvert );

	document.addEventListener( 'dragover', ( event ) => {

		event.preventDefault();
		if ( elements.previewModal.hidden ) elements.dropZone.classList.add( '-dragging' );

	} );
	document.addEventListener( 'dragleave', ( event ) => {

		if ( event.relatedTarget === null ) elements.dropZone.classList.remove( '-dragging' );

	} );
	document.addEventListener( 'drop', async ( event ) => {

		event.preventDefault();
		elements.dropZone.classList.remove( '-dragging' );
		if ( ! elements.previewModal.hidden ) return;
		addFiles( await filesFromDataTransfer( event.dataTransfer ) );

	} );
	document.addEventListener( 'paste', ( event ) => {

		if ( isTextEntry( event.target ) || ! elements.previewModal.hidden ) return;
		addFiles( [ ...event.clipboardData.files ].map( ( file ) => ( { file, directory: '' } ) ) );

	} );

	document.addEventListener( 'keydown', ( event ) => {

		const command = menuCommandFor( event );
		if ( command ) {

			event.preventDefault();
			handleMenuCommand( command );
			return;

		}

		if ( event.key === 'Escape' && ! elements.previewModal.hidden ) {

			closePreview();
			return;

		}

		if ( ! elements.previewModal.hidden ) {

			if ( isTextEntry( event.target ) || event.altKey || event.ctrlKey || event.metaKey ) return;
			if ( event.key === '+' || event.key === '=' ) stepPreviewZoom( 1 );
			else if ( event.key === '-' ) stepPreviewZoom( - 1 );
			else if ( event.key === '0' ) setPreviewFit();
			else if ( event.key === '1' ) setPreview100();
			else return;

			event.preventDefault();
			return;

		}

		if ( isTextEntry( event.target ) ) return;

		// Enter does what the Convert button does. Buttons, links and selects keep their own Enter.
		if ( event.key === 'Enter' ) {

			if ( event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ) return;
			if ( event.target instanceof Element && event.target.closest( 'button, a, select' ) ) return;
			event.preventDefault();
			convertItems();
			return;

		}

		if ( event.key !== 'Delete' && event.key !== 'Backspace' ) return;
		if ( event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ) return;
		if ( ! rows.some( ( item ) => item.checked ) ) return;
		event.preventDefault();
		removeSelectedItems();

	} );

	setupPreviewEvents();

}

fillEffortOptions();
translateDocument();
elements.appVersion.textContent = `v${ __APP_VERSION__ }`;
settings = loadSettings();
renderSettings();
setupEvents();
refreshEmptyState();
updateSummary();
document.documentElement.dataset.i18nReady = '';
