# Native profile and JWKS cutover (candidate)

The Python implementations are removed from the source branch. The live
services are not modified by this PR. The release artifact contains
`finance-profile-server` and `finance-refresh-jwks`.

Before authorized deployment, inspect the existing systemd units/timers and
nginx upstreams without changing them. Stage binaries at the approved
release path, preserving service users, private directories, write/read
permissions, restart and rollback configuration. For profile, retain
`NV_PROFILE_DIR`, loopback port 18192, fixed oauth2-proxy/Keycloak upstreams,
and existing Nginx routes. For JWKS, retain the issuer TLS verification and
atomic target /var/lib/namviet-finance-jwks/jwks.json.

Verify actual authenticated profile, avatar, origin denial, password/profile
action PKCE, session cookies, no redirect following to untrusted endpoints,
signing-key-only JWKS rotation, and rollback. Do not run both services on the
same port, do not install unqualified binaries, do not build on VPS1.
