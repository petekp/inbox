# Bump and release: follow-ups

Part of [Scripted release pass: follow-ups](release-pass-follow-ups.md). These are gaps in step 5 of `docs/release.md`, the bump and the release.

Status: building. Each item stays until the change that does it lands.

- **Nothing merges into `next` between picking the candidate and the bump.** Step 5 commits the bump on `next`, and the `bundles` workflow builds bundles only from next's tip. So the release is whatever `next` holds at the bump, not the commit the checks, evals and live pass ran on. In the 0.9.3 release, #1440 and #1437 merged into `next` after the candidate c423a33f was picked and passed. Following step 5 would have shipped both with no live pass. The release instead bumped c423a33f on its own, built that commit's bundles locally with `./scripts/bundle-bot.sh build`, pushed it to `main`, and merged `main` back into `next`. Two changes would prevent this. Section 1 should say to hold merges into `next` from the pick until `main` and the tag are pushed. Step 5 should check that next's tip is still the candidate, or its "Rebuild bundles" commit, before the bump, and stop when it is not.
