from datetime import datetime, timezone
from extensions import db

class Message(db.Model):
    __tablename__ = "messages"
    __table_args__ = (
        db.Index("ix_messages_conv_created_id", "conversation_id", "created_at", "id"),
        db.Index("ix_messages_encryption_status_id", "encryption_status", "id"),
        db.Index("ix_messages_reply_to", "reply_to_message_id"),
        db.Index("ix_messages_forwarded_from", "forwarded_from_message_id"),
        db.Index("ix_messages_is_pinned", "conversation_id", "is_pinned"),
        db.UniqueConstraint("conversation_id", "sender_id", "client_message_id", name="uq_messages_client_id"),
    )
    id = db.Column(db.Integer, primary_key=True)
    conversation_id = db.Column(db.Integer, db.ForeignKey("conversations.id"), nullable=False)
    sender_id = db.Column(db.Integer, db.ForeignKey("users.id"), nullable=False, index=True)
    content = db.Column(db.Text, nullable=True)
    content_ciphertext = db.Column(db.Text, nullable=True)
    content_nonce = db.Column(db.String(32), nullable=True)
    encryption_key_version = db.Column(db.String(32), nullable=True, index=True)
    encryption_status = db.Column(db.String(20), nullable=False, default="plaintext", server_default="plaintext")
    message_type = db.Column(db.String(20), nullable=False, default="text")
    client_message_id = db.Column(db.String(64), nullable=True)
    # Private attachment metadata. The physical storage key is never exposed as a public URL.
    attachment_storage_name = db.Column(db.String(160), nullable=True, unique=True)
    attachment_original_name = db.Column(db.String(255), nullable=True)
    attachment_mime_type = db.Column(db.String(127), nullable=True)
    attachment_size = db.Column(db.BigInteger, nullable=True)
    one_time_view = db.Column(db.Boolean, nullable=False, default=False, server_default=db.false())
    one_time_viewed_by = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    one_time_viewed_at = db.Column(db.DateTime(timezone=True), nullable=True)
    reply_to_message_id = db.Column(db.Integer, db.ForeignKey("messages.id", ondelete="SET NULL"), nullable=True)
    forwarded_from_message_id = db.Column(db.Integer, db.ForeignKey("messages.id", ondelete="SET NULL"), nullable=True)
    is_pinned = db.Column(db.Boolean, nullable=False, default=False, server_default=db.false())
    pinned_by = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    pinned_at = db.Column(db.DateTime(timezone=True), nullable=True)
    created_at = db.Column(db.DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)
    updated_at = db.Column(db.DateTime(timezone=True), nullable=True)
    expires_at = db.Column(db.DateTime(timezone=True), nullable=True, index=True)
    conversation = db.relationship("Conversation", back_populates="messages")
    sender = db.relationship("User", foreign_keys=[sender_id])
    pinned_by_user = db.relationship("User", foreign_keys=[pinned_by])
    one_time_viewed_by_user = db.relationship("User", foreign_keys=[one_time_viewed_by])
    reply_to = db.relationship("Message", remote_side=[id], foreign_keys=[reply_to_message_id], uselist=False)
    forwarded_from = db.relationship("Message", remote_side=[id], foreign_keys=[forwarded_from_message_id], uselist=False)
    reactions = db.relationship("MessageReaction", back_populates="message", cascade="all, delete-orphan")
    saved_entries = db.relationship("SavedMessage", back_populates="message", cascade="all, delete-orphan")

    def __repr__(self):
        return f"<Message {self.id}>"
