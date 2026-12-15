import Modal from "./Modal";
import Button from "./Button";

function ConfirmDialog({
  open,
  title = "Confirm Action",
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = false,
  loading = false,
  onConfirm,
  onCancel,
}) {
  return (
    <Modal
      open={open}
      onClose={loading ? undefined : onCancel}
      title={title}
      titleId="vn-confirm-dialog-title"
    >
      <p
        style={{
          margin: "0 0 20px",
          fontSize: "14px",
          lineHeight: 1.55,
          color: "var(--text-secondary)",
        }}
      >
        {message}
      </p>

      <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px" }}>
        <Button
          variant="secondary"
          size="sm"
          onClick={onCancel}
          disabled={loading}
        >
          {cancelLabel}
        </Button>

        <Button
          variant={danger ? "danger" : "primary"}
          size="sm"
          onClick={onConfirm}
          disabled={loading}
        >
          {loading ? "Processing..." : confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}

export default ConfirmDialog;
