function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="vn-empty-state">
      {Icon && (
        <div className="vn-empty-icon" aria-hidden="true">
          <Icon size={22} />
        </div>
      )}
      {title && <h3>{title}</h3>}
      {description && <p>{description}</p>}
      {action && <div style={{ marginTop: "6px" }}>{action}</div>}
    </div>
  );
}

export default EmptyState;
