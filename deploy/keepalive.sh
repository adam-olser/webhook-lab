#!/usr/bin/env bash
# Oracle Always Free reclaims a compute instance whose 95th-percentile CPU stays under 20% for 7 days
# (docs.oracle.com/iaas/Content/FreeTier/resourceref.htm). This app idles near 0%, so burn CPU for a few
# minutes every hour (about 8% of the time, so the 95th percentile sits above 20%) at the lowest priority:
# the api and worker always win. Remove the cron entry if the account is upgraded or the policy changes.
set -euo pipefail
secs="${1:-300}"
for _ in $(seq "$(nproc)"); do
  nice -n 19 timeout "$secs" sh -c 'while :; do :; done' &
done
wait
