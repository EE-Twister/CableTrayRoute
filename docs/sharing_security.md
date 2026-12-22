# Sharing Snapshot Security

The self-hosted server supports project share links with two access modes:

- **Read-only** links show the project as it was when the link was created. The
  server keeps a copy for each link (`server_data/shared-copies.d/<username>/`),
  so changes saved afterwards are not visible through it. The copy counts toward
  the account's storage and is deleted when the link ends.
- **Editable** links show the live project and can save changes to it.

## Opening a link

A link opens the One-Line page (`/oneline.html?snapshotToken=...`). After a
confirmation the page stores the project in the visitor's browser as a separate
project named `<project> (shared)`; the visitor's own projects are not changed.
No account is needed. The page removes the token from its address.

For an editable link the One-Line page shows a bar with **Send changes**, for as
long as the browser tab is open. Nothing reaches the shared project before that
button is pressed. If the shared project changed after the visitor opened it, the
server refuses the save, nothing is replaced, and the visitor keeps their copy.

## Security behavior

- Snapshot tokens are generated using cryptographic random bytes and persisted only as SHA-256 token hashes in `snapshots.json`.
- Authenticated users create, list, and revoke snapshots via:
  - `POST /projects/:project/snapshots` (engineer role)
  - `GET /projects/:project/snapshots`
  - `DELETE /projects/:project/snapshots/:snapshotId` (the owner, whatever their role)
- Snapshot creation/revocation uses the existing server authentication model:
  - `Authorization: Bearer <token>`
  - `x-csrf-token: <csrf-token>` on mutating requests.
- `GET /shared/:token` returns `{ snapshot, version, data }`. `POST /shared/:token`
  takes `{ data, baseVersion }` or `{ patch, baseVersion }`, where `baseVersion` is
  that `version`. Without it, or when the project changed since, the save gets `409`
  with the `currentVersion`.
- Saves through an editable link are written to the audit log with the actor
  `share-link`, the owner and the link's ID.
- Revoked and expired links are denied (`404`), and so is a link whose owner no
  longer has an account with the engineer or admin role.
- All project links of an account are revoked when its password is changed or reset,
  and when its role is lowered to `reviewer` or `read-only`. A lowered role also
  revokes the account's library share links; a password change does not.
- Read-only snapshots reject writes with `403`.

## Token expiry

- Snapshot expiry follows `AUTH_TOKEN_TTL_MS`.
- `expiresAt` is returned in snapshot metadata responses.
- Expired snapshots are denied from `/shared/:token` with `404`.
- Read-only links created before the server kept copies show the version they were
  created from while that version is still stored, and otherwise return `410`.

## Rate limiting

- `/shared` routes are rate limited using the same request ceiling and reset window configuration as `/projects`.

## Share on the One-Line page

**File > Share** offers:

- **Download a file.** The diagram as `oneline.json`, with the scale, protection zones and background images. Nothing is posted.
- **Make a project link.** The same link as in the project menu. It holds the whole project, and nothing is posted.
- **Post to GitHub as a secret gist.** Offered only where the site may contact GitHub. The security policy of the live site and of the self-hosted server does not allow it. The dialog says what GitHub will hold and that anyone with the link can read it, and posts only after a tick. The GitHub token is used for that one request and is not stored.

Earlier versions posted public gists and kept the token in the browser in plain text. The stored token is removed when any page of the app is opened. Gists posted before stay public until they are deleted at gist.github.com, and a token that was stored should be revoked at github.com/settings/tokens.
