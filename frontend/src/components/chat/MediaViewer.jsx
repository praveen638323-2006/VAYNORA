import { useEffect } from "react";
import { X, Download, Forward, Reply, Star, Trash2, ChevronLeft, ChevronRight } from "lucide-react";
import "./MediaViewer.css";

export default function MediaViewer({ item, url, onClose, onDownload, onForward, onReply, onSave, onDelete, onPrevious, onNext, hasPrevious=false, hasNext=false }) {
  useEffect(() => {
    const key = (e) => { if (e.key === "Escape") onClose?.(); if (e.key === "ArrowLeft") onPrevious?.(); if (e.key === "ArrowRight") onNext?.(); };
    window.addEventListener("keydown", key); document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", key); document.body.style.overflow = ""; };
  }, [onClose, onPrevious, onNext]);
  const mime = item?.attachment?.mime_type || "";
  const video = mime.startsWith("video/") || item?.message_type === "video";
  const name = item?.attachment?.name || (video ? "Video" : "Image");
  return <div className="vn-media-viewer" role="dialog" aria-modal="true" aria-label="Media viewer" onMouseDown={(e)=>{if(e.target===e.currentTarget)onClose?.();}}>
    <header className="vn-media-toolbar"><div className="vn-media-file-title"><strong>{name}</strong><small>{item?.sender_name || "Shared media"} · {item?.created_at ? new Date(item.created_at).toLocaleString() : ""}</small></div><div className="vn-media-actions">
      <button title="Reply" onClick={()=>{onReply?.(item);onClose?.();}}><Reply/></button><button title="Forward" onClick={()=>{onForward?.(item);onClose?.();}}><Forward/></button><button title="Star" onClick={()=>onSave?.(item)}><Star/></button><button title="Download" onClick={()=>onDownload?.(item)}><Download/></button><button title="Delete" className="danger" onClick={()=>{onDelete?.(item);onClose?.();}}><Trash2/></button><button title="Close" onClick={onClose}><X/></button>
    </div></header>
    <button className="vn-media-nav prev" disabled={!hasPrevious} onClick={onPrevious} aria-label="Previous media"><ChevronLeft/></button>
    <div className="vn-media-stage">{url ? (video ? <video src={url} controls autoPlay playsInline /> : <img src={url} alt={name}/>) : <div className="vn-media-loading">Loading media…</div>}</div>
    <button className="vn-media-nav next" disabled={!hasNext} onClick={onNext} aria-label="Next media"><ChevronRight/></button>
    {item?.content && <div className="vn-media-caption">{item.content}</div>}
  </div>;
}
