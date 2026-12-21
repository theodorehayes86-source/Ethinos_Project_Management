import type { PmtCategory, PmtClient, PmtUser } from "../types";

export const CROSS_DEPT_ROLES = new Set(["Super Admin", "Admin", "Business Head"]);
export const EXECUTIVE_ALL_CLIENT_ROLES = new Set(["Super Admin", "Director", "Admin"]);
export const MANAGEMENT_ROLES = new Set([
  "Super Admin",
  "Admin",
  "Director",
  "Business Head",
  "Snr Manager",
  "Manager",
  "Project Manager",
  "CSM",
]);
export const CLIENT_OWNER_ROLES = new Set(["Business Head", "CSM"]);

export const ROLE_RANK: Record<string, number> = {
  "Super Admin": 100,
  Director: 90,
  Admin: 85,
  "Business Head": 80,
  "Snr Manager": 70,
  Manager: 60,
  "Project Manager": 55,
  CSM: 55,
  "Snr Executive": 40,
  Executive: 30,
  Employee: 25,
  Intern: 20,
};

export function roleRank(role?: string): number {
  return ROLE_RANK[String(role || "")] ?? 10;
}

export function isManagementRole(role?: string): boolean {
  return MANAGEMENT_ROLES.has(String(role || ""));
}

export function normalizeCollection<T extends object>(raw: unknown): T[] {
  if (!raw || typeof raw !== "object") return [];
  const entries = Array.isArray(raw) ? raw : Object.values(raw);
  return entries.filter((item): item is T => Boolean(item && typeof item === "object"));
}

export function isActiveStaff(user: PmtUser | null | undefined): user is PmtUser {
  if (!user || typeof user !== "object") return false;
  if (user.disabled === true || user.active === false || user.archived === true) return false;
  return Boolean(user.email && String(user.email).toLowerCase().endsWith("@ethinos.com"));
}

export function isActiveClient(client: PmtClient | null | undefined): client is PmtClient {
  if (!client || typeof client !== "object") return false;
  if (client.deleted === true || client.archived === true) return false;
  return Boolean(client.id && client.name);
}

export function getSyntheticClients(): PmtClient[] {
  return [
    { id: "__personal__", name: "Personal", synthetic: true },
    { id: "__ethinos__", name: "Ethinos Internal", synthetic: true },
  ];
}

/**
 * Determine whether an employee can view/access a given client workspace in PMT.
 */
export function canUserAccessClient(user: PmtUser, client: PmtClient): boolean {
  if (!isActiveStaff(user)) return false;
  if (client.id === "__personal__" || client.id === "__ethinos__") return true;
  if (!isActiveClient(client)) return false;

  if (EXECUTIVE_ALL_CLIENT_ROLES.has(user.role)) return true;

  const assignedProjects = Array.isArray(user.assignedProjects) ? user.assignedProjects : [];
  if (assignedProjects.includes(client.name)) return true;

  if (CLIENT_OWNER_ROLES.has(user.role) && Array.isArray(client.ownerIds)) {
    if (client.ownerIds.some((id) => String(id) === String(user.id))) return true;
  }

  return false;
}

export function getAuthorisedClients(user: PmtUser, allClients: PmtClient[], includeSynthetic = true): PmtClient[] {
  const active = allClients.filter((c) => isActiveClient(c) && canUserAccessClient(user, c));
  return includeSynthetic ? [...getSyntheticClients(), ...active] : active;
}

/**
 * Determine whether an employee can create or update tasks/records on a given client workspace.
 * Only Super Admins may update unassigned clients; all other roles (including Director and Admin)
 * are restricted to their own assigned or owned clients (plus Personal / Ethinos Internal).
 */
export function canUserUpdateClient(user: PmtUser, client: PmtClient): boolean {
  if (!isActiveStaff(user)) return false;
  if (client.id === "__personal__" || client.id === "__ethinos__") return true;
  if (!isActiveClient(client)) return false;

  if (user.role === "Super Admin") return true;

  const assignedProjects = Array.isArray(user.assignedProjects) ? user.assignedProjects : [];
  if (assignedProjects.includes(client.name)) return true;

  if (CLIENT_OWNER_ROLES.has(user.role) && Array.isArray(client.ownerIds)) {
    if (client.ownerIds.some((id) => String(id) === String(user.id))) return true;
  }

  return false;
}

export function getWritableClients(user: PmtUser, allClients: PmtClient[], includeSynthetic = true): PmtClient[] {
  const active = allClients.filter((c) => isActiveClient(c) && canUserUpdateClient(user, c));
  return includeSynthetic ? [...getSyntheticClients(), ...active] : active;
}

/**
 * Determine which active staff members the authenticated employee is permitted to assign tasks to,
 * optionally scoped to a specific client workspace.
 */
export function getAssignableUsers(
  actor: PmtUser,
  allUsers: PmtUser[],
  targetClient?: PmtClient | null,
): PmtUser[] {
  const activeUsers = allUsers.filter(isActiveStaff);

  // Non-management roles can only assign to themselves.
  if (!isManagementRole(actor.role)) {
    return activeUsers.filter((u) => String(u.id) === String(actor.id));
  }

  if (!targetClient || targetClient.synthetic || targetClient.id === "__personal__" || targetClient.id === "__ethinos__") {
    return activeUsers;
  }

  // On a real client, return staff assigned to the client, owners, or executives.
  return activeUsers.filter((u) => canUserAccessClient(u, targetClient));
}

/**
 * Determine which active staff members are eligible to act as QC reviewers for a client.
 * Mirrors ClientView.jsx: management-role staff assigned to the client, falling back to
 * all active management-role staff when no management staff are explicitly assigned.
 */
export function getQcReviewersForClient(
  allUsers: PmtUser[],
  targetClient?: PmtClient | null,
): PmtUser[] {
  const activeManagers = allUsers.filter(
    (u) => isActiveStaff(u) && isManagementRole(u.role),
  );
  if (
    !targetClient ||
    targetClient.synthetic ||
    targetClient.id === "__personal__" ||
    targetClient.id === "__ethinos__"
  ) {
    return activeManagers;
  }
  const clientManagers = activeManagers.filter(
    (u) => Array.isArray(u.assignedProjects) && u.assignedProjects.includes(targetClient.name),
  );
  return clientManagers.length > 0 ? clientManagers : activeManagers;
}

/**
 * Determine whether an authenticated employee has client-level leadership permissions
 * for a given client workspace using existing PMT role definitions and client assignments.
 */
export function hasClientLeadershipPermission(user: PmtUser, client: PmtClient): boolean {
  if (!isActiveStaff(user)) return false;
  if (user.role === "Super Admin") return true;
  if (!isManagementRole(user.role)) return false;
  if (client.id === "__ethinos__") return true;
  if (!isActiveClient(client)) return false;

  const assignedProjects = Array.isArray(user.assignedProjects) ? user.assignedProjects : [];
  if (assignedProjects.includes(client.name)) return true;

  if (CLIENT_OWNER_ROLES.has(user.role) && Array.isArray(client.ownerIds)) {
    if (client.ownerIds.some((id) => String(id) === String(user.id))) return true;
  }

  return false;
}

export interface TaskEditPermissionDecision {
  allowed: boolean;
  reason?: string;
}

/**
 * Strict role-based authorisation for editing existing PMT tasks:
 *  - Super Admin: can edit all existing tasks across all clients, departments, and employees (including personal tasks).
 *  - Standard employees: can edit ONLY their own tasks in their Personal workspace (`__personal__`);
 *    cannot edit another employee's personal tasks or any existing client tasks (even if assigned to them).
 *  - Client leadership: can edit existing tasks belonging to clients where they hold an authorised leadership assignment
 *    (including tasks assigned to other employees), plus their own personal tasks; cannot edit tasks outside their
 *    leadership clients or another employee's personal tasks.
 */
export function canUserEditExistingTask(
  user: PmtUser,
  clientId: string,
  client: PmtClient | null,
  task: Record<string, unknown>,
): TaskEditPermissionDecision {
  if (!isActiveStaff(user)) {
    return { allowed: false, reason: "Your account is not active." };
  }

  if (user.role === "Super Admin") {
    return { allowed: true };
  }

  if (clientId === "__personal__") {
    const isOwnPersonalTask =
      String(task.assigneeId ?? "") === String(user.id) ||
      String(task.creatorId ?? "") === String(user.id);
    if (isOwnPersonalTask) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: "You do not have permission to edit another employee's personal task.",
    };
  }

  if (!client) {
    return {
      allowed: false,
      reason: "Target client workspace was not found or is not authorised.",
    };
  }

  if (hasClientLeadershipPermission(user, client)) {
    return { allowed: true };
  }

  if (!isManagementRole(user.role)) {
    return {
      allowed: false,
      reason:
        "Standard employees cannot edit existing client tasks. Client-level leadership permissions are required.",
    };
  }

  return {
    allowed: false,
    reason: `You do not have client leadership permissions for '${client.name}'.`,
  };
}

/**
 * Determine whether an employee can see a specific task record inside an authorised client bucket.
 */
export function isTaskVisibleToUser(
  task: Record<string, unknown>,
  clientId: string,
  user: PmtUser,
): boolean {
  if (!task || typeof task !== "object") return false;
  if (task.archived === true) return false;

  // Personal workspace tasks are strictly scoped to the owner/assignee/creator unless executive.
  if (clientId === "__personal__") {
    if (EXECUTIVE_ALL_CLIENT_ROLES.has(user.role)) return true;
    return (
      String(task.assigneeId ?? "") === String(user.id) ||
      String(task.creatorId ?? "") === String(user.id)
    );
  }

  if (CROSS_DEPT_ROLES.has(user.role) || user.role === "Director") return true;

  // Always allow seeing tasks assigned to or created by self.
  if (
    String(task.assigneeId ?? "") === String(user.id) ||
    String(task.creatorId ?? "") === String(user.id)
  ) {
    return true;
  }

  const depts = task.departments;
  if (!Array.isArray(depts) || depts.length === 0 || depts.includes("All")) return true;
  if (user.department && depts.includes(user.department)) return true;
  return false;
}

export function normalizeCategories(raw: unknown): PmtCategory[] {
  if (!Array.isArray(raw)) return [];
  const out: PmtCategory[] = [];
  for (const item of raw) {
    if (typeof item === "string" && item.trim()) {
      out.push({ name: item.trim(), departments: [] });
    } else if (item && typeof item === "object") {
      const obj = item as { name?: unknown; departments?: unknown };
      if (typeof obj.name === "string" && obj.name.trim()) {
        out.push({
          name: obj.name.trim(),
          departments: Array.isArray(obj.departments)
            ? obj.departments.map((d) => String(d).trim()).filter(Boolean)
            : [],
        });
      }
    }
  }
  return out;
}

export function filterCategoriesForDepartment(
  categories: PmtCategory[],
  department?: string | null,
): PmtCategory[] {
  if (!department) return categories;
  return categories.filter(
    (cat) => cat.departments.length === 0 || cat.departments.includes(department),
  );
}
