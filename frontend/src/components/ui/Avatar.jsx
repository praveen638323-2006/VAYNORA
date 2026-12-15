function Avatar({ name, src, size = 40, className = "" }) {
  const initial = (name || "U").trim().charAt(0).toUpperCase();

  return (
    <div
      className={`vn-avatar ${className}`.trim()}
      style={{
        width: `${size}px`,
        height: `${size}px`,
        fontSize: `${Math.max(12, Math.round(size * 0.38))}px`,
      }}
      aria-hidden={src ? undefined : "true"}
    >
      {src ? <img src={src} alt={name || "User avatar"} /> : initial}
    </div>
  );
}

export default Avatar;
