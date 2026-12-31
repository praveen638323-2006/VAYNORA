import threading
from datetime import datetime, timezone

_calls_lock = threading.RLock()
_active_calls_by_id = {}
_user_active_call = {}


def clear_all_calls():
    with _calls_lock:
        _active_calls_by_id.clear()
        _user_active_call.clear()


def get_call(call_id):
    with _calls_lock:
        entry = _active_calls_by_id.get(str(call_id))
        return dict(entry) if entry else None


def start_call_session(call_id, conversation_id, caller_id, callee_id, call_type):
    cid = str(call_id)
    with _calls_lock:
        if cid in _active_calls_by_id:
            return None, "Duplicate call session."
        if caller_id in _user_active_call:
            return None, "You are already in an active call."
        if callee_id in _user_active_call:
            return None, "User is currently busy on another call."

        entry = {
            "call_id": cid,
            "conversation_id": int(conversation_id),
            "caller_id": int(caller_id),
            "callee_id": int(callee_id),
            "call_type": "video" if call_type == "video" else "audio",
            "status": "ringing",
            "started_at": datetime.now(timezone.utc).isoformat(),
            "answered_at": None,
        }
        _active_calls_by_id[cid] = entry
        _user_active_call[int(caller_id)] = cid
        _user_active_call[int(callee_id)] = cid
        return dict(entry), None


def mark_call_answered(call_id, user_id):
    cid = str(call_id)
    with _calls_lock:
        entry = _active_calls_by_id.get(cid)
        if not entry:
            return None, "Call session not found."
        if int(entry["callee_id"]) != int(user_id):
            return None, "Only the recipient can answer this call."
        entry["status"] = "connected"
        entry["answered_at"] = datetime.now(timezone.utc).isoformat()
        return dict(entry), None


def end_call_session(call_id, user_id):
    cid = str(call_id)
    with _calls_lock:
        entry = _active_calls_by_id.get(cid)
        if not entry:
            return None, "Call session not found."
        if int(user_id) not in (int(entry["caller_id"]), int(entry["callee_id"])):
            return None, "Not authorized for this call session."
        _active_calls_by_id.pop(cid, None)
        _user_active_call.pop(int(entry["caller_id"]), None)
        _user_active_call.pop(int(entry["callee_id"]), None)
        return dict(entry), None


def cleanup_calls_for_user(user_id):
    uid = int(user_id)
    ended = []
    with _calls_lock:
        cid = _user_active_call.get(uid)
        if not cid:
            return ended
        entry = _active_calls_by_id.pop(cid, None)
        if entry:
            _user_active_call.pop(int(entry["caller_id"]), None)
            _user_active_call.pop(int(entry["callee_id"]), None)
            ended.append(dict(entry))
        else:
            _user_active_call.pop(uid, None)
    return ended
