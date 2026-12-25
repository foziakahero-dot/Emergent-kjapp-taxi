# CI workflow hardening (P2) — manual apply required

The Muse GitHub App integration cannot modify `.github/workflows/*`
(GitHub returns `403 Resource not accessible by integration` — the App lacks
the `workflows` permission). The exact intended changes are in
`docs/p2-workflow-hardening.patch` next to this file. Apply with:

```bash
git apply docs/p2-workflow-hardening.patch
git add .github/workflows && git commit -m "P2: SHA-pin actions, permissions blocks"
```

Changes: SHA-pin `actions/checkout` (v4.4.0), `actions/setup-node` (v4.4.0),
`actions/setup-python` (v5.6.0), `actions/upload-artifact` (v4.6.2) — SHAs
verified via `git ls-remote` against the actions/* repos — and add
`permissions: contents: read` to `admin-web-check.yml`, `fleet-web-check.yml`
and `ios-build.yml` (all other workflows already had permissions blocks).
All 13 workflow files parse as valid YAML; none of this explains issue #1
(see PR description).
