# Code signing on a zero budget

Current state: `vengeance-1.0.2-win-x64.exe` is **NotSigned** (`Get-AuthenticodeSignature`) and the
project is licensed under GPL-3.0. That qualifies it for the free SignPath Foundation programme.

## What SignPath Foundation offers

SignPath Foundation signs open source projects with a real certificate that Windows trusts,
issued to the foundation rather than to you personally. Requirements:

1. A public repository.
2. An OSI-approved license (MIT, Apache-2.0, GPL-3.0, AGPL-3.0, ...).
3. A build that can be reproduced from the repository (we use `npm ci && npm run dist`).
4. An application through <https://signpath.org> -> Apply, followed by a human review.

Self-signed certificates - the default option in the SignPath trial wizard - do **not** help:
they only work on machines where the certificate was installed manually, so users still see the
unknown publisher warning.

## Step 1: apply

1. <https://signpath.org> -> Apply.
2. Provide: project URL, license, build command, maintainer proof (GitHub profile).
3. Wait for review (days to a few weeks).

## Step 2: sign (after approval)

**A) Manual - the shortest route to a signed installer**
1. `npm run dist` produces `dist\vengeance-<version>-win-x64.exe`.
2. Upload the file to the SignPath portal, request the signature, download the signed file.
3. Put the signed file back into `dist\` under the same name.
4. `node scripts/patch-latest-yml.js` recomputes sha512 + size in `latest.yml`.
5. `node scripts/verify-asar.js` already ran during the build.
6. Publish with `scripts/publish-release.ps1`.

**B) GitHub Actions (recommended once set up)**
SignPath provides an action that takes the artifact from a workflow run, signs it remotely and
returns the signed file. This needs a SignPath project, an artifact configuration and the API
token stored as a repository secret.

## Order matters

Signing changes the file, so the `sha512` in `latest.yml` no longer matches and `electron-updater`
would reject the download. Always:

```
build -> sign -> node scripts/patch-latest-yml.js -> publish-release.ps1
```

`publish-release.ps1` validates the sha512 before uploading and aborts on a mismatch, so this
cannot go unnoticed.

The `.blockmap` no longer matches after signing; updates then download in full instead of
differentially (works, just larger).

## Until then: free trust signals

- SHA-256 in the release notes (printed by `publish-release.ps1`).
- Report false positives to Microsoft: https://www.microsoft.com/en-us/wdsi/filesubmission
- Link `docs/install-windows.md` so the SmartScreen warning does not look like a bug.
- Later: a winget manifest (free, reviewed by Microsoft).
