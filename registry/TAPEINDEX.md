# TapeIndex

[TapeIndex](https://mdmosfikur6630-spec.github.io/tapeindex/) is a community index of TapeOut DeWeb sites (MIT, backed by TapeDB). Curators can sign Verified, Warning, and High risk attestations. Those notes are a second opinion. They never change a TapeVerify verdict to `official`.

The github.io app keeps the live op-log in the browser. The repo does not publish a static snapshot URL, so a server cannot download the signed Merkle log without someone pressing Export snapshot.

What TapeVerify loads today is the published seed in `registry/src/tapeindex-seed.json`, taken from [`packages/engine/src/seed.js`](https://github.com/mdmosfikur6630-spec/tapeindex/blob/main/packages/engine/src/seed.js). Replies add a line like `TapeIndex curators say: High risk. … Evidence: <link>` and leave the registry verdict alone. A seed verdict of Verified on a site we have not listed stays `unrelated`.

To try a browser export:

```bash
pnpm tapeindex:snapshot -- path/to/snapshot.json
```

`readTapeIndexSnapshot` accepts `{ records: [...] }` or `{ kind: "tapeindex-seed" }`, and it will scan a `tapedb-snapshot/v1` object for address plus verdict fields. If the export does not contain those fields, the command says so and writes nothing. Wiring a recognized export into the seed file is a follow-up after a real snapshot is saved.
