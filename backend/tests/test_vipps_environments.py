import os
import unittest
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import httpx
import vipps_payment as v


class VippsEnvironmentTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        env = patch.dict(os.environ, {}, clear=True)
        env.start()
        self.addCleanup(env.stop)
        for prefix, keys in [("QA", v.SECRETS), ("SNAR", v.LIVE_KEYS)]:
            os.environ.update({k: prefix + "-fake" for k in keys})
            os.environ[keys[3]] = "123456"
            os.environ[prefix + "_VIPPS_ENABLED"] = "true"
        os.environ.update(APP_ENV="production", SNAR_VIPPS_LIVE_ALLOWED="true",
                          SNAR_VIPPS_RETURN_ORIGIN="https://api.snarapp.no")

    def test_closed_by_default(self):
        self.assertTrue(v.vipps_configured())
        for key in (*v.LIVE_KEYS, "SNAR_VIPPS_RETURN_ORIGIN", "SNAR_VIPPS_LIVE_ALLOWED", "APP_ENV"):
            with patch.dict(os.environ, {key: ""}):
                self.assertFalse(v.credentials_present(), key)
        os.environ["SNAR_VIPPS_ENABLED"] = "false"
        self.assertFalse(v.vipps_configured())
        self.assertTrue(v.credentials_present())
        os.environ["APP_ENV"] = "development"
        self.assertFalse(v.credentials_present())

    async def test_record_isolation(self):
        db = AsyncMock()
        service = v.VippsReservations(db, dispatch=None, mark_paid=None, receipts=None)
        for mode, msn in [(True, "123456"), (None, "123456"), (False, "654321")]:
            db.payment_transactions.find_one.return_value = dict(test_mode=mode, merchant_serial_number=msn)
            with self.assertRaises(v.HTTPException):
                await service.record(dict(trip_id="t", user_id="u"))

    async def test_api_routing_and_reservation(self):
        ref = str(uuid4())
        client = v.VippsClient()
        real_client = httpx.AsyncClient
        for environment, host, origin, prefix in [
            ("qa", "apitest.vipps.no", "api-qa.snarapp.no", "QA"),
            ("production", "api.vipps.no", "api.snarapp.no", "SNAR"),
        ]:
            os.environ["APP_ENV"] = environment
            db = AsyncMock()
            db.payment_transactions.find_one.side_effect = [
                None, dict(test_mode=environment == "qa", merchant_serial_number="123456",
                           authorized_amount_ore=15000, trip_id=ref)]
            service = v.VippsReservations(db, dispatch=None, mark_paid=None, receipts=None, client=client)

            def reply(request):
                self.assertEqual(request.url.host, host)
                self.assertEqual(request.headers["Ocp-Apim-Subscription-Key"], prefix + "-fake")
                if request.url.path == "/accesstoken/get":
                    self.assertEqual(request.headers["client_secret"], prefix + "-fake")
                    return httpx.Response(200, json={"access_token": prefix})
                self.assertEqual(request.headers["Authorization"], "Bearer " + prefix)
                if request.method == "GET":
                    return httpx.Response(404)
                self.assertIn("https://" + origin + "/api/payments/vipps/return", request.content.decode())
                self.assertIn("Idempotency-Key", request.headers)
                return httpx.Response(200, json=dict(reference=ref, redirectUrl="https://api.vipps.no/pay"))

            with patch.object(httpx, "AsyncClient", lambda **kw: real_client(
                    transport=httpx.MockTransport(reply), **kw)):
                with self.assertRaises(v.HTTPException) as err:
                    await service.authorize(dict(trip_id=ref, user_id="user", reservation_limit_ore=15000))
                self.assertEqual(err.exception.status_code, 402)
                self.assertEqual(err.exception.detail["code"], "vipps_redirect_required")
                data = db.payment_transactions.update_one.await_args_list[0].args[1]["$setOnInsert"]
                self.assertIs(data["test_mode"], environment == "qa")
