#!/usr/bin/env bash
# Whole-genome reads for a Graphoscope dataset, on a cloud machine: a sorted GAM
# in S3 becomes one whole-genome GAF-base and the whole-genome coverage track,
# uploaded next to the dataset's other files.
#
# One whole-genome file is the simple layout, not the fast one: the reads lookup
# walks the block index from its start, so a locus late in the genome reads most
# of an index fifty times the size of one chromosome's. Prefer one file per
# contig (scripts/index-sample.sh with --reads chrN=...) when the alignments can
# be had per chromosome.
#
# NOT YET RUN END TO END. Each step is the one scripts/index-sample.sh runs
# (tested locally on chr20 to chr22); this only adds the S3 copies around them.
# A 40x genome is about 190 GB of GAM: use a machine with 600 GB of scratch and
# 64 GB of memory, in the bucket's region.
#
#   scripts/cloud/index-genome-reads.sh \
#       s3://SRC/alignments/HG002/illumina40x/HG002.illumina40x.sorted.gam \
#       s3://SRC/graphs/HG002.hprc-v2.1-mc-grch38-eval.sampled.gbz \
#       HG002 s3://graphoscope-data/hprc-v2.1
set -euo pipefail
GAM_S3="$1" GBZ_S3="$2" SAMPLE="$3" DEST="$4"
WORK="${WORK:-/data/work}"
mkdir -p "$WORK" && cd "$WORK"
export TMPDIR="$WORK"

command -v cargo >/dev/null || { curl -fsSL https://sh.rustup.rs | sh -s -- -y; source "$HOME/.cargo/env"; }
command -v gaf2db >/dev/null || cargo install gbz-base --version 0.5.1
if [[ ! -x graphoscope/crates/tracks/target/release/graphoscope-index ]]; then
	# Copy this repository to the machine first (it is private): rsync or a deploy key.
	[[ -d graphoscope ]] || { echo "put a checkout of graphoscope in $WORK/graphoscope" >&2; exit 1; }
	(cd graphoscope/crates/tracks && cargo build --release)
fi
T="$WORK/graphoscope/crates/tracks/target/release"

aws s3 cp --only-show-errors "$GBZ_S3" graph.gbz
# Stream the GAM: it never needs to sit on disk.
aws s3 cp --only-show-errors "$GAM_S3" - | "$T/gam2gaf" --gbz graph.gbz /dev/stdin | gzip -1 > unsorted.gaf.gz
gafsort --threads "$(nproc)" unsorted.gaf.gz | gzip -1 > sorted.gaf.gz
rm unsorted.gaf.gz
"$T/graphoscope-index" split -o wide.gaf sorted.gaf.gz | gzip -1 > main.gaf.gz
gzip -f wide.gaf
gaf2db -r graph.gbz -o "$SAMPLE.all.gaf.db" main.gaf.gz
gaf2db -r graph.gbz -o "$SAMPLE.all.wide.gaf.db" wide.gaf.gz
"$T/graphoscope-index" compact "$SAMPLE.all.gaf.db" "$SAMPLE.all.wide.gaf.db"
aws s3 cp --only-show-errors --content-type application/octet-stream "$SAMPLE.all.wide.gaf.db" "$DEST/$SAMPLE.all.wide.gaf.db"
"$T/graphoscope-index" coverage -o "$SAMPLE.cov.db" --sample "$SAMPLE" sorted.gaf.gz

aws s3 cp --only-show-errors --content-type application/octet-stream "$SAMPLE.all.gaf.db" "$DEST/$SAMPLE.all.gaf.db"
aws s3 cp --only-show-errors --content-type application/octet-stream "$SAMPLE.cov.db" "$DEST/$SAMPLE.cov.db"
echo "done: set \"reads\": \"$SAMPLE.all.gaf.db\" and \"readsWide\": \"$SAMPLE.all.wide.gaf.db\" in $DEST/dataset.json and drop readsContigs"
