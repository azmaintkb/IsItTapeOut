# Registry signing

The YAML files are the source of truth. `pnpm registry:build` validates them and writes `registry/src/generated/registry.json`. That bundle is what the bots load. It is not signed by default.

Ed25519 signing is implemented and optional. Turn it on when you want a published bundle that a host can reject if someone edits the JSON without the key.

## Generate a key

Keep the private key off the repo. `*.pem` is gitignored.

```bash
openssl genpkey -algorithm Ed25519 -out registry-ed25519.pem
openssl pkey -in registry-ed25519.pem -pubout -out registry-ed25519.pub
```

## Sign

```bash
pnpm registry:build
REGISTRY_SIGNING_KEY_FILE=./registry-ed25519.pem pnpm --filter @tapeverify/registry sign
```

This writes `registry/src/generated/registry.json.sig` (base64) over the exact bytes of `registry.json`. Rebuild the JSON and the old signature no longer matches. `pnpm --filter @tapeverify/registry sign` with no key set exits 0 and leaves the bundle unsigned.

## Check on startup

If `REGISTRY_PUBLIC_KEY_FILE` points at the public PEM and `registry.json.sig` sits next to the bundle, the process checks the signature before polling and exits if it fails. With the variable unset, the bots run the unsigned seed bundle.

Signing does not prove that a row is true. It only proves the file was produced by whoever holds the key. Sources on each row are still what a reader should open.
