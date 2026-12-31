from sqlalchemy import and_, or_

from models import BlockedUser, ConversationMember


def get_block_status(viewer_id, other_user_id):
    """Return directional block status between viewer and another user."""
    if not viewer_id or not other_user_id or int(viewer_id) == int(other_user_id):
        return {
            "blocked_by_me": False,
            "blocked_me": False,
            "is_blocked": False,
        }

    rows = BlockedUser.query.filter(
        or_(
            and_(
                BlockedUser.blocker_id == int(viewer_id),
                BlockedUser.blocked_id == int(other_user_id),
            ),
            and_(
                BlockedUser.blocker_id == int(other_user_id),
                BlockedUser.blocked_id == int(viewer_id),
            ),
        )
    ).all()

    blocked_by_me = any(r.blocker_id == int(viewer_id) for r in rows)
    blocked_me = any(r.blocker_id == int(other_user_id) for r in rows)
    return {
        "blocked_by_me": blocked_by_me,
        "blocked_me": blocked_me,
        "is_blocked": blocked_by_me or blocked_me,
    }


def is_blocked_between(user_a_id, user_b_id):
    """Return True if either user has blocked the other."""
    return get_block_status(user_a_id, user_b_id)["is_blocked"]


def get_personal_chat_other_user_id(conversation_id, user_id):
    """Return the other participant's user_id for a personal conversation."""
    other = (
        ConversationMember.query.filter(
            ConversationMember.conversation_id == int(conversation_id),
            ConversationMember.user_id != int(user_id),
        )
        .first()
    )
    return other.user_id if other else None


def check_personal_conversation_block(conversation, sender_id):
    """
    Check whether a personal conversation is blocked for sender_id.
    Returns (is_blocked: bool, reason: str).
    Group conversations are not blocked at the conversation level.
    """
    if not conversation or conversation.conversation_type != "personal":
        return False, ""
    other_id = get_personal_chat_other_user_id(conversation.id, sender_id)
    if not other_id:
        return False, ""
    status = get_block_status(sender_id, other_id)
    if status["blocked_by_me"]:
        return True, "You have blocked this contact. Unblock them to continue."
    if status["blocked_me"]:
        return True, "You cannot message or call this user because you are blocked."
    return False, ""
