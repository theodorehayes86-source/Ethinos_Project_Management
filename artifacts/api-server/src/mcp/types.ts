export const ALL_MCP_SCOPES = [
  "pmt:profile:read",
  "pmt:clients:read",
  "pmt:users:read",
  "pmt:tasks:read",
  "pmt:tasks:create",
  "pmt:checklists:read",
  "pmt:checklists:create",
  "pmt:templates:read",
  "pmt:templates:create",
] as const;

export type McpScope = (typeof ALL_MCP_SCOPES)[number];

export const DEFAULT_MCP_SCOPES: McpScope[] = [
  "pmt:profile:read",
  "pmt:clients:read",
  "pmt:users:read",
  "pmt:tasks:read",
];

export type FieldBehaviour =
  | "required_from_employee"
  | "optional"
  | "generate_automatically"
  | "resolve_from_pmt"
  | "apply_approved_default"
  | "conditionally_required"
  | "system_generated";

export interface PmtUser {
  id: string | number;
  name: string;
  email: string;
  role: string;
  department?: string;
  region?: string;
  managerId?: string | number | null;
  assignedProjects?: string[];
  active?: boolean;
  disabled?: boolean;
  archived?: boolean;
  timezone?: string;
}

export interface PmtClient {
  id: string;
  name: string;
  entityName?: string;
  ownerIds?: Array<string | number>;
  deleted?: boolean;
  archived?: boolean;
  synthetic?: boolean;
}

export interface PmtCategory {
  name: string;
  departments: string[];
}

export interface AuthenticatedMcpContext {
  uid: string;
  email: string;
  user: PmtUser;
  scopes: Set<McpScope>;
  tokenId: string;
  clientId: string;
  audience: string;
}

export interface McpDataReader {
  read<T = unknown>(path: string): Promise<T>;
}
