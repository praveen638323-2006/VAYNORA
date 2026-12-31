import { useEffect, useState } from "react";
import API from "../../api";

const avatarBlobCache = new Map();

function Avatar({ name, src, size = 40, className = "" }) {
  const initial = (name || "U").trim().charAt(0).toUpperCase();
  const isProtectedApiAvatar =
    typeof src === "string" && src.startsWith("/api/");
  const [resolvedSrc, setResolvedSrc] = useState(() => {
    if (!src) return null;
    if (isProtectedApiAvatar) return avatarBlobCache.get(src) || null;
    return src;
  });

  useEffect(() => {
    if (!src) return undefined;
    if (!isProtectedApiAvatar) return undefined;

    const cached = avatarBlobCache.get(src);
    if (cached) return undefined;

    let active = true;
    const apiPath = src.replace(/^\/api/, "");
    API.get(apiPath, { responseType: "blob" })
      .then((res) => {
        if (!active || !res?.data) return;
        const objectUrl = URL.createObjectURL(res.data);
        avatarBlobCache.set(src, objectUrl);
        setResolvedSrc(objectUrl);
      })
      .catch(() => {
        if (active) setResolvedSrc(null);
      });

    return () => {
      active = false;
    };
  }, [src, isProtectedApiAvatar]);

  const effectiveSrc = !src
    ? null
    : isProtectedApiAvatar
      ? avatarBlobCache.get(src) || resolvedSrc
      : src;

  return (
    <div
      className={`vn-avatar ${className}`.trim()}
      style={{
        width: `${size}px`,
        height: `${size}px`,
        fontSize: `${Math.max(12, Math.round(size * 0.38))}px`,
      }}
      aria-hidden={effectiveSrc ? undefined : "true"}
    >
      {effectiveSrc ? (
        <img
          src={effectiveSrc}
          alt={name || "User avatar"}
          loading="lazy"
          decoding="async"
          onError={() => setResolvedSrc(null)}
        />
      ) : (
        initial
      )}
    </div>
  );
}

export default Avatar;
