export function SkeletonLine({ width = "100%", height = 14 }) {
  return (
    <div
      className="vn-skeleton"
      style={{ width, height: `${height}px` }}
      aria-hidden="true"
    />
  );
}

export function SkeletonList({ rows = 5 }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px", padding: "8px 0" }}>
      {Array.from({ length: rows }).map((_, index) => (
        <div
          key={index}
          style={{ display: "flex", alignItems: "center", gap: "12px", padding: "6px 8px" }}
        >
          <div className="vn-skeleton" style={{ width: "42px", height: "42px", borderRadius: "12px", flexShrink: 0 }} />
          <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: "8px" }}>
            <SkeletonLine width="62%" height={13} />
            <SkeletonLine width="40%" height={11} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function SkeletonMessages() {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px", padding: "12px 0" }}>
      <div style={{ alignSelf: "flex-start", width: "58%" }}>
        <SkeletonLine width="100%" height={52} />
      </div>
      <div style={{ alignSelf: "flex-end", width: "48%" }}>
        <SkeletonLine width="100%" height={44} />
      </div>
      <div style={{ alignSelf: "flex-start", width: "66%" }}>
        <SkeletonLine width="100%" height={58} />
      </div>
    </div>
  );
}
