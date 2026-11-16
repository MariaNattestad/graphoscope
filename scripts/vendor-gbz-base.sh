#!/usr/bin/env bash
# Vendors gbz-base into crates/reduce/vendor/gbz-base, pinned to the version the
# crate uses, with scripts/gbz-base-bounded-reads.patch applied. The patch
# changes one SQL statement: the lookup of read blocks for a node interval. As
# published it scans the block index from its start up to the interval, which
# costs megabytes of range requests on a whole-genome reads database; patched,
# it enters the index next to the interval when the database carries the long
# block list written by `graphoscope-index compact`, and is unchanged otherwise.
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
