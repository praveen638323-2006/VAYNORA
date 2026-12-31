from datetime import datetime, timezone

from extensions import db


class WorkspaceSlaPolicy(db.Model):
    """Per-workspace SLA target and business-hours configuration."""

    __tablename__ = "workspace_sla_policies"
    __table_args__ = (
        db.UniqueConstraint("workspace_id", name="uq_ws_sla_policy_workspace"),
    )

    id = db.Column(db.Integer, primary_key=True)
    workspace_id = db.Column(
        db.Integer,
        db.ForeignKey("workspaces.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    first_response_minutes = db.Column(db.Integer, nullable=False, default=60, server_default="60")
    resolution_minutes = db.Column(db.Integer, nullable=False, default=1440, server_default="1440")
    business_hours_enabled = db.Column(db.Boolean, nullable=False, default=True, server_default=db.true())
    business_start_hour = db.Column(db.Integer, nullable=False, default=9, server_default="9")
    business_end_hour = db.Column(db.Integer, nullable=False, default=18, server_default="18")
    # Comma-separated weekday integers (0=Mon .. 6=Sun)
    business_days = db.Column(db.String(32), nullable=False, default="0,1,2,3,4", server_default="0,1,2,3,4")
    # Comma-separated ISO dates YYYY-MM-DD
    holidays_csv = db.Column(db.Text, nullable=False, default="", server_default="")
    timezone = db.Column(db.String(64), nullable=False, default="UTC", server_default="UTC")
    updated_at = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    def to_dict(self):
        return {
            "workspace_id": self.workspace_id,
            "first_response_minutes": int(self.first_response_minutes),
            "resolution_minutes": int(self.resolution_minutes),
            "business_hours_enabled": bool(self.business_hours_enabled),
            "business_start_hour": int(self.business_start_hour),
            "business_end_hour": int(self.business_end_hour),
            "business_days": self.business_days or "0,1,2,3,4",
            "holidays_csv": self.holidays_csv or "",
            "timezone": self.timezone or "UTC",
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }
