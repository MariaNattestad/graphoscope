#!/usr/bin/env bash
# Build everything Graphoscope needs to lay one sample over a graph from static
# hosting: a coverage track, an indexed VCF of calls, GAF-bases of reads, and the dataset
# manifest that names them.
#
#   scripts/index-sample.sh --sample HG002 --out DIR \
#       --graph hprc-v2.1-mc-grch38-eval.gbz.db --reference grch38 \
#       --reads chr20=HG002.chr20.gam --reads chr21=HG002.chr21.gaf.gz \
#       --gbz HG002.sampled.gbz \
#       --calls HG002.vcf.gz
#
# --gbz FILE          the graph the reads were aligned to (.gbz). Needed for GAM,
#                     and strongly advised for GAF: it lets the reads databases
#                     carry node sequences, which a remote pileup needs to be fast.
# --reads NAME=FILE   alignments for one file of reads: GAM (needs --gbz) or GAF
#                     (plain or gzipped). NAME is a contig, or `all` for one
#                     file that holds the whole genome. Repeatable.
# --calls FILE        the sample's variant calls, a VCF (plain or gzipped): a gRef VCF
#                     from vg goes on the graph. Sorted, bgzipped and indexed here.
# --graph NAME        the graph's .gbz.db, as a URL or a name relative to the
#                     manifest (it is not copied).
# --dataset-name TEXT what to call the dataset in the manifest.
#
# Needs GBZ-base's `gafsort` and `gaf2db` on PATH (cargo install gbz-base), and
# this repository's crates/tracks built (cargo build --release there).
# Needs bgzip and tabix for --calls.
# Re-running adds to the coverage track: start from an empty --out.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TOOLS="$HERE/../crates/tracks/target/release"
SAMPLE="" OUT="" GRAPH="" REFERENCE="grch38" GBZ="" NAME=""
READS=() CALLS=()
while [[ $# -gt 0 ]]; do
	case "$1" in
		--sample) SAMPLE="$2"; shift 2 ;;
		--out) OUT="$2"; shift 2 ;;
		--graph) GRAPH="$2"; shift 2 ;;
		--reference) REFERENCE="$2"; shift 2 ;;
		--gbz) GBZ="$2"; shift 2 ;;
		--dataset-name) NAME="$2"; shift 2 ;;
		--reads) READS+=("$2"); shift 2 ;;
		--calls) CALLS+=("$2"); shift 2 ;;
		*) echo "unknown option $1" >&2; exit 2 ;;
	esac
done
[[ -n "$SAMPLE" && -n "$OUT" ]] || { sed -n '2,24p' "$0" >&2; exit 2; }
[[ -x "$TOOLS/graphoscope-index" ]] || { echo "build crates/tracks first: (cd crates/tracks && cargo build --release)" >&2; exit 1; }
mkdir -p "$OUT"

contigs=()
for item in ${READS[@]+"${READS[@]}"}; do
	contig="${item%%=*}" file="${item#*=}"
	sorted="$OUT/$SAMPLE.$contig.sorted.gaf.gz"
	if [[ "$file" == *.gam ]]; then
		[[ -n "$GBZ" ]] || { echo "--gbz is needed to convert $file" >&2; exit 1; }
		"$TOOLS/gam2gaf" --gbz "$GBZ" "$file" | gzip -1 > "$OUT/$SAMPLE.$contig.unsorted.gaf.gz"
		file="$OUT/$SAMPLE.$contig.unsorted.gaf.gz"
	fi
	gafsort "$file" | gzip -1 > "$sorted"
	rm -f "$OUT/$SAMPLE.$contig.unsorted.gaf.gz"
	# Reads that span far-apart nodes go in a small database of their own, so
	# they don't make whole blocks of unrelated reads candidates for every window.
	"$TOOLS/graphoscope-index" split -o "$OUT/$SAMPLE.$contig.wide.gaf" "$sorted" | gzip -1 > "$OUT/$SAMPLE.$contig.main.gaf.gz"
	gzip -f "$OUT/$SAMPLE.$contig.wide.gaf"
	# With the graph (--gbz), node sequences are stored in the reads database
	# itself. Without them every read the lookup decodes costs a lookup of each of
	# its nodes in the multi-gigabyte graph database: dozens of round trips.
	gaf2db ${GBZ:+-r "$GBZ"} -o "$OUT/$SAMPLE.$contig.gaf.db" "$OUT/$SAMPLE.$contig.main.gaf.gz"
	gaf2db ${GBZ:+-r "$GBZ"} -o "$OUT/$SAMPLE.$contig.wide.gaf.db" "$OUT/$SAMPLE.$contig.wide.gaf.gz"
	rm -f "$OUT/$SAMPLE.$contig.main.gaf.gz" "$OUT/$SAMPLE.$contig.wide.gaf.gz"
	# List the long blocks, so the lookup enters the block index next to the
	# window instead of walking it from its start, and lay each table out
	# contiguously.
	"$TOOLS/graphoscope-index" compact "$OUT/$SAMPLE.$contig.gaf.db" "$OUT/$SAMPLE.$contig.wide.gaf.db"
	"$TOOLS/graphoscope-index" coverage -o "$OUT/$SAMPLE.cov.db" --sample "$SAMPLE" "$sorted"
	rm -f "$sorted"
	contigs+=("$contig")
done
if [[ ${#CALLS[@]} -gt 0 ]]; then
	# One VCF, sorted and bgzipped, with a tabix index beside it: read a window at a time.
	[[ ${#CALLS[@]} -eq 1 ]] || { echo "--calls: give one VCF" >&2; exit 1; }
	{ gzip -cdf "${CALLS[0]}" | grep '^#'; gzip -cdf "${CALLS[0]}" | grep -v '^#' | sort -k1,1 -k2,2n; } \
		| bgzip > "$OUT/$SAMPLE.vcf.gz"
	tabix -f -p vcf "$OUT/$SAMPLE.vcf.gz"
fi

# The manifest: only the files that were built.
{
	echo "{"
	echo "  \"name\": \"${NAME:-$SAMPLE}\","
	[[ -n "$GRAPH" ]] && echo "  \"graph\": { \"url\": \"$GRAPH\", \"reference\": \"$REFERENCE\" },"
	echo "  \"samples\": ["
	echo "    {"
	echo -n "      \"name\": \"$SAMPLE\""
	[[ -s "$OUT/$SAMPLE.cov.db" ]] && echo -n ",
      \"coverage\": \"$SAMPLE.cov.db\""
	[[ -s "$OUT/$SAMPLE.vcf.gz" ]] && echo -n ",
      \"calls\": \"$SAMPLE.vcf.gz\""
	if [[ ${#contigs[@]} -eq 1 && "${contigs[0]}" == all ]]; then
		echo -n ",
      \"reads\": \"$SAMPLE.all.gaf.db\",
      \"readsWide\": \"$SAMPLE.all.wide.gaf.db\""
	elif [[ ${#contigs[@]} -gt 0 ]]; then
		list=$(printf '"%s", ' "${contigs[@]}")
		echo -n ",
      \"reads\": \"$SAMPLE.{contig}.gaf.db\",
      \"readsWide\": \"$SAMPLE.{contig}.wide.gaf.db\",
      \"readsContigs\": [${list%, }]"
	fi
	echo
	echo "    }"
	echo "  ]"
	echo "}"
} > "$OUT/dataset.json"
echo "wrote $OUT/dataset.json"
ls -la "$OUT"
