// Dev-only static server with HTTP range support and permissive CORS, for
// serving the (multi-GB) .gbz.db locally the way R2/S3 will in production, or a
// folder with a dataset.json and its files, to open with
// `?dataset=http://localhost:8787/dataset.json`.
// Usage: node scripts/db-server.mjs /path/to/dir [port]
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat, open } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { join, normalize } from 'node:path';

const root = process.argv[2] ?? '.';
const port = Number(process.argv[3] ?? 8787);

createServer(async (req, res) => {
	res.setHeader('Access-Control-Allow-Origin', '*');
	res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length');
	res.setHeader('Accept-Ranges', 'bytes');
	if (req.method === 'OPTIONS') {
		res.setHeader('Access-Control-Allow-Headers', 'Range');
		// The hosted site (a public origin) reading from this machine: Chrome asks
		// the local server first whether it may.
		res.setHeader('Access-Control-Allow-Private-Network', 'true');
		res.writeHead(204).end();
		return;
	}
	try {
		const path = join(root, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)));
		const info = await stat(path);
		if (!info.isFile()) {
			res.writeHead(404).end('Not a file: this server only serves files by name.');
			return;
		}
		const range = req.headers.range;
		if (range) {
			const m = /bytes=(\d+)-(\d*)/.exec(range);
			const start = Number(m[1]);
			const end = Math.min(m[2] ? Number(m[2]) : info.size - 1, info.size - 1);
			const len = end - start + 1;
			console.log(`RANGE ${start}-${end} (${len} B)`);
			const buf = Buffer.alloc(len);
			const fh = await open(path, 'r');
			try {
				await fh.read(buf, 0, len, start);
			} finally {
				await fh.close();
			}
			res.writeHead(206, {
				'Content-Range': `bytes ${start}-${end}/${info.size}`,
				'Content-Length': len,
				'Content-Type': 'application/octet-stream'
			});
			res.end(buf);
		} else {
			// A whole file (a calls table). The stream owns and closes its own
			// descriptor, also when the browser drops the request half way: a file
			// handle left for the garbage collector stops Node.
			res.writeHead(200, { 'Content-Length': info.size, 'Content-Type': 'application/octet-stream' });
			await pipeline(createReadStream(path), res).catch(() => {});
		}
	} catch (e) {
		if (!res.headersSent) res.writeHead(404);
		res.end(String(e));
	}
}).listen(port, () => console.log(`db-server: ${root} on http://localhost:${port}`));
