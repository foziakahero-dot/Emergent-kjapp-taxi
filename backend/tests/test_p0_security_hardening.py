"""P0 security hardening regressions (fail-closed config, CSRF, must-reset,
mandatory 2FA roles, coarsened nearby positions).

These are unit tests: no live MongoDB or network required.
"""

import os
import sys
from pathlib import Path

import pytest
from starlette.requests import Request

os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:27017")
os.environ.setdefault("DB_NAME", "kjapp_test")
os.environ.setdefault("JWT_SECRET", "unit-test-secret-that-is-long-enough-for-hs256")
os.environ.setdefault("APP_ENV", "development")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import server  # noqa: E402


# ---- K1: fail-closed environment / CORS ----

@pytest.mark.parametrize("raw", [None, "", "  ", "prod", "productionn", "live", "beta"])
def test_unknown_or_missing_app_env_fails_closed(raw):
    with pytest.raises(RuntimeError, match="APP_ENV"):
        server.validate_app_env(raw)


@pytest.mark.parametrize("raw,expected", [
    ("development", "development"),
    (" TEST ", "test"),
    ("qa", "qa"),
    ("staging", "staging"),
    ("Production", "production"),
])
def test_known_app_env_is_accepted(raw, expected):
    assert server.validate_app_env(raw) == expected


@pytest.mark.parametrize("env", ["development", "test", "local", "staging", "production"])
def test_cors_never_wildcard(env):
    assert "*" not in server.compute_cors_origins(env, "")
    assert "*" not in server.compute_cors_origins(env, "*")


def test_demo_data_requires_explicit_dev_flag():
    assert server.demo_data_enabled("development", None) is False
    assert server.demo_data_enabled("development", "true") is True
    assert server.demo_data_enabled("staging", "true") is False
    assert server.demo_data_enabled("qa", "true") is False
    assert server.demo_data_enabled("production", "true") is False


# ---- K5: Bearer-only auth (no cookie CSRF surface) ----

def _request(headers=None, cookies=None):
    return Request({
        "type": "http",
        "method": "POST",
        "path": "/api/admin/refunds",
        "headers": headers or [],
        "cookies": cookies or {},
    })


def test_cookie_alone_does_not_authenticate():
    request = _request(cookies={"access_token": "cookie-token"})
    assert server._auth_token_from_request(request) is None


def test_bearer_token_is_accepted():
    request = _request(headers=[(b"authorization", b"Bearer abc")],
                       cookies={"access_token": "cookie-token"})
    assert server._auth_token_from_request(request) == "abc"


def test_set_auth_cookie_is_noop():
    from fastapi import Response
    response = Response()
    assert server.set_auth_cookie(response, "token") is None
    assert "set-cookie" not in response.headers


# ---- K4: mandatory 2FA roles + must_reset_password gate ----

@pytest.mark.parametrize("role", ["admin", "superadmin", "fleet_owner"])
def test_privileged_roles_require_2fa(role):
    assert server._twofa_required_role(role) is True
    with pytest.raises(Exception) as exc:
        server._enforce_admin_2fa({"role": role, "totp_enabled": False})
    assert exc.value.status_code == 403
    assert server._enforce_admin_2fa({"role": role, "totp_enabled": True})["role"] == role


@pytest.mark.parametrize("role", ["user", "customer", "driver"])
def test_non_privileged_roles_do_not_require_2fa(role):
    assert server._twofa_required_role(role) is False


@pytest.mark.parametrize("path", [
    "/api/auth/me",
    "/api/auth/change-password",
    "/api/auth/logout",
    "/api/auth/2fa/status",
    "/api/auth/2fa/setup",
    "/api/auth/2fa/enable",
])
def test_must_reset_allows_recovery_paths(path):
    assert server._must_reset_allows(path) is True


@pytest.mark.parametrize("path", [
    "/api/admin/fleets",
    "/api/fleet/me",
    "/api/trips",
    "/api/auth/2fa/disable",
])
def test_must_reset_blocks_everything_else(path):
    assert server._must_reset_allows(path) is False


# ---- K3: coarsened pre-booking driver positions ----

def test_coarsen_coordinate_rounds_to_grid():
    assert server._coarsen_coordinate(59.9139123) == 59.914
    assert server._coarsen_coordinate(10.7522123) == 10.752
    # Exact position must not survive rounding.
    assert server._coarsen_coordinate(59.9139123) != 59.9139123
