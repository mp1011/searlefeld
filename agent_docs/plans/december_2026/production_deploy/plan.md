---
status: Ready for Review
---

# GOAL
Set up the production deployment of the comic to https://www.searlefeld.com/

# Detail
- Production deployment is done by github actions and must be triggered manually.
- give me any instructions that I should run on either Github or on Cloudflare to set up the deploy.

## Cloudflare setup

1. Make sure `searlefeld.com` is an active Cloudflare zone in the account that will own the production Worker. If it is pending, finish the zone activation steps shown in Cloudflare.
2. Check **DNS → Records** and existing Worker domain bindings for `www.searlefeld.com`. If an existing service serves `www`, arrange its cutover before clearing the conflicting record or binding. On the first successful deploy, Wrangler creates the `searlefeld-production` Worker and attaches `www.searlefeld.com` as a Custom Domain. Cloudflare creates its DNS record and TLS certificate. [Cloudflare Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
3. In that account, open **Account API tokens → Create Token** and choose the **Edit Cloudflare Workers** template. Scope the account resources to the deployment account and the zone resources to `searlefeld.com`. Save the token value and Cloudflare account ID for GitHub. [Cloudflare's GitHub Actions setup](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/#1-authentication)

## GitHub setup and release

1. In **Settings → Secrets and variables → Actions**, create these repository secrets.

   | Secret | Value |
   | --- | --- |
   | `CLOUDFLARE_PRODUCTION_API_TOKEN` | Token created for the production deployment |
   | `CLOUDFLARE_PRODUCTION_ACCOUNT_ID` | Account ID for the account hosting the Worker and zone |

2. Commit and push the changes to the default branch, `main`. Under **Actions → Deploy production site → Run workflow**, select `main` and click **Run workflow**. Use the same action for each release. The production job skips dispatches from other branches. [GitHub manual workflow instructions](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)
3. Check the run for a successful Wrangler deploy and confirm the Custom Domain under **Workers & Pages → searlefeld-production → Settings → Domains & Routes**. Once HTTPS is available, open [the home page](https://www.searlefeld.com/), follow a comic permalink and confirm its image loads, then open [the RSS feed](https://www.searlefeld.com/rss.xml). Request an unknown path and confirm the site returns its 404 page with HTTP 404.

## Local verification

- The Astro build regression test verifies the production origin in social metadata, RSS discovery and an RSS item link.
- The production build generated the site from the repository's comic content. Wrangler's dry run validated the production configuration and read the built assets.
- The first GitHub dispatch verifies Cloudflare authentication, DNS attachment and HTTPS against the actual account.
