# SSO (OpenID Connect): emergency exit

Settings: [configuration.md](../configuration/sso.md#openid-connect-single-sign-on-auth); setup guide and troubleshooting:
[sso-oidc.md](../sso-oidc.md). Three commands run on the host,
with the core bundle, as the service account (with `sudo` they switch to it; with one account per
service, they need `sudo` and run as the console's account):

| Command | Role |
|---|---|
| `./elpis auth status` | Public address, local password mode, whether the secure connection (https) holds as of the next start of the services, number of active administrators with a local password, and for each provider: id, type, switched on, active (`no (not working)` when switched on but not active), tested |
| `./elpis auth off` | Switches off every provider, reopens the local password to every account (`auth.local.mode` back to `all`), cuts the sessions of every account attached to a provider recorded in the database, whatever the file says (run it again if the database was unreachable), and writes `auth.cli.off` to the security journal. Nothing else in `config.json` changes; no restart is needed |
| `./elpis auth reactivate <account>` | Lifts the suspension of an account through the same function as the console (sessions opened during the suspension stay refused) and writes `auth.cli.reactivate` to the security journal, a failed attempt (unknown account, account not suspended) included. The way back in when every administrator is suspended |

The provider test (console) warns when a target address is one of this machine's own: that is allowed (an identity provider installed on the same host is legitimate), but the address is then not that of a separate server.

At least one active administrator with a local password must always remain: suspending, deleting
or demoting the last one, switching the local mode to `admins` or switching a provider on is
refused otherwise. An account created by a provider has no local password (it cannot sign in or
change one with a password), so keep an administrator that has one.
