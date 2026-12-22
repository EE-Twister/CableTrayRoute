# Enterprise Authentication & Audit Log

CableTrayRoute supports OIDC single sign-on, role-based access control, and a tamper-evident audit log for enterprise deployments.

---

## Role-Based Access Control

Four roles are supported, in ascending privilege order:

| Role | Can read projects | Can save projects and a cloud library, and create share links | Can access admin panel |
|---|---|---|---|
| `read-only` | ✅ | ❌ | ❌ |
| `reviewer` | ✅ | ❌ | ❌ |
| `engineer` | ✅ | ✅ | ❌ |
| `admin` | ✅ | ✅ | ✅ |

A refused request returns `403` with `code: "ROLE_NOT_ALLOWED"`, the account's `role` and the `requiredRole`. Lowering an account to `reviewer` or `read-only` also revokes its project and library share links.

New password-signup users are assigned the `engineer` role by default. OIDC-provisioned users are assigned `reviewer` by default (safer for new federated identities).

Roles are stored in `server_data/users.json`. An existing deployment can bootstrap an admin by editing that file directly before starting the server, or by using the Admin page once an admin account exists.

---

## Admin Panel

Navigate to **Support → Admin** (visible only to `admin` role users) to:

- View all users, their roles, auth method (Password or SSO), and last-login time
- Change any user's role (checked on subsequent HTTP requests and collaboration messages)
- Browse and filter the audit log
- Export the audit log as CSV

---

## Audit Log

Sign-ups, sign-ins and sign-outs, password changes and resets, role changes, account deletion requests, saves of projects and libraries (creations included), saves through edit links, and share links created and revoked are appended to `server_data/auditLog.ndjson` (newline-delimited JSON).

Each entry contains:

| Field | Description |
|---|---|
| `id` | UUID for this entry |
| `ts` | ISO 8601 timestamp |
| `actor` | Username who performed the action |
| `action` | `CREATE`, `UPDATE`, `DELETE`, `READ_SENSITIVE`, `LOGIN`, `LOGOUT`, `ROLE_CHANGE`, `PASSWORD_CHANGE`, `PASSWORD_RESET`, `SHARE_CREATE`, `SHARE_REVOKE`, `TEAM_LIBRARY_PUBLISH`, `TEAM_LIBRARY_REVIEW` |
| `entityType` | `project`, `project_share`, `library`, `library_share`, `session`, `user`, etc. |
| `entityId` | ID of the affected entity |
| `projectId` | Project name (for project mutations) |
| `diff` | JSON-patch array for `ROLE_CHANGE` entries |
| `metadata` | Details such as the saved version, the link's mode, or how many links a change revoked |
| `reqHash` | SHA-256 of the main fields |
| `prevHash` | SHA-256 of the line before this one |
| `entryHash` | SHA-256 of this whole entry, `prevHash`, `diff` and `metadata` included |

### Tamper detection

Each entry holds the hash of the line before it, so changing, removing, inserting or reordering lines breaks the chain. To verify the whole log:

```js
import { verifyAuditLog } from './analysis/auditLog.mjs';

const { ok, entries, lastHash, problems } = await verifyAuditLog('server_data/auditLog.ndjson');
if (!ok) console.error('Changed lines:', problems); // [{ line, id, problem }]
```

Entries written before the chain was added have no `prevHash`; each is checked on its own `reqHash` (`SHA-256("id|actor|ts|action|entityId")`), which does not cover its `diff`.

The hashes are not keyed. Someone who can write the file can recompute them from the change onwards, and lines cut from the end leave no gap. Keep `lastHash` and `entries` somewhere else from time to time (for example with a backup) and check them against a later run to detect both.

---

## OIDC Single Sign-On

CableTrayRoute implements the OAuth 2.0 authorization code flow with PKCE (RFC 7636). No external library is required — the implementation uses Node.js built-in `crypto` and `fetch`.

### Supported identity providers

Any OIDC-compliant provider that supports:
- Authorization code flow
- PKCE (S256)
- `/.well-known/openid-configuration` discovery
- `userinfo` endpoint

Tested with: Microsoft Entra ID (Azure AD), Okta, Google Workspace, Keycloak.

### Environment variables

| Variable | Required | Description |
|---|---|---|
| `OIDC_ISSUER` | Yes | The provider's issuer URL, e.g. `https://login.microsoftonline.com/<tenant>/v2.0` |
| `OIDC_CLIENT_ID` | Yes | The application/client ID registered with the provider |
| `OIDC_CLIENT_SECRET` | Recommended | Client secret (omit only for public clients) |
| `OIDC_REDIRECT_URI` | Required in production | The callback URL registered with the provider, e.g. `https://<your-domain>/auth/oidc/callback`. Required whenever HTTPS is enforced (`NODE_ENV=production`): without it SSO sign-in returns `503`, because the server will not build the URL from the request's `Host` header. In local development without HTTPS enforcement it defaults to `<request origin>/auth/oidc/callback` |
| `ALLOW_LOCAL_SIGNUP` | Optional | Local `/signup` is disabled (`403`) while OIDC is configured. Set `true` to keep it open; such accounts then start as `reviewer`, like SSO accounts |

### Setup steps

1. Register CableTrayRoute as an OIDC application in your IdP.
2. Set the redirect URI to `https://<your-domain>/auth/oidc/callback`.
3. Copy the client ID and secret.
4. Set the environment variables and start (or restart) the server.
5. The **Sign in with SSO** button will appear on the login page automatically.

### Just-in-time provisioning

When a user signs in via SSO for the first time, a new CableTrayRoute account is created automatically:
- Username is derived from the `email` claim's local part (e.g. `alice.smith` from `alice.smith@company.com`), sanitized to `[a-zA-Z0-9_-]`.
- A numeric suffix is appended if the derived username is already taken.
- The initial role is `reviewer`. Promote to `engineer` or `admin` via the Admin panel. Local sign-up, when re-enabled with `ALLOW_LOCAL_SIGNUP=true` beside SSO, gives the same `reviewer` role.

On subsequent logins, the existing account is reused (matched by the OIDC `sub` claim). A sign-in for which the provider's userinfo reply has no `sub` is refused, because nothing would tell that user from another. Older versions put all such users into one account; the server names such an account in a warning at startup, and nobody can sign in to it any more, so review its projects.

### OIDC routes

| Method | Path | Description |
|---|---|---|
| `GET` | `/auth/oidc/login` | Initiates the authorization code flow; redirects to IdP |
| `GET` | `/auth/oidc/callback` | Receives the code from IdP; provisions user; sets the session cookie; redirects to `/oidc-relay.html`, which reads `GET /session` |
| `POST` | `/auth/oidc/logout` | Revokes the server-side session (requires auth + CSRF) |

All three routes are rate-limited to 20 requests per window (same window as other auth endpoints).

## Collaboration protocol input handling

Collaboration rooms use the authenticated account and project name together,
matching private project storage. Tabs signed into the same account can exchange
updates; matching project names in different accounts remain isolated. The server
uses the authenticated username in presence and patch messages. A username supplied
by a client cannot select another account's room or impersonate another user.
Only engineer and admin roles may publish patches. Sessions and roles are checked
again for incoming messages and outgoing broadcasts, so logout, session expiry,
and role changes apply to existing connections. Cross-account editing requires an
explicit project-sharing grant model and is not enabled by a matching name.

The collaboration server accepts JSON message objects with a string `type`.
Malformed JSON and invalid message envelopes receive an error response without
changing room membership. A `join` requires a string `projectId` of at most 200
characters and an optional string `username`; omitted or empty usernames display
as `Anonymous`, and displayed usernames retain the 100-character limit. Invalid
join fields are rejected before leaving the current room. Unexpected message
handler failures close the affected connection rather than escaping into the
shared server process. A frame may be as large as a saved project may be
(`MAX_PROJECT_BYTES`, 10 MB by default, plus 64 KB). Larger ones are refused: the
WebSocket server's `maxPayload` closes the connection while the frame is still
being read, so an oversized frame is never buffered whole. The browser client
learns the limit from `sync`, does not send a larger save, and says that it was
saved but not shared live. A client that does not read its messages is
disconnected once four times that amount is waiting for it.
`attachCollaborationServer` throws when it is given no `validateUpgrade`.

Each `patch` is a whole-project snapshot. A patch that carries `baseSeq` is
relayed only when `baseSeq` equals the room's current sequence; otherwise the
sender receives `{ type: 'conflict', projectId, seq, baseSeq }` and nothing is
relayed, so two saves made from the same sequence cannot each replace the other
on the other user's screen. A non-integer `baseSeq` is an error. Patches without
`baseSeq` (older clients) are relayed as before. The browser client sends one
save at a time (later saves wait for the `ack` and only the newest is sent), and
when another user's save arrives while its own is unacknowledged it applies
neither: the user chooses **Keep mine** (share their version on the new
sequence) or **Use theirs**. A received snapshot keeps the receiving user on
their own scenario; every scenario's data is still updated from the sender.

`sync` answers each `join` with `{ seq, epoch, lastPatchId, maxMessageBytes }`.
`epoch` names one run of the room; the server keeps it and `seq` for an hour after
the last member leaves. A client that lost its connection compares both with what
it last saw. If nothing was missed, it shares the newest save made while it was
disconnected. If others saved meanwhile, it says so, and its next save asks before
it replaces theirs. `patchId` and `lastPatchId` let a client recognize its own save
when only the `ack` was lost.

---

## API endpoints

### `GET /api/v1/admin/users`

Requires: `admin` role.

Returns the list of all users with their role, email, auth type, creation date, and last-login date.

```json
{
  "users": [
    {
      "username": "alice",
      "role": "engineer",
      "email": "alice@example.com",
      "createdAt": "2026-05-01T10:00:00.000Z",
      "lastLogin": "2026-05-06T08:30:00.000Z",
      "oidc": false
    }
  ]
}
```

### `PATCH /api/v1/admin/users/:username/role`

Requires: `admin` role + CSRF token.

Body: `{ "role": "engineer" }` — valid values: `read-only`, `reviewer`, `engineer`, `admin`.

Returns: `{ "username": "alice", "role": "engineer" }`

### `GET /api/v1/admin/audit-log`

Requires: `admin` role.

Query parameters:

| Parameter | Description |
|---|---|
| `actor` | Filter by username |
| `action` | Filter by action type |
| `entityType` | Filter by entity type |
| `after` | Unix timestamp ms — return entries after this time |
| `before` | Unix timestamp ms — return entries before this time |
| `limit` | Max entries to return (default 200, max 500) |

Returns: `{ "entries": [...], "total": <count> }`
