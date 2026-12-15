function Button({
  variant = "primary",
  size = "md",
  type = "button",
  className = "",
  children,
  ...props
}) {
  return (
    <button
      type={type}
      className={`vn-btn vn-btn-${variant} vn-btn-${size} ${className}`.trim()}
      {...props}
    >
      {children}
    </button>
  );
}

export default Button;
