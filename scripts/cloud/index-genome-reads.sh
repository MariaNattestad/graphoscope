#!/usr/bin/env bash
# Whole-genome reads for a Graphoscope dataset, on a cloud machine: one GAM per
# contig in S3 becomes one whole-genome GAF-base, its companion of wide-spanning
# reads, and the whole-genome coverage track.
#
# One whole-genome file is as fast to read as one per contig: `compact` lists
# the long blocks, so the lookup enters the block index next to the window
# instead of walking it from its start (see scripts/vendor-gbz-base.sh). The
# contigs need no particular order in the file: each is sorted within itself,
# which is what keeps a block of reads on a short range of nodes.
#
# A 40x genome is about 165 GB of GAM and a billion reads: use a machine with
# 32 cores, 128 GB of memory and 1 TB of local scratch, in the bucket's region.
#
#   scripts/cloud/index-genome-reads.sh \
#       s3://SRC/alignments/HG002/illumina40x/by_chrom/HG002.illumina40x \
#       s3://SRC/graphs/HG002.hprc-v2.1-mc-grch38-eval.sampled.gbz \
#       HG002 s3://DEST/prefix [contig ...]
#
# reads s3://SRC/.../HG002.illumina40x.<contig>.gam for each contig (default
# chr1..chr22, chrX, chrY, chrM), and needs crates/tracks of this repository at
# $WORK/graphoscope/crates/tracks. Finished contigs are skipped on a rerun.
set -euo pipefail
GAM_PREFIX="$1" GBZ_S3="$2" SAMPLE="$3" DEST="$4"
shift 4
CONTIGS=("$@")
if [[ ${#CONTIGS[@]} -eq 0 ]]; then
	for i in $(seq 1 22) X Y M; do CONTIGS+=("chr$i"); done
fi
WORK="${WORK:-/data/work}"
JOBS="${JOBS:-6}"
mkdir -p "$WORK/tmp" && cd "$WORK"
export TMPDIR="$WORK/tmp"
log() { echo "[$(date -u +%FT%TZ)] $*"; }

command -v cargo >/dev/null || { curl -fsSL https://sh.rustup.rs | sh -s -- -y; }
source "$HOME/.cargo/env"
command -v gaf2db >/dev/null || cargo install --locked gbz-base --version 0.5.1
T="$WORK/graphoscope/crates/tracks/target/release"
if [[ ! -x "$T/graphoscope-index" ]]; then
	[[ -d graphoscope/crates/tracks ]] || { echo "put crates/tracks of graphoscope in $WORK/graphoscope/crates/tracks" >&2; exit 1; }
	(cd graphoscope/crates/tracks && cargo build --release)
fi

[[ -s graph.gbz ]] || aws s3 cp --only-show-errors "$GBZ_S3" graph.gbz

# One contig: GAM (streamed, never on disk) -> GAF -> sorted -> wide reads set apart.
one_contig() {
	local c="$1"
	[[ -e "$c.done" ]] && return 0
	log "$c: converting"
	aws s3 cp --only-show-errors "$GAM_PREFIX.$c.gam" - | "$T/gam2gaf" --gbz graph.gbz /dev/stdin | gzip -1 > "$c.unsorted.gaf.gz"
	log "$c: sorting"
	gafsort --threads 4 "$c.unsorted.gaf.gz" | gzip -1 > "$c.sorted.gaf.gz"
	rm "$c.unsorted.gaf.gz"
	"$T/graphoscope-index" split -o "$c.wide.gaf" "$c.sorted.gaf.gz" | gzip -1 > "$c.main.gaf.gz"
	gzip -1 -f "$c.wide.gaf"
	touch "$c.done"
	log "$c: done"
}
export -f one_contig log
export GAM_PREFIX T
printf '%s\n' "${CONTIGS[@]}" | xargs -P "$JOBS" -I{} bash -c 'set -euo pipefail; one_contig {}'

# gzip members concatenate into a valid gzip file.
log "building the reads databases"
for c in "${CONTIGS[@]}"; do cat "$c.main.gaf.gz"; done > main.gaf.gz
for c in "${CONTIGS[@]}"; do cat "$c.wide.gaf.gz"; done > wide.gaf.gz
pids=()
gaf2db --overwrite -r graph.gbz -o "$SAMPLE.wide.gaf.db" wide.gaf.gz & pids+=($!)
gaf2db --overwrite -r graph.gbz -o "$SAMPLE.gaf.db" main.gaf.gz & pids+=($!)
(
	rm -f "$SAMPLE.cov.db"
	for c in "${CONTIGS[@]}"; do "$T/graphoscope-index" coverage -o "$SAMPLE.cov.db" --sample "$SAMPLE" "$c.sorted.gaf.gz"; done
	aws s3 cp --only-show-errors --content-type application/octet-stream "$SAMPLE.cov.db" "$DEST/$SAMPLE.cov.db"
	log "coverage uploaded"
) & pids+=($!)
for p in "${pids[@]}"; do wait "$p"; done
log "compacting"
"$T/graphoscope-index" compact "$SAMPLE.gaf.db" "$SAMPLE.wide.gaf.db"
for f in "$SAMPLE.wide.gaf.db" "$SAMPLE.gaf.db"; do
	aws s3 cp --only-show-errors --content-type application/octet-stream "$f" "$DEST/$f"
done
log "done: set \"reads\": \"$SAMPLE.gaf.db\" and \"readsWide\": \"$SAMPLE.wide.gaf.db\" in the dataset manifest and drop readsContigs"
