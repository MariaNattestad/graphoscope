#!/usr/bin/env bash
# Publish a dataset directory (scripts/index-sample.sh's output, plus the
# graph's .gbz.db) to an S3 bucket that a static site can read by range request.
#
#   scripts/publish-dataset.sh BUCKET DIR [PREFIX] [--public] [--region us-west-2]
#
# Creates the bucket if it does not exist, sets the CORS rule the browser needs
# (GET and HEAD from any origin, the Range header in, Content-Range and ETag
# out), and syncs DIR to s3://BUCKET/PREFIX.
#
# Without --public nothing is made world-readable: the bucket keeps S3's
# default "block public access", and the site cannot read it. --public turns
# that off and adds a policy that lets anyone read (not list) the objects.
# That is publishing: only use it for data that may be public.
set -euo pipefail

BUCKET="" DIR="" PREFIX="" PUBLIC=0 REGION="${AWS_REGION:-us-west-2}"
while [[ $# -gt 0 ]]; do
	case "$1" in
		--public) PUBLIC=1; shift ;;
		--region) REGION="$2"; shift 2 ;;
		*) if [[ -z "$BUCKET" ]]; then BUCKET="$1"; elif [[ -z "$DIR" ]]; then DIR="$1"; else PREFIX="$1"; fi; shift ;;
	esac
done
[[ -n "$BUCKET" && -d "$DIR" ]] || { sed -n '2,15p' "$0" >&2; exit 2; }

if ! aws s3api head-bucket --bucket "$BUCKET" 2>/dev/null; then
	if [[ "$REGION" == us-east-1 ]]; then
		aws s3api create-bucket --bucket "$BUCKET" --region "$REGION"
	else
		aws s3api create-bucket --bucket "$BUCKET" --region "$REGION" \
			--create-bucket-configuration "LocationConstraint=$REGION"
	fi
	echo "created s3://$BUCKET in $REGION"
fi

aws s3api put-bucket-cors --bucket "$BUCKET" --cors-configuration '{
  "CORSRules": [{
    "AllowedOrigins": ["*"],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["Range", "If-Match", "If-None-Match"],
    "ExposeHeaders": ["Content-Range", "Accept-Ranges", "Content-Length", "ETag", "Last-Modified"],
    "MaxAgeSeconds": 86400
  }]
}'

if [[ $PUBLIC -eq 1 ]]; then
	aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration \
		BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=false,RestrictPublicBuckets=false
	aws s3api put-bucket-policy --bucket "$BUCKET" --policy "{
  \"Version\": \"2012-10-17\",
  \"Statement\": [{
    \"Sid\": \"PublicRead\",
    \"Effect\": \"Allow\",
    \"Principal\": \"*\",
    \"Action\": \"s3:GetObject\",
    \"Resource\": \"arn:aws:s3:::$BUCKET/*\"
  }]
}"
	echo "s3://$BUCKET is now readable by anyone"
fi

# Database files must not be compressed in transit: a range is a range of the
# stored bytes.
aws s3 sync "$DIR" "s3://$BUCKET/${PREFIX:+$PREFIX/}" --exclude '*' \
	--include '*.db' --content-type application/octet-stream --no-progress
# A VCF stays bgzipped as it is (the browser reads its blocks by range), next to
# its tabix or CSI index.
aws s3 sync "$DIR" "s3://$BUCKET/${PREFIX:+$PREFIX/}" --exclude '*' \
	--include '*.vcf.gz' --include '*.vcf.bgz' --include '*.tbi' --include '*.csi' \
	--content-type application/octet-stream --no-progress
aws s3 sync "$DIR" "s3://$BUCKET/${PREFIX:+$PREFIX/}" --exclude '*' \
	--include '*.json' --content-type application/json --cache-control 'max-age=300' --no-progress

echo "dataset: https://$BUCKET.s3.$REGION.amazonaws.com/${PREFIX:+$PREFIX/}dataset.json"
