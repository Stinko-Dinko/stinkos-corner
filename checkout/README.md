# Stinko's Corner test checkout

Cloudflare Worker `stinkos-checkout-test`, sandbox only. Build from this directory using `npm run build`. Apply the D1 migrations and deploy using the configured Cloudflare build command. Configure the Stripe sandbox restricted key and webhook signing secret as Worker secrets, never in Git. The storefront remains unchanged until an end-to-end test passes.

Run `npm test` with Node 24 to exercise catalog validation and mocked checkout and webhook flows.
