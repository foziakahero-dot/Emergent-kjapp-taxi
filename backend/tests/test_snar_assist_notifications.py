import os
from datetime import timedelta
from types import SimpleNamespace
from unittest import IsolatedAsyncioTestCase
from unittest.mock import AsyncMock, patch

from bson import ObjectId

import snar_assist


class AsyncRows(list):
    def sort(self, *_):
        return self

    def limit(self, *_):
        return self

    async def __aiter__(self):
        for row in self:
            yield row


class AssistNotificationsTests(IsolatedAsyncioTestCase):
    async def test_qa_uses_test_aliases_even_with_live_flag_and_real_recipient_config(self):
        outbox = AsyncMock()
        with patch.dict(os.environ, {"APP_ENV": "qa", "QA_SNAR_ASSIST_SMS_DRY_RUN": "true",
                                     "SNAR_ASSIST_LIVE_DELIVERY": "true"}, clear=True):
            db = SimpleNamespace(snar_assist_outbox=outbox)
            await snar_assist.enqueue(db, "case-1", "email", "configured-account", "SNAR", "Generic")
            await snar_assist.trip_sms(db, "driver_at_pickup", "arrival-1", "passenger")
            await snar_assist.trip_sms(db, "driver_at_pickup", "arrival-1", "passenger")
        items = outbox.update_one.await_args_list
        self.assertEqual(items[0].args[1]["$setOnInsert"]["recipient"], "qa-test-email")
        self.assertEqual(items[1].args[1]["$setOnInsert"]["user_id"], "qa-test-sms")
        self.assertEqual(items[1].args[0], items[2].args[0])
        self.assertTrue(all(item.args[1]["$setOnInsert"]["status"] == "dry_run" for item in items))

    async def test_disabled_mode_cannot_write_or_send(self):
        outbox = AsyncMock()
        with patch.dict(os.environ, {"APP_ENV": "production", "QA_SNAR_ASSIST_SMS_DRY_RUN": "true"}, clear=True):
            db = SimpleNamespace(snar_assist_outbox=outbox)
            await snar_assist.enqueue(db, "case-1", "push", "customer", "SNAR", "Generic")
            await snar_assist.trip_sms(db, "driver_at_pickup", "arrival-1", "customer")
            push = AsyncMock()
            await snar_assist.reconcile(db, push)
        push.assert_not_awaited()
        outbox.update_one.assert_not_awaited()

    async def test_escalation_uses_backup_for_unacknowledged_critical_case(self):
        ticket = {"_id": ObjectId(), "priority": "kritisk", "status": "open",
                  "assist_critical_at": (snar_assist.now() - timedelta(minutes=6)).isoformat()}
        candidates = []
        def find(query):
            candidates.append(query)
            return AsyncRows([ticket] if "escalated_at" in query else [])
        tickets = SimpleNamespace(find=find, update_one=AsyncMock())
        outbox = AsyncMock()
        settings = SimpleNamespace(find_one=AsyncMock(return_value={"backup_id": "backup"}))
        db = SimpleNamespace(support_tickets=tickets, snar_assist_outbox=outbox, snar_assist_settings=settings)
        push = AsyncMock()
        with patch.dict(os.environ, {"APP_ENV": "qa", "QA_SNAR_ASSIST_SMS_DRY_RUN": "true"}, clear=True):
            await snar_assist.reconcile(db, push)
        push.assert_not_awaited()
        self.assertIsNone(candidates[-1]["acknowledged_at"])
        self.assertEqual({entry.args[1]["$setOnInsert"]["channel"] for entry in outbox.update_one.await_args_list},
                         {"sms", "push"})
        self.assertIsNone(tickets.update_one.await_args.args[0]["acknowledged_at"])

    async def test_ambiguous_live_failure_is_logged_without_resubmission(self):
        recipient = ObjectId()
        job = {"_id": "stable-sms-id", "recipient": str(recipient), "channel": "sms",
               "body": "Generic text", "ticket_id": None}
        outbox = SimpleNamespace(update_many=AsyncMock(), update_one=AsyncMock(),
                                 find_one_and_update=AsyncMock(side_effect=[job, None]))
        db = SimpleNamespace(support_tickets=SimpleNamespace(find=lambda _: AsyncRows()),
                             snar_assist_outbox=outbox, users=SimpleNamespace(find_one=AsyncMock(return_value={"_id": recipient})))
        with patch.dict(os.environ, {"APP_ENV": "production", "SNAR_ASSIST_LIVE_DELIVERY": "true"}, clear=True), \
                patch.object(snar_assist, "send_sms", AsyncMock(side_effect=TimeoutError)) as sms:
            await snar_assist.reconcile(db, AsyncMock())
        sms.assert_awaited_once()
        self.assertEqual(outbox.update_one.await_args.args[1]["$set"]["status"], "failed_or_unknown")
