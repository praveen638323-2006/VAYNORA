"""
Pure, deterministic, timezone- & business-hours-aware SLA calculation engine.
"""
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def _as_utc(dt):
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _get_tz(tz_name):
    try:
        return ZoneInfo(str(tz_name or "UTC"))
    except (ZoneInfoNotFoundError, ValueError, KeyError):
        return timezone.utc


def _parse_business_days(raw_days):
    out = set()
    for part in str(raw_days or "0,1,2,3,4").split(","):
        part = part.strip()
        if part.isdigit():
            val = int(part)
            if 0 <= val <= 6:
                out.add(val)
    return out or {0, 1, 2, 3, 4}


def _parse_holidays(raw_csv):
    return {
        item.strip()
        for item in str(raw_csv or "").split(",")
        if item.strip()
    }


def compute_business_minutes(
    start_dt,
    end_dt,
    *,
    business_hours_enabled=True,
    business_start_hour=9,
    business_end_hour=18,
    business_days="0,1,2,3,4",
    holidays_csv="",
    tz_name="UTC",
):
    """
    Calculate elapsed minutes between start_dt and end_dt.
    When business_hours_enabled is True, excludes weekends, non-business hours,
    and dates listed in holidays_csv (YYYY-MM-DD in tz_name).
    """
    s_utc = _as_utc(start_dt)
    e_utc = _as_utc(end_dt)
    if not s_utc or not e_utc or e_utc <= s_utc:
        return 0.0

    if not business_hours_enabled:
        return round((e_utc - s_utc).total_seconds() / 60.0, 2)

    tz = _get_tz(tz_name)
    allowed_days = _parse_business_days(business_days)
    holidays = _parse_holidays(holidays_csv)
    start_hr = max(0, min(23, int(business_start_hour)))
    end_hr = max(start_hr + 1, min(24, int(business_end_hour)))

    cur = s_utc.astimezone(tz)
    end = e_utc.astimezone(tz)
    total_seconds = 0.0

    # Iterate day-by-day in workspace timezone (exact O(days), deterministic)
    day_cursor = cur.date()
    end_date = end.date()
    while day_cursor <= end_date:
        iso_day = day_cursor.isoformat()
        if day_cursor.weekday() in allowed_days and iso_day not in holidays:
            win_start = datetime(
                day_cursor.year, day_cursor.month, day_cursor.day, start_hr, 0, tzinfo=tz
            )
            if end_hr == 24:
                next_day = day_cursor + timedelta(days=1)
                win_end = datetime(next_day.year, next_day.month, next_day.day, 0, 0, tzinfo=tz)
            else:
                win_end = datetime(
                    day_cursor.year, day_cursor.month, day_cursor.day, end_hr, 0, tzinfo=tz
                )
            overlap_start = max(cur, win_start)
            overlap_end = min(end, win_end)
            if overlap_end > overlap_start:
                total_seconds += (overlap_end - overlap_start).total_seconds()
        day_cursor += timedelta(days=1)

    return round(total_seconds / 60.0, 2)


def _status_for(elapsed_min, target_min, completed):
    if target_min <= 0:
        return "met"
    if elapsed_min > target_min:
        return "overdue"
    if not completed and elapsed_min >= target_min * 0.8:
        return "warning"
    return "met"


def evaluate_conversation_sla(created_at, first_response_at, resolved_at, policy_dict=None, now=None):
    """Evaluate FRT & Resolution SLA status for a single conversation."""
    now_utc = _as_utc(now or datetime.now(timezone.utc))
    p = policy_dict or {}
    frt_target = int(p.get("first_response_minutes", 60))
    res_target = int(p.get("resolution_minutes", 1440))

    kwargs = {
        "business_hours_enabled": bool(p.get("business_hours_enabled", True)),
        "business_start_hour": int(p.get("business_start_hour", 9)),
        "business_end_hour": int(p.get("business_end_hour", 18)),
        "business_days": p.get("business_days", "0,1,2,3,4"),
        "holidays_csv": p.get("holidays_csv", ""),
        "tz_name": p.get("timezone", "UTC"),
    }

    frt_end = _as_utc(first_response_at) or now_utc
    res_end = _as_utc(resolved_at) or now_utc

    frt_elapsed = compute_business_minutes(created_at, frt_end, **kwargs)
    res_elapsed = compute_business_minutes(created_at, res_end, **kwargs)

    frt_status = _status_for(frt_elapsed, frt_target, first_response_at is not None)
    res_status = _status_for(res_elapsed, res_target, resolved_at is not None)

    is_overdue = frt_status == "overdue" or res_status == "overdue"
    is_warning = not is_overdue and (frt_status == "warning" or res_status == "warning")
    return {
        "frt_elapsed_minutes": frt_elapsed,
        "frt_target_minutes": frt_target,
        "frt_status": frt_status,
        "resolution_elapsed_minutes": res_elapsed,
        "resolution_target_minutes": res_target,
        "resolution_status": res_status,
        "is_overdue": is_overdue,
        "is_warning": is_warning,
    }
