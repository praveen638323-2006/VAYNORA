# VAYNORA – Official Product & Engineering Roadmap

**Product Name:** VAYNORA — *Beyond Every Connection.*  
**Architecture Hierarchy:** Chat First -> Intelligence Second -> Collaboration & Entertainment as Supporting Experiences  
**Design System:** Midnight Violet (default), Ocean Blue, Emerald Dark, Warm Light (`frontend/src/styles/themes.css`)

---

## 1. Current Milestone Sequence & Status Gate

> **Execution Gate:** Milestones proceed strictly in sequence after review and explicit operator approval. **No UI/UX motion work or product feature milestone begins until Security Milestones M6–M8 (and any separately approved cleanup) are completed and reviewed.**

| Order | Milestone / Phase | Scope Summary | Status |
| --- | --- | --- | --- |
| 0 | Phase 0 – Stabilization, Security & Hygiene | Config hygiene, DB indexes, CORS/JWT baseline, test suite baseline | COMPLETE |
| 1 | Phase 1 – Design System & UI Foundation | Four global themes, `ThemeContext`, reusable UI primitives, modular `Dashboard.jsx` | COMPLETE |
| 2 | Phase 2 – Real-Time Communication Engine | JWT-authenticated Socket.IO, rooms, persistence, outbox, presence, typing, receipts | COMPLETE |
| 3 | Phase 3 (M1–M2) – Business Workspaces Foundation | Business accounts, multi-workspace RBAC, invitations, activity audit | COMPLETE (Core; Inbox/Tasks/Approvals in Stage 5) |
| 4 | M4 – Application-Layer Message Encryption | AES-256-GCM at rest, key versioning, REST/Socket integration, live backfill | STEP 1 & 2 COMPLETE (`messages.content` retained) |
| 5 | M5 – Encrypted Backups & Verified Restoration | `AES-256-GCM-HKDF-SHA256` dumps, manifest/SHA-256, isolated test DB restore, runbook | COMPLETE |
| 6 | M6 – HTTPS/WSS & PostgreSQL TLS Enforcement | Production HTTPS/WSS redirects & origin validation, `ProxyFix`, HSTS/CSP, `sslmode=verify-full` | COMPLETE (Awaiting M6 Review / M7 Authorization) |
| 7 | M7 – Authentication, JWT & Session Hardening | Refresh token rotation, blocklist revocation, auth/REST rate limits, token hashing, encrypted outbox | **NEXT SECURITY MILESTONE** |
| 8 | M8 – Final Security Audit & Hardening | Full backend/frontend/DB/RBAC/Socket/encryption/dependency audit + sign-off checklist | PLANNED |
| 9 | Controlled Plaintext Removal | Separate operator-approved cleanup clearing legacy `messages.content` after verified backup | PLANNED (Explicit Approval Required) |
| 10 | Phase 3 Completion – Business Operations | Smart Business Inbox, conversation/agent assignment, internal notes, tasks, approvals | PLANNED |
| 11 | VAYNORA Smart Message Interactions | Reactions, context menu (Reply, Forward, Pin, Save, Info, Delete scopes), Reminders, Knowledge save | PLANNED |
| 12 | **Premium Motion & Interaction System** | **Centralized CSS/token animation architecture, subtle transitions, reduced-motion compliance across all modules** | **PLANNED (Post-Security UI/UX Milestone)** |
| 13 | VAYNORA Translator | Multilingual & Tamil-English message translation, voice transcription/translation, opt-in privacy controls | PLANNED |
| 14 | Smart Documents | Camera scan/crop, Image-to-PDF, PDF tools, OCR/Q&A, encrypted chat sharing | PLANNED |
| 15 | VAYNORA AI Studio & Knowledge Space | Provider-abstracted summaries/smart replies, saved notes, tags, collections, permission-aware search | PLANNED |
| 16 | VAYNORA Moments | 24h status, Voice/Mood/Question/Collaborative/Memory Moments with privacy scopes | PLANNED |
| 17 | VAYNORA Play & Relax | Lazy-loaded Solo/Multiplayer games (Board, Puzzle, Tamil Cinema, Family) with backend validation | PLANNED |
| 18 | Complete UI/UX & Accessibility Audit + Final QA | Responsive/a11y sign-off, regression, integration, and performance verification | PLANNED |

---

## 2. Dedicated Planned Milestone: VAYNORA Premium Motion & Interaction System

**Placement:** Scheduled **after M6–M8 security milestones and core message/workspace interactions** (never interrupting M7 Authentication & Security or pre-security stabilization).  
**Constraint:** Enhance the existing React 19 + Tailwind CSS v4 + CSS variable token system incrementally without adding heavy third-party animation dependencies, breaking functionality, or redesigning core screens.

### 2.1 Centralized Motion Tokens & Design Consistency
Define reusable CSS custom properties cleanly inside `frontend/src/styles/themes.css` (or a sibling `frontend/src/styles/motion.css` imported globally alongside existing tokens):
- **Standardized Durations:**
  - `--motion-instant: 90ms` (button active press, subtle icon feedback)
  - `--motion-fast: 150ms` (hover states, tooltips, focus rings, badge updates)
  - `--motion-base: 220ms` (dropdowns, popovers, context menus, message entry, theme transitions)
  - `--motion-moderate: 300ms` (modals, sidebars/drawers, view/page cross-fade & slide)
  - `--motion-ambient: 14s` (extremely subtle, low-opacity ambient surface glow on active screens only)
- **Standardized Easing Curves:**
  - `--ease-standard: cubic-bezier(0.22, 1, 0.36, 1)` (smooth deceleration for entrances, drawers, modals)
  - `--ease-exit: cubic-bezier(0.4, 0, 1, 1)` (crisp exit for dismissing overlays and toasts)
  - `--ease-spring-subtle: cubic-bezier(0.34, 1.56, 0.64, 1)` (restrained pop for reactions, badges, unread counters)
- Preserve all four official VAYNORA themes (`midnight-violet`, `ocean-blue`, `emerald-dark`, `warm-light`) using semantic tokens (`--bg-app`, `--bg-surface`, `--brand-primary`, `--accent-cyan`, `--focus-ring`).

### 2.2 Scope Breakdown (12 Objectives)

1. **Page Transitions (`App.jsx`, `AuthPage.jsx`, `Dashboard.jsx` view switching)**
   - Lightweight fade + small directional translate (`6px`–`10px`) when switching views or routes.
   - Zero artificial loading delays; preserve React Router history and browser back/forward behavior.
2. **Dashboard Animations (`HomeView.jsx`, `BusinessWorkspaceView.jsx`)**
   - Subtle staggered card entrances (`animation-delay` capped to avoid sluggishness).
   - Gentle hover elevation via `transform` + border token highlight; restrained animated numeric counters; ambient low-intensity background lighting preserving strict text contrast.
3. **Chat Animations (`ChatWindow.jsx`, `MessageBubble.jsx`, `ConversationList.jsx`)**
   - Smooth directional fade/slide on new incoming and outgoing bubbles (skipped on bulk history load/scroll-up to prevent scroll jank).
   - Animated queued/sending indicator synced with optimistic outbox states; smooth active-conversation switch crossfade; refined 3-dot typing cadence; smooth delivery/read tick state transitions; reaction pop/bounce; crisp context menu origin scaling.
4. **Sidebar & Navigation (`Sidebar.jsx`, Mobile Navigation)**
   - Smooth GPU-friendly expand/collapse (`transform`/`width` containment), animated active pill/rail indicator, subtle staggered navigation reveal, and responsive slide-in mobile drawer with accessible backdrop fade.
5. **Buttons & Interactive Controls (`Button.jsx` and Action Controls)**
   - Consistent hover color/border lift, tactile active press feedback (`scale(0.98)`), clear `--focus-ring` keyboard focus indicators, and inline loading spinner transitions.
6. **Modals, Drawers & Detail Panels (`Modal.jsx`, `ConfirmDialog.jsx`, `DetailsPanel.jsx`)**
   - Subtle `scale(0.97) -> scale(1)` + opacity entrance, clean exit unmount transitions, backdrop blur/dimming transition, `Escape` closing, and keyboard focus trap/return management.
7. **Ambient Background Effects (`index.css`, `themes.css`)**
   - Subtle, slow ambient shift on existing `.background-glow` elements (`opacity <= 0.14`); zero noisy particles; preserve crisp typography legibility across dark and `Warm Light` themes.
8. **Theme Transitions (`ThemeContext.jsx`, `themes.css`)**
   - Smooth interpolated surface/border/text color transitions across sidebar, chat panes, bubbles, settings, workspace, AI views, and modals, plus a brief transition-class guard on theme switch so large layouts never flash or lag.
9. **Micro-Interactions (`ToastContext.jsx`, Pickers, Inputs, `Skeleton.jsx`)**
   - Slide-and-fade toast stack, badge count pulse on increment, delayed non-intrusive tooltips, anchored dropdown/emoji picker reveal, animated input focus borders, and smooth GPU shimmer on `Skeleton` loaders.
10. **Performance & Motion Accessibility**
    - Animate strictly composited properties (`transform`, `opacity`) where possible; avoid layout thrashing (`top`/`left`/`margin` loops).
    - Pause or omit ambient motion on inactive/hidden tabs (`prefers-reduced-motion: reduce`, `document.hidden` checks where appropriate).
    - **Zero unnecessary animation libraries** (pure CSS + lightweight React hooks/classes only).
    - Enforce `@media (prefers-reduced-motion: reduce)` globally to collapse durations/transforms to near-zero while maintaining state visibility.
11. **Design Consistency**
    - Zero ad-hoc/random keyframe timings in individual views; all modules consume the centralized token sheet.
12. **Verification Matrix (Upon Implementation)**
    - Desktop and mobile viewport checks; live validation across all four VAYNORA themes; forced `prefers-reduced-motion: reduce` audit; chat send/outbox/reconnect/receipt flow; keyboard/focus modal navigation; ESLint, frontend unit suite, backend integration suite, and Vite production build regression checks.
