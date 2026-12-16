from types import SimpleNamespace
from unittest import IsolatedAsyncioTestCase
from unittest.mock import AsyncMock
from bson import ObjectId
from pymongo.errors import ConnectionFailure
from support_answers import create_case
from support_review import routing_fields


class PersonalReviewTests(IsolatedAsyncioTestCase):
    def setUp(self):
        self.uid = str(ObjectId())
        self.db = SimpleNamespace(
            snar_assist_settings=SimpleNamespace(find_one=AsyncMock(return_value={"follow_up_id": self.uid})),
            users=SimpleNamespace(find_one=AsyncMock(return_value={"_id": ObjectId(self.uid)})))
        self.tickets = SimpleNamespace(database=self.db, update_one=AsyncMock())

    async def test_both_apps_assign_and_mask_on_insert_only(self):
        for role in ("customer", "driver"):
            args = (self.tickets, {"id": role, "role": role}, "chat", "Kontakt abc@example.com om saken")
            first = await create_case(*args, topic="review")
            self.assertEqual(first, await create_case(*args, topic="review"))
            update = self.tickets.update_one.await_args.args[1]
            self.assertEqual(list(update), ["$setOnInsert"])
            ticket = update["$setOnInsert"]
            self.assertEqual(ticket["assignee_id"], self.uid)
            self.assertEqual(ticket["priority"], "høy")
            self.assertEqual(ticket["source"], role + "_app")
            self.assertNotIn("abc@example.com", ticket["body"])
        query = self.db.users.find_one.await_args.args[0]
        self.assertEqual(query["disabled"], {"$ne": True})
        self.assertEqual(query["$or"][1]["role"], "admin")

    async def test_shared_inbox_on_missing_or_invalid_assignment(self):
        self.db.users.find_one.return_value = None
        self.assertNotIn("assignee_id", await routing_fields(self.db, "complaint"))
        self.db.snar_assist_settings.find_one.return_value = {"follow_up_id": "bad"}
        self.assertNotIn("assignee_id", await routing_fields(self.db, "review"))
        self.db.snar_assist_settings.find_one.side_effect = ConnectionFailure()
        self.assertTrue((await routing_fields(self.db, "review"))["personal_review"])

    async def test_urgent_intake_is_never_delayed_by_review_lookup(self):
        await create_case(self.tickets, {"id": "d", "role": "driver"}, "s",
                          "critical issue", urgent=True, topic="review")
        self.db.snar_assist_settings.find_one.assert_not_awaited()
        ticket = self.tickets.update_one.await_args.args[1]["$setOnInsert"]
        self.assertEqual(ticket["priority"], "kritisk")
        self.assertEqual(ticket["category"], "safety")
