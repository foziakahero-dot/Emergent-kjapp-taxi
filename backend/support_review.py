"""Route requests to the configured follow-up staff member, never an app-supplied ID."""
import logging

from bson import ObjectId
from pymongo.errors import PyMongoError


async def routing_fields(db, topic):
    # Always keep a visible case in the shared inbox, even without a designated owner.
    fields = {"personal_review": True}
    if topic == "review":
        fields["priority"] = "høy"
    try:
        settings = await db.snar_assist_settings.find_one({"_id": "on_call"}) or {}
        uid = settings.get("follow_up_id")
        if not isinstance(uid, str) or not ObjectId.is_valid(uid):
            return fields
        staff = await db.users.find_one({
            "_id": ObjectId(uid), "active": {"$ne": False}, "disabled": {"$ne": True},
            "deleted_at": None,
            "$or": [{"role": "superadmin"}, {"role": "admin", "permissions": {"$in": ["support", None]}}],
        }, {"_id": 1})
        if staff:
            fields["assignee_id"] = uid
    except PyMongoError as exc:
        logging.warning("Support review assignment unavailable (%s)", type(exc).__name__)
    return fields
