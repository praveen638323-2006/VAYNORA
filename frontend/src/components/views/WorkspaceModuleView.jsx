import { BriefcaseBusiness, Network, Sparkles } from "lucide-react";
import Button from "../ui/Button";
import EmptyState from "../ui/EmptyState";

const MODULE_META = {
  business: {
    eyebrow: "PHASE 3 MODULE",
    title: "Business Workspace",
    icon: BriefcaseBusiness,
    description:
      "Dedicated business profiles, role-based team inbox, customer assignment, internal notes, and approval workflows are scheduled for Phase 3.",
  },
  ai: {
    eyebrow: "PHASE 4 MODULE",
    title: "AI Studio",
    icon: Sparkles,
    description:
      "Privacy-gated conversation summaries, chat Q&A, task extraction, and Tamil–English translation are scheduled for Phase 4.",
  },
  knowledge: {
    eyebrow: "PHASE 5 MODULE",
    title: "Knowledge Space",
    icon: Network,
    description:
      "Context Universe knowledge mapping, Conversation DNA timelines, Decision Simulator, and Video Intelligence Studio are scheduled for Phase 5.",
  },
};

function WorkspaceModuleView({ moduleKey, onReturnToChats }) {
  const meta = MODULE_META[moduleKey] || MODULE_META.business;

  return (
    <main className="vn-workspace-view" aria-label={meta.title}>
      <div className="vn-view-container">
        <header className="vn-view-header">
          <div>
            <p className="vn-eyebrow">{meta.eyebrow}</p>
            <h1>{meta.title}</h1>
          </div>
        </header>

        <section className="vn-card vn-module-empty-card">
          <EmptyState
            icon={meta.icon}
            title={`${meta.title} is not enabled yet`}
            description={meta.description}
            action={
              <Button size="sm" onClick={onReturnToChats}>
                Return to Personal Chats
              </Button>
            }
          />
        </section>
      </div>
    </main>
  );
}

export default WorkspaceModuleView;
