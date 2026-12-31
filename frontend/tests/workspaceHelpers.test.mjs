import test from "node:test";
import assert from "node:assert/strict";

const createMemoryStorage = () => {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, val) => store.set(key, String(val)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
  };
};

globalThis.localStorage = createMemoryStorage();

const {
  canManageWorkspaceMember,
  clearStoredWorkspaceId,
  formatActivityActionLabel,
  formatInvitationStatusLabel,
  formatWorkspaceRoleLabel,
  hasWorkspacePermission,
  readStoredWorkspaceId,
  resolveActiveWorkspace,
  saveStoredWorkspaceId,
  separatePersonalConversations,
  separateWorkspaceChannels,
} = await import("../src/utils/workspaceHelpers.js");

test("workspace selection persistence and resolution across multiple workspaces", () => {
  globalThis.localStorage.clear();

  const workspaces = [
    { id: 10, name: "Alpha Labs", role: "owner", permissions: ["workspace.read", "workspace.settings.update"] },
    { id: 22, name: "Beta Support", role: "agent", permissions: ["workspace.read", "workspace.conversations.create"] },
  ];

  assert.equal(resolveActiveWorkspace([], null), null);
  assert.equal(resolveActiveWorkspace(workspaces, null).id, 10);
  assert.equal(resolveActiveWorkspace(workspaces, 999).id, 10);

  saveStoredWorkspaceId(5, 22);
  const storedId = readStoredWorkspaceId(5);
  assert.equal(storedId, 22);
  assert.equal(resolveActiveWorkspace(workspaces, storedId).name, "Beta Support");

  clearStoredWorkspaceId(5);
  assert.equal(readStoredWorkspaceId(5), null);
});

test("RBAC permission checks and role label formatting", () => {
  const ownerWs = {
    role: "owner",
    permissions: ["workspace.read", "workspace.settings.update"],
  };
  const memberWs = {
    role: "member",
    permissions: ["workspace.read"],
  };

  assert.equal(hasWorkspacePermission(ownerWs, "workspace.settings.update"), true);
  assert.equal(hasWorkspacePermission(memberWs, "workspace.settings.update"), false);
  assert.equal(hasWorkspacePermission(null, "workspace.read"), false);

  assert.equal(formatWorkspaceRoleLabel("owner"), "Owner");
  assert.equal(formatWorkspaceRoleLabel("agent"), "Agent");
  assert.equal(formatActivityActionLabel("member.role_updated"), "Role updated");
  assert.equal(formatInvitationStatusLabel("expired"), "Expired");

  // Hierarchy & owner protection helpers
  assert.equal(canManageWorkspaceMember("owner", "admin", false), true);
  assert.equal(canManageWorkspaceMember("owner", "owner", true), false);
  assert.equal(canManageWorkspaceMember("admin", "admin", false), false);
  assert.equal(canManageWorkspaceMember("admin", "manager", false), true);
  assert.equal(canManageWorkspaceMember("manager", "agent", false), true);
  assert.equal(canManageWorkspaceMember("agent", "member", false), false);
});

test("personal and business conversations remain strictly separated", () => {
  const mixed = [
    { conversation_id: 1, conversation_type: "personal", workspace_id: null },
    { conversation_id: 2, conversation_type: "group", workspace_id: null },
    { conversation_id: 3, conversation_type: "business", workspace_id: 10 },
    { conversation_id: 4, conversation_type: "business", workspace_id: 22 },
  ];

  const personal = separatePersonalConversations(mixed);
  assert.deepEqual(
    personal.map((c) => c.conversation_id),
    [1, 2]
  );

  const ws10 = separateWorkspaceChannels(mixed, 10);
  assert.deepEqual(
    ws10.map((c) => c.conversation_id),
    [3]
  );

  const ws22 = separateWorkspaceChannels(mixed, 22);
  assert.deepEqual(
    ws22.map((c) => c.conversation_id),
    [4]
  );
});
