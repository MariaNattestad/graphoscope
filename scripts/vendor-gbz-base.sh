#!/usr/bin/env bash
# Vendors gbz-base into crates/reduce/vendor/gbz-base, pinned to the version the
# crate uses, with scripts/gbz-base-bounded-reads.patch applied. The patch
# changes two SQL statements, both of which read the whole block index of a reads
# database as published: megabytes of range requests on a whole genome.
#  - The lookup of read blocks for a node interval scans the index from its start
#    up to the interval. Patched, it enters the index next to the interval.
#  - Opening the database counts its blocks, which scans all of the index.
#    Patched, it takes the last block's id.
# Both apply only to a database that carries the long block list written by
# `graphoscope-index compact`; any other is read as published.
# Idempotent: does nothing if the copy is already there.
#
# Usage: scripts/vendor-gbz-base.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CRATE="$HERE/../crates/reduce"

GBZ_BASE_DIR="$CRATE/vendor/gbz-base"
GBZ_BASE_REF=v0.5.1
if [[ ! -d "$GBZ_BASE_DIR" ]]; then
	mkdir -p "$CRATE/vendor"
	git -c advice.detachedHead=false clone --quiet --branch "$GBZ_BASE_REF" --depth 1 \
		https://github.com/jltsiren/gbz-base.git "$GBZ_BASE_DIR"
	git -C "$GBZ_BASE_DIR" apply "$HERE/gbz-base-bounded-reads.patch"
fi
