// Range-request virtual filesystem for the GBZ-base SQLite DB.
//
// `query.wasm` (WASI) reads the database through synchronous `fd_read`/`fd_pread`
// calls. SQLite only touches the handful of 4 KiB pages a query needs, so if we
// back those reads with HTTP range requests (or slices of a local File) instead
// of a full in-memory buffer, the browser never downloads the whole multi-GB DB.
//
// This module must run inside a Web Worker: it relies on synchronous XHR and
// FileReaderSync, which are only available off the main thread.

import { File as WasiFile, OpenFile, wasi } from '@bjorn3/browser_wasi_shim';

/** A source that can be read synchronously at arbitrary byte offsets. */
export interface RangeReader {
	readonly size: number;
	/** Read up to `length` bytes at `offset` (clamped to EOF). */
	readRange(offset: number, length: number): Uint8Array;
	/** Number of underlying fetches performed (for diagnostics). */
	readonly requestCount: number;
	readonly bytesFetched: number;
	/** Blocks served from the on-disk store instead of the network. */
	readonly diskHits: number;
	/** Persist what the last query fetched (a no-op for local files). */
	flush(): void;
	/** Open the on-disk store if it could not be opened earlier (another page
	 * held it). A no-op for local files and once it is open. */
	attachDisk(): Promise<void>;
	/** Fetch [offset, offset + length) into the cache ahead of time, as one
	 * asynchronous request. Lets independent reads run in parallel before the
	 * (strictly serial) synchronous query starts. */
	prefetch(offset: number, length: number): Promise<void>;
}

const BLOCK_SIZE = 1 << 16; // 64 KiB blocks: coarser than SQLite's 4 KiB pages, fewer requests.
// Adaptive readahead: on a run of sequential block misses we widen the fetch
// window exponentially (1 → 4 → 16 … blocks) up to this many blocks in a single
// request. Latency (round-trip time), not bandwidth, dominates when the DB is on
// a remote host (~300 ms to first byte from S3, vs ~70 ms per extra MiB), so
// coalescing a clustered scan into one big range request is a large win; random
// single-page reads still fetch exactly one block.
const MAX_READAHEAD_SHIFT = 5; // up to 2^5 = 32 blocks = 2 MiB per request
const READAHEAD_STEP = 2; // shift added per sequential miss: the window quadruples

// The in-memory block cache is bounded, least recently used first out, so a long
// session over a multi-GB database cannot grow without limit: 1024 blocks is
// 64 MiB per open database.
const MAX_MEMORY_BLOCKS = 1024;
// Blocks fetched over HTTP are also kept on disk (the browser's origin-private
// file system), so the index pages of a dataset, and any locus seen before, cost
// no network on a later visit. 2048 blocks is 128 MiB per database, overwritten
// oldest first.
const MAX_DISK_BLOCKS = 2048;

/** Blocks of one remote file, kept in the origin-private file system across
 * sessions. A flat file of block-sized slots plus a small index of which block
 * each slot holds; the index names the remote file's validator (size and ETag),
 * so a file that changed on the server starts the store over. Everything here is
 * best effort: any failure just means fetching from the network as before. */
export class DiskBlockStore {
	private slotOf = new Map<number, number>();
	private blockAt: number[] = [];
	private next = 0;
	private dirty = false;
	hits = 0;

	private constructor(
		private data: FileSystemSyncAccessHandle,
		private index: FileSystemSyncAccessHandle,
		private validator: string
	) {}

	static async open(url: string, validator: string): Promise<DiskBlockStore | null> {
		try {
			const root = await navigator.storage.getDirectory();
			const dir = await root.getDirectoryHandle('graphoscope-blocks', { create: true });
			// One store per URL: a short hash keeps the name legal and stable.
			let h = 0x811c9dc5;
			for (let i = 0; i < url.length; i++) h = Math.imul(h ^ url.charCodeAt(i), 0x01000193);
			const name = (h >>> 0).toString(16).padStart(8, '0');
			const dataFile = await dir.getFileHandle(`${name}.bin`, { create: true });
			const indexFile = await dir.getFileHandle(`${name}.idx`, { create: true });
			// Throws when another tab holds the file: that tab keeps the store.
			const data = await dataFile.createSyncAccessHandle();
			let index: FileSystemSyncAccessHandle;
			try {
				index = await indexFile.createSyncAccessHandle();
			} catch (e) {
				data.close();
				throw e;
			}
			const store = new DiskBlockStore(data, index, validator);
			store.load();
			return store;
		} catch {
			return null;
		}
	}

	private load() {
		try {
			const size = this.index.getSize();
			if (size === 0) return;
			const buf = new Uint8Array(size);
			this.index.read(buf, { at: 0 });
			const saved = JSON.parse(new TextDecoder().decode(buf)) as { validator: string; blocks: number[]; next: number };
			if (saved.validator !== this.validator) return; // the remote file changed: start over
			this.blockAt = saved.blocks;
			this.next = saved.next;
			saved.blocks.forEach((block, slot) => {
				if (block >= 0) this.slotOf.set(block, slot);
			});
		} catch {
			this.slotOf.clear();
			this.blockAt = [];
			this.next = 0;
		}
	}

	has(block: number): boolean {
		return this.slotOf.has(block);
	}

	get(block: number, length: number): Uint8Array | null {
		const slot = this.slotOf.get(block);
		if (slot === undefined) return null;
		try {
			const buf = new Uint8Array(length);
			if (this.data.read(buf, { at: slot * BLOCK_SIZE }) !== length) return null;
			this.hits++;
			return buf;
		} catch {
			return null;
		}
	}

	put(block: number, bytes: Uint8Array) {
		if (this.slotOf.has(block)) return;
		try {
			const slot = this.next;
			this.next = (this.next + 1) % MAX_DISK_BLOCKS;
			const evicted = this.blockAt[slot];
			if (evicted !== undefined && evicted >= 0) this.slotOf.delete(evicted);
			this.data.write(bytes, { at: slot * BLOCK_SIZE });
			this.blockAt[slot] = block;
			this.slotOf.set(block, slot);
			this.dirty = true;
		} catch {
			// Out of quota, or the handle went away: stop writing, keep reading.
		}
	}

	/** Write the index, after the blocks it names. Called once a query is done. */
	flush() {
		if (!this.dirty) return;
		try {
			this.data.flush();
			const text = JSON.stringify({ validator: this.validator, blocks: this.blockAt, next: this.next });
			const bytes = new TextEncoder().encode(text);
			this.index.truncate(0);
			this.index.write(bytes, { at: 0 });
			this.index.flush();
			this.dirty = false;
		} catch {
			// Best effort.
		}
	}
}

/** Wraps a block-fetching source with an aligned block cache + readahead. */
abstract class BlockCachedReader implements RangeReader {
	abstract readonly size: number;
	private cache = new Map<number, Uint8Array>();
	/** Blocks kept on disk across sessions (remote files only). */
	protected disk: DiskBlockStore | null = null;
	// Readahead state: the block index we'd expect next if access is sequential,
	// and how long the current sequential run is (drives the window size).
	private expectedNextBlock = -1;
	private seqRun = 0;
	/** Blocks fetched at least, per miss, as one aligned chunk. 1 fetches exactly
	 * the block asked for; more trades bytes for round trips, for a database whose
	 * lookups are many small hops near each other. */
	minWindow = 1;
	requestCount = 0;
	bytesFetched = 0;

	get diskHits(): number {
		return this.disk?.hits ?? 0;
	}
	flush() {
		this.disk?.flush();
	}
	async attachDisk(): Promise<void> {}

	private blockLength(index: number): number {
		return Math.min(BLOCK_SIZE, this.size - index * BLOCK_SIZE);
	}
	/** Held in memory or on disk: no fetch needed. */
	private held(index: number): boolean {
		return this.cache.has(index) || (this.disk?.has(index) ?? false);
	}
	private remember(index: number, block: Uint8Array) {
		this.cache.set(index, block);
		if (this.cache.size > MAX_MEMORY_BLOCKS) {
			// Map iterates in insertion order, and a hit re-inserts: the first key is
			// the least recently used.
			const oldest = this.cache.keys().next().value;
			if (oldest !== undefined) this.cache.delete(oldest);
		}
	}

	/** Fetch bytes [start, end) from the underlying source synchronously. */
	protected abstract fetch(start: number, end: number): Uint8Array;

	private getBlock(index: number): Uint8Array {
		const cached = this.cache.get(index);
		if (cached) {
			// Refresh its place in the least-recently-used order.
			this.cache.delete(index);
			this.cache.set(index, cached);
			return cached;
		}
		const stored = this.disk?.get(index, this.blockLength(index));
		if (stored) {
			this.remember(index, stored);
			this.expectedNextBlock = index + 1;
			return stored;
		}

		// Grow the readahead window while misses keep arriving in sequence;
		// reset to a single block on a non-sequential (random) miss. A miss right
		// after a cached block also counts as sequential: a scan that ran into a
		// block fetched earlier (e.g. a B-tree's root page sitting among its own
		// leaves) resumes past it rather than starting over from one block.
		let windowBlocks = 1;
		if (index === this.expectedNextBlock || this.cache.has(index - 1)) {
			this.seqRun = Math.min(this.seqRun + READAHEAD_STEP, MAX_READAHEAD_SHIFT);
			windowBlocks = 1 << this.seqRun;
		} else {
			this.seqRun = 0;
		}

		// Fetch a contiguous run of blocks we don't hold, starting at `index`, so a
		// widened window never re-downloads pages we already have.
		const totalBlocks = Math.ceil(this.size / BLOCK_SIZE);
		let firstBlock = index;
		let limit = index + windowBlocks;
		if (windowBlocks < this.minWindow) {
			// A lookup that hops around a neighbourhood (a read set's node records):
			// take the whole aligned chunk the block sits in, behind it as well as
			// ahead, so the next hops land in it.
			const chunk = Math.floor(index / this.minWindow) * this.minWindow;
			while (firstBlock > chunk && !this.held(firstBlock - 1)) firstBlock--;
			limit = chunk + this.minWindow;
		}
		let endBlock = index + 1;
		while (endBlock < limit && endBlock < totalBlocks && !this.held(endBlock)) {
			endBlock++;
		}

		const start = firstBlock * BLOCK_SIZE;
		const end = Math.min(endBlock * BLOCK_SIZE, this.size);
		const data = this.fetch(start, end);
		this.requestCount++;
		this.bytesFetched += data.length;

		this.store(firstBlock, data);
		this.expectedNextBlock = endBlock;
		const at = (index - firstBlock) * BLOCK_SIZE;
		return data.subarray(at, Math.min(at + BLOCK_SIZE, data.length));
	}

	/** Fetch bytes [start, end) asynchronously (for prefetching). */
	protected abstract fetchAsync(start: number, end: number): Promise<Uint8Array>;

	/** Store an aligned run of blocks starting at block `first`. */
	protected store(first: number, data: Uint8Array) {
		for (let b = first, off = 0; off < data.length; b++, off += BLOCK_SIZE) {
			const block = data.subarray(off, Math.min(off + BLOCK_SIZE, data.length));
			this.remember(b, block);
			this.disk?.put(b, block);
		}
	}

	async prefetch(offset: number, length: number): Promise<void> {
		const end = Math.min(offset + length, this.size);
		let first = Math.floor(offset / BLOCK_SIZE);
		let last = Math.ceil(end / BLOCK_SIZE) - 1;
		// Trim blocks we hold off both ends; one in the middle is simply fetched
		// again, which beats splitting into two round trips.
		while (first <= last && this.held(first)) first++;
		while (last >= first && this.held(last)) last--;
		if (first > last) return;
		const data = await this.fetchAsync(first * BLOCK_SIZE, Math.min((last + 1) * BLOCK_SIZE, this.size));
		this.requestCount++;
		this.bytesFetched += data.length;
		this.store(first, data);
	}

	readRange(offset: number, length: number): Uint8Array {
		if (offset >= this.size) return new Uint8Array(0);
		const end = Math.min(offset + length, this.size);
		const out = new Uint8Array(end - offset);
		let pos = offset;
		while (pos < end) {
			const blockIndex = Math.floor(pos / BLOCK_SIZE);
			const block = this.getBlock(blockIndex);
			const blockStart = blockIndex * BLOCK_SIZE;
			const within = pos - blockStart;
			const take = Math.min(block.length - within, end - pos);
			out.set(block.subarray(within, within + take), pos - offset);
			pos += take;
			if (take <= 0) break; // guard against a short final block
		}
		return out;
	}
}

/** Reads the DB from a remote URL via synchronous HTTP range requests. */
export class HttpRangeReader extends BlockCachedReader {
	private constructor(
		private url: string,
		readonly size: number
	) {
		super();
	}

	/** Opens a remote DB. The first block (SQLite header + schema page) doubles
	 * as the size probe, so opening costs one round trip and leaves the header
	 * cached for the query. */
	static async open(url: string, persist = true): Promise<HttpRangeReader> {
		// `no-cache`: the browser must check with the server before answering from
		// its HTTP cache. Without it a file replaced on the server keeps opening as
		// the old one (its size, its first block and so every block kept on disk)
		// for as long as the browser guesses the old copy is fresh, which for a
		// day-old file is hours. The check also makes the browser drop the ranges
		// of the old version it holds, so the block requests that follow are safe.
		const res = await fetch(url, { headers: { Range: `bytes=0-${BLOCK_SIZE - 1}` }, cache: 'no-cache' });
		if (res.status !== 206) {
			throw new Error(
				`Server does not support range requests (status ${res.status}). ` +
					`A 206 Partial Content response is required.`
			);
		}
		const contentRange = res.headers.get('Content-Range'); // "bytes 0-65535/12345"
		const total = contentRange && contentRange.split('/')[1];
		if (!total) throw new Error('Missing Content-Range header; cannot determine file size.');
		const data = new Uint8Array(await res.arrayBuffer());
		const reader = new HttpRangeReader(url, Number(total));
		reader.requestCount++;
		reader.bytesFetched += data.length;
		// What tells one version of the remote file from the next: its size, and
		// its ETag or modification time when the server exposes them to scripts.
		const validator = `${total}|${res.headers.get('ETag') ?? res.headers.get('Last-Modified') ?? ''}`;
		if (persist && typeof navigator !== 'undefined' && 'getDirectory' in (navigator.storage ?? {})) {
			reader.validator = validator;
			await reader.attachDisk();
		}
		reader.store(0, data);
		return reader;
	}

	private validator: string | null = null;
	private attachTries = 0;
	async attachDisk(): Promise<void> {
		if (this.disk || this.validator === null || this.attachTries >= 4) return;
		this.attachTries++;
		this.disk = await DiskBlockStore.open(this.url, this.validator);
	}

	protected async fetchAsync(start: number, end: number): Promise<Uint8Array> {
		const res = await fetch(this.url, { headers: { Range: `bytes=${start}-${end - 1}` } });
		// 206 only: a 200 would be the whole multi-GB file, not the slice we asked for.
		if (res.status !== 206) throw new Error(`Range request failed with status ${res.status}`);
		return new Uint8Array(await res.arrayBuffer());
	}

	protected fetch(start: number, end: number): Uint8Array {
		const xhr = new XMLHttpRequest();
		xhr.open('GET', this.url, false);
		xhr.responseType = 'arraybuffer'; // allowed for sync XHR inside a Worker
		xhr.setRequestHeader('Range', `bytes=${start}-${end - 1}`);
		xhr.send();
		if (xhr.status !== 206 && xhr.status !== 200) {
			throw new Error(`Range request failed with status ${xhr.status}`);
		}
		return new Uint8Array(xhr.response as ArrayBuffer);
	}
}

/** Reads the DB from a local File (drag-drop / file picker) via FileReaderSync. */
export class BlobRangeReader extends BlockCachedReader {
	readonly size: number;
	private reader = new FileReaderSync();
	constructor(private file: Blob) {
		super();
		this.size = file.size;
	}
	protected fetch(start: number, end: number): Uint8Array {
		const buf = this.reader.readAsArrayBuffer(this.file.slice(start, end));
		return new Uint8Array(buf);
	}
	protected async fetchAsync(start: number, end: number): Promise<Uint8Array> {
		return new Uint8Array(await this.file.slice(start, end).arrayBuffer());
	}
}

// --- WASI filesystem glue -------------------------------------------------

/**
 * A WASI inode whose contents are served lazily by a RangeReader instead of an
 * in-memory Uint8Array. Plugged into a PreopenDirectory so `query.wasm` can
 * `open()` it by path.
 */
export class LazyFile extends WasiFile {
	constructor(public reader: RangeReader) {
		super(new Uint8Array(0), { readonly: true });
	}
	get size(): bigint {
		return BigInt(this.reader.size);
	}
	stat() {
		return new wasi.Filestat(this.ino, wasi.FILETYPE_REGULAR_FILE, this.size);
	}
	path_open(oflags: number, fs_rights_base: bigint, fd_flags: number) {
		return { ret: wasi.ERRNO_SUCCESS, fd_obj: new LazyOpenFile(this) };
	}
}

class LazyOpenFile extends OpenFile {
	declare file: LazyFile;
	constructor(file: LazyFile) {
		super(file);
	}
	fd_read(size: number) {
		const off = Number(this.file_pos);
		const data = this.file.reader.readRange(off, size);
		this.file_pos += BigInt(data.length);
		return { ret: 0, data };
	}
	fd_pread(size: number, offset: bigint) {
		const data = this.file.reader.readRange(Number(offset), size);
		return { ret: 0, data };
	}
	fd_seek(offset: bigint, whence: number) {
		let next: bigint;
		switch (whence) {
			case wasi.WHENCE_SET:
				next = offset;
				break;
			case wasi.WHENCE_CUR:
				next = this.file_pos + offset;
				break;
			case wasi.WHENCE_END:
				next = this.file.size + offset;
				break;
			default:
				return { ret: wasi.ERRNO_INVAL, offset: 0n };
		}
		if (next < 0n) return { ret: wasi.ERRNO_INVAL, offset: 0n };
		this.file_pos = next;
		return { ret: 0, offset: this.file_pos };
	}
	fd_filestat_get() {
		return { ret: 0, filestat: this.file.stat() };
	}
}
