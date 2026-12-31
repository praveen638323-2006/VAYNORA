import { useCallback, useEffect, useState } from "react";
import { Activity, AlertTriangle, BarChart3, Clock, RefreshCw } from "lucide-react";
import API from "../../api";
import Button from "../ui/Button";
import { hasWorkspacePermission } from "../../utils/workspaceHelpers";

function formatMins(val) {
  if (val == null) return "—";
  if (val < 60) return `${val}m`;
  const h = Math.floor(val / 60);
  const m = Math.round(val % 60);
  return `${h}h ${m}m`;
}

export default function WorkspaceAnalyticsSection({ activeWorkspace }) {
  const workspaceId = activeWorkspace?.id;
  const canEditSla = hasWorkspacePermission(activeWorkspace, "workspace.settings.update");

  const [analytics, setAnalytics] = useState(null);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  // SLA policy form
  const [frtMin, setFrtMin] = useState(60);
  const [resMin, setResMin] = useState(1440);
  const [bhEnabled, setBhEnabled] = useState(true);
  const [startHr, setStartHr] = useState(9);
  const [endHr, setEndHr] = useState(18);
  const [holidays, setHolidays] = useState("");
  const [tz, setTz] = useState("UTC");
  const [saving, setSaving] = useState(false);

  const loadAnalytics = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    setError("");
    try {
      const params = {};
      if (startDate) params.start_date = startDate;
      if (endDate) params.end_date = endDate;
      const res = await API.get(`/workspaces/${workspaceId}/analytics`, { params });
      setAnalytics(res.data?.analytics || null);
      const p = res.data?.policy;
      if (p) {
        setFrtMin(p.first_response_minutes);
        setResMin(p.resolution_minutes);
        setBhEnabled(Boolean(p.business_hours_enabled));
        setStartHr(p.business_start_hour);
        setEndHr(p.business_end_hour);
        setHolidays(p.holidays_csv || "");
        setTz(p.timezone || "UTC");
      }
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to load workspace analytics.");
    } finally {
      setLoading(false);
    }
  }, [workspaceId, startDate, endDate]);

  useEffect(() => {
    const id = setTimeout(() => loadAnalytics(), 0);
    return () => clearTimeout(id);
  }, [loadAnalytics]);

  const handleSavePolicy = async (e) => {
    e.preventDefault();
    if (!canEditSla || saving) return;
    setSaving(true);
    setError("");
    try {
      await API.put(`/workspaces/${workspaceId}/sla-policy`, {
        first_response_minutes: Number(frtMin),
        resolution_minutes: Number(resMin),
        business_hours_enabled: bhEnabled,
        business_start_hour: Number(startHr),
        business_end_hour: Number(endHr),
        holidays_csv: holidays.trim(),
        timezone: tz.trim() || "UTC",
      });
      setToast("SLA policy saved.");
      setTimeout(() => setToast(""), 2400);
      loadAnalytics();
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to save SLA policy.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="vn-settings-section" style={{ display: "grid", gap: 14 }}>
      <div className="vn-card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div className="vn-settings-heading">
          <BarChart3 size={18} color="var(--accent-cyan)" />
          <div>
            <h2>Workspace Analytics &amp; SLA</h2>
            <p>Real database metrics — zero mock data.</p>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input type="date" aria-label="Start date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="vn-auth-input" style={{ width: "auto" }} />
          <input type="date" aria-label="End date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="vn-auth-input" style={{ width: "auto" }} />
          <Button type="button" size="sm" variant="secondary" disabled={loading} onClick={loadAnalytics}>
            <RefreshCw size={13} /> Refresh
          </Button>
        </div>
      </div>

      {error && <p role="alert" className="vn-inline-error" style={{ margin: 0 }}>{error}</p>}
      {toast && <p role="status" style={{ margin: 0, color: "#6ee7b7", fontSize: 12.5 }}>{toast}</p>}

      {analytics && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
            <div className="vn-card"><span>Total Conversations</span><strong style={{ display: "block", fontSize: 22 }}>{analytics.total_conversations}</strong></div>
            <div className="vn-card"><span>Open / Pending</span><strong style={{ display: "block", fontSize: 22 }}>{analytics.open_conversations} / {analytics.pending_conversations}</strong></div>
            <div className="vn-card"><span>Resolved</span><strong style={{ display: "block", fontSize: 22, color: "#6ee7b7" }}>{analytics.resolved_conversations}</strong></div>
            <div className="vn-card"><span style={{ display: "inline-flex", gap: 4, alignItems: "center" }}><AlertTriangle size={12} color="#f59e0b" /> Overdue</span><strong style={{ display: "block", fontSize: 22, color: analytics.overdue_conversations > 0 ? "#fca5a5" : "inherit" }}>{analytics.overdue_conversations}</strong></div>
            <div className="vn-card"><span>SLA Compliance</span><strong style={{ display: "block", fontSize: 22, color: "var(--accent-cyan)" }}>{analytics.sla_compliance_pct}%</strong></div>
            <div className="vn-card"><span style={{ display: "inline-flex", gap: 4, alignItems: "center" }}><Clock size={12} /> Avg First Response</span><strong style={{ display: "block", fontSize: 22 }}>{formatMins(analytics.avg_first_response_minutes)}</strong></div>
            <div className="vn-card"><span style={{ display: "inline-flex", gap: 4, alignItems: "center" }}><Activity size={12} /> Avg Resolution</span><strong style={{ display: "block", fontSize: 22 }}>{formatMins(analytics.avg_resolution_minutes)}</strong></div>
          </div>

          <div className="vn-card" style={{ display: "grid", gap: 10, overflowX: "auto" }}>
            <strong style={{ fontSize: 14 }}>Agent Workload &amp; Performance</strong>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border-subtle)", color: "var(--text-secondary)" }}>
                  <th style={{ padding: "8px 6px" }}>Agent</th>
                  <th style={{ padding: "8px 6px" }}>Role</th>
                  <th style={{ padding: "8px 6px" }}>Availability</th>
                  <th style={{ padding: "8px 6px" }}>Assigned</th>
                  <th style={{ padding: "8px 6px" }}>Open</th>
                  <th style={{ padding: "8px 6px" }}>Resolved</th>
                  <th style={{ padding: "8px 6px" }}>Avg Resolution</th>
                </tr>
              </thead>
              <tbody>
                {(analytics.agent_workload || []).map((ag) => (
                  <tr key={ag.user_id} style={{ borderBottom: "1px solid var(--border-subtle)" }}>
                    <td style={{ padding: "8px 6px" }}><strong>{ag.full_name}</strong></td>
                    <td style={{ padding: "8px 6px", textTransform: "capitalize" }}>{ag.role}</td>
                    <td style={{ padding: "8px 6px", textTransform: "capitalize" }}>{ag.availability_status}</td>
                    <td style={{ padding: "8px 6px" }}>{ag.assigned_count}</td>
                    <td style={{ padding: "8px 6px" }}>{ag.open_count}</td>
                    <td style={{ padding: "8px 6px" }}>{ag.resolved_count}</td>
                    <td style={{ padding: "8px 6px" }}>{formatMins(ag.avg_resolution_minutes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <form onSubmit={handleSavePolicy} className="vn-card" style={{ display: "grid", gap: 10 }}>
        <strong style={{ fontSize: 14 }}>SLA Policy Configuration</strong>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 8 }}>
          <label style={{ fontSize: 12 }}>First Response Target (min)
            <input type="number" min={1} disabled={!canEditSla} value={frtMin} onChange={(e) => setFrtMin(e.target.value)} className="vn-auth-input" />
          </label>
          <label style={{ fontSize: 12 }}>Resolution Target (min)
            <input type="number" min={1} disabled={!canEditSla} value={resMin} onChange={(e) => setResMin(e.target.value)} className="vn-auth-input" />
          </label>
          <label style={{ fontSize: 12 }}>Start Hour (0–23)
            <input type="number" min={0} max={23} disabled={!canEditSla} value={startHr} onChange={(e) => setStartHr(e.target.value)} className="vn-auth-input" />
          </label>
          <label style={{ fontSize: 12 }}>End Hour (1–24)
            <input type="number" min={1} max={24} disabled={!canEditSla} value={endHr} onChange={(e) => setEndHr(e.target.value)} className="vn-auth-input" />
          </label>
          <label style={{ fontSize: 12 }}>Timezone
            <input type="text" disabled={!canEditSla} value={tz} onChange={(e) => setTz(e.target.value)} className="vn-auth-input" placeholder="UTC or Asia/Kolkata" />
          </label>
        </div>
        <label style={{ fontSize: 12 }}>Holidays (comma-separated YYYY-MM-DD)
          <input type="text" disabled={!canEditSla} value={holidays} onChange={(e) => setHolidays(e.target.value)} className="vn-auth-input" placeholder="2026-01-01, 2026-12-25" />
        </label>
        <label className="vn-auth-checkbox" style={{ fontSize: 12.5 }}>
          <input type="checkbox" disabled={!canEditSla} checked={bhEnabled} onChange={(e) => setBhEnabled(e.target.checked)} />
          <span>Calculate SLA strictly within business hours (excludes weekends &amp; holidays)</span>
        </label>
        {canEditSla && (
          <div>
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? "Saving…" : "Save SLA Policy"}
            </Button>
          </div>
        )}
      </form>
    </section>
  );
}
