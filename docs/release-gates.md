# Release and recovery

Vercel builds previews independently. On production the static builder verifies the exact GitHub push to main before copying files to dist. It requires successful security-and-unit, mobile-browser and legacy-scan jobs and rejects every other unsuccessful job. A newer main commit invalidates the candidate. Keep Vercel system variables exposed and GitHub Actions runs public. No deploy key is required.

The workflow can run for six minutes per job. The build polls every 15 seconds for up to 7.5 minutes. GitHub API errors including rate limits stop publication. Vercel can begin building before CI finishes. The public alias changes only after the build succeeds. Manual alias changes and older deployments outside this workflow require separate access controls.

If CI fails, inspect the first failure. Fix application failures on a branch. For a transient runner outage, rerun CI on the same SHA. If the build already stopped, redeploy that SHA from Vercel only after checking it is still main. Verify the build log includes the matching main SHA and run ID and confirm the public alias. Keep scripts/release-gate.mjs in sync when renaming CI jobs.

Run node --test tests/release.test.js to exercise the deny cases. Run node scripts/benchmark.mjs from a checkout containing a7d3771 to compare synthetic filtering and sorting medians against the release before this change. It checks identical item ordering and counts, excludes rendering and network time and uses 4 warmups then 21 paired observations per case.
