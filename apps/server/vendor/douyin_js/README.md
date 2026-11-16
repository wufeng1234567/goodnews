# Vendored Douyin secsdk runtime

These files are a minimal local copy of the secsdk web-sign runtime and the
bdms a_bogus signer used by the Douyin adapter. They run under Node.js; no
browser process is started.

- `sign_websign.js` + `secsdk/*`: detail endpoint `x-secsdk-web-signature`;
  `websign_env.js` is patched to read `DOUYIN_WEBSIGN_ENV` so the adapter can
  inject the security-sdk localStorage keys from the saved Playwright storage
  state at runtime.
- `sign_abogus.js` + `bdms/*`: fallback `a_bogus` generator used when the
  platform stops accepting the presence-only placeholder.

Provenance: `mafqla/douyin-api` (`lib/runtime/*`). Keep this notice when
updating the vendored files.
