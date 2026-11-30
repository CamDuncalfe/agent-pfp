# Monitoring

A Checkly browser check watches the live builder at https://camduncalfe.github.io/agent-pfp/. That GitHub Pages site is production.

Once an hour, from `us-east-1` or `eu-west-1` in turn, the check in [`__checks__/builder.spec.ts`](__checks__/builder.spec.ts) does what a visitor does:

1. Opens the site and follows it to the builder, which opens the alien style.
2. Waits for the Download button, which turns on once the preview is painted, and checks that all 1024 x 1024 pixels of the preview canvas are covered by the layers.
3. Clicks Randomize until a trait changes, up to 5 times, and waits for Download again.
4. Picks GitHub (500 x 500), clicks Download and checks the file is `agent-pfp-alien-<picks>-500.png`, where `<picks>` is the picks in the page's address joined by hyphens, over 50 KB, with 500 x 500 in its PNG header.
5. Has the browser decode the whole file and checks it's a 500 x 500 picture with every pixel covered.

A failed run, after Checkly's one retry, sends an email to the account owner. [`__checks__/builder.check.ts`](__checks__/builder.check.ts) points at that email channel by id, so the address isn't in this repository.

The check needs no account and saves nothing on the site.

## Run it

This folder has its own `package.json`, so the Checkly CLI never lands in the app's dependencies. You need a Checkly API key and account id.

```sh
cd monitoring
npm ci
CHECKLY_API_KEY=... CHECKLY_ACCOUNT_ID=... npx checkly test     # one run in Checkly's cloud, nothing scheduled
CHECKLY_API_KEY=... CHECKLY_ACCOUNT_ID=... npx checkly deploy   # puts the hourly check live
```
