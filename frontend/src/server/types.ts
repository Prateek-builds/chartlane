// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
export type Capability = string;
export type PermissionMode = 'allow' | 'deny';
export type ItemType = 'workbook' | 'datasource' | 'project';
export type ContentKind = 'workbooks' | 'datasources';
export type PermissionKind = 'projects' | ContentKind;
export type ContentPermissions =
  | 'managed_by_owner'
  | 'locked_to_project'
  | 'locked_to_project_without_nested';

export interface SiteRef {
  id: number;
  name: string;
  contentUrl: string;
}

export interface MeUser {
  id: number;
  username: string;
  displayName: string;
  email: string | null;
  serverAdmin: boolean;
  preferences?: { timeZone: string; language: string; startPage: string };
}

export interface Me {
  user: MeUser;
  site: SiteRef;
  siteRole: string;
  groups: string[];
  sites: SiteRef[];
  canPublish: boolean;
  isAdmin: boolean;
}

export interface Project {
  id: number;
  parentId: number | null;
  name: string;
  description: string;
  ownerId: number;
  ownerName: string;
  contentPermissions: ContentPermissions;
  path: string;
  capabilities: Capability[];
  workbookCount: number;
  datasourceCount: number;
}

export interface WorkbookSummary {
  id: number;
  name: string;
  description: string;
  projectId: number;
  projectPath: string;
  ownerId: number;
  ownerName: string;
  updatedAt: string;
  currentRevision: number;
  tags: string[];
  viewCount: number;
  favorite: boolean;
  thumbnailUrl: string;
}

export interface WorkbookView {
  name: string;
  kind: 'sheet' | 'dashboard';
  position: number;
  tags?: string[];
}

export interface WorkbookDatasourceUse {
  id: number;
  name: string;
  certified: boolean;
  accessible: boolean;
}

export interface WorkbookDetail extends WorkbookSummary {
  views: WorkbookView[];
  usesDatasources: WorkbookDatasourceUse[];
  capabilities: Capability[];
  revisions: number;
}

export interface DatasourceSummary extends WorkbookSummary {
  connectionType: string;
  certified: boolean;
  certificationNote: string;
  extract?: {
    enabled: boolean;
    lastRefreshed: string | null;
    status: string | null;
    rows: number | null;
    mode: string;
  } | null;
}

export interface DatasourceDetail extends DatasourceSummary {
  capabilities: Capability[];
  revisions: number;
}

export interface Revision {
  number: number;
  publisherId: number;
  publisherName: string;
  createdAt: string;
  size: number;
  comment: string;
  current: boolean;
}

export interface PermissionRule {
  granteeType: 'user' | 'group';
  granteeId: number;
  granteeName?: string;
  capabilities: Record<string, PermissionMode>;
}

export interface PermissionSource {
  type: string;
  id: number;
}

export interface PermissionsInfo {
  locked: boolean;
  source: PermissionSource | null;
  editable: boolean;
  rules: PermissionRule[];
}

export interface EffectivePermissions {
  userId: number;
  capabilities: Capability[];
}

export interface Favorite {
  itemType: ItemType;
  itemId: number;
  name: string;
  projectPath?: string;
  thumbnailUrl?: string;
}

export interface RecentItem {
  itemType: ItemType;
  itemId: number;
  name: string;
  projectPath?: string;
  viewedAt: string;
}

export interface SearchResult {
  type: ItemType;
  id: number;
  name: string;
  projectPath: string;
  description?: string;
  certified?: boolean;
  thumbnailUrl?: string;
  ownerName?: string;
}

export interface CustomView {
  id: number;
  workbookId: number;
  ownerId: number;
  name: string;
  viewName: string;
  state: Record<string, unknown>;
  shared: boolean;
  /** The caller's default custom view for this view (Make it my default). */
  isDefault?: boolean;
  createdAt: string;
}

export interface ViewFilterField {
  field: string;
  kind: 'categorical';
}

export interface ViewFilterValue {
  field: string;
  values: Array<string | number | boolean>;
  exclude: boolean;
}

export interface FilterValues {
  field: string;
  values: Array<string | number | boolean>;
  truncated: boolean;
}

export interface Comment {
  id: number;
  workbookId: number;
  viewName: string | null;
  userId: number;
  userName: string;
  body: string;
  createdAt: string;
}

export interface UserRow {
  id: number;
  username: string;
  displayName: string;
  email: string | null;
  siteRole: string;
  active: boolean;
  authSource: string;
  lastLogin: string | null;
}

export interface GroupRow {
  id: number;
  name: string;
  source: string;
  memberCount: number;
}

export interface SiteRow {
  id: number;
  name: string;
  contentUrl: string;
  state: string;
  limits?: {
    maxWorkbooks: number | null;
    maxDatasources: number | null;
    maxUsers: number | null;
    maxContentMb: number | null;
  };
}

export interface UsageEvent {
  id: number;
  userId: number | null;
  userName: string;
  action: string;
  itemType: ItemType;
  itemId: number;
  detail: unknown;
  createdAt: string;
}

export interface Page<T> {
  items: T[];
  total: number;
}

export interface TagCount {
  tag: string;
  count: number;
}

export interface DatasourceUsageWorkbook {
  id: number;
  name: string;
  projectPath: string;
}

export interface DatasourceUsage {
  workbooks: DatasourceUsageWorkbook[];
  hidden: number;
}

export interface CreateProjectRequest {
  name: string;
  parentId?: number;
  description?: string;
  contentPermissions?: ContentPermissions;
}

export interface ProjectPatch {
  name?: string;
  description?: string;
  ownerId?: number;
  contentPermissions?: ContentPermissions;
  parentId?: number | null;
}

export interface ListWorkbooksParams {
  projectId?: number;
  q?: string;
  sort?: 'name' | 'updated';
  limit?: number;
  offset?: number;
  tag?: string[];
  ownerId?: number;
  certified?: boolean;
}

export interface ListDatasourcesParams {
  projectId?: number;
  q?: string;
  sort?: 'name' | 'updated';
  limit?: number;
  offset?: number;
  tag?: string[];
  ownerId?: number;
  certified?: boolean;
}

export interface PublishWorkbookRequest {
  name: string;
  projectId: number;
  content: unknown;
  overwrite?: boolean;
  comment?: string;
  description?: string;
  tags?: string[];
}

export interface WorkbookPatch {
  name?: string;
  description?: string;
  tags?: string[];
  ownerId?: number;
}

export interface DatasourcePatch extends WorkbookPatch {
  connectionType?: string;
}

export interface CreateCustomViewRequest {
  name: string;
  viewName: string;
  state: Record<string, unknown>;
  shared: boolean;
  isDefault?: boolean;
}

export interface UsersParams {
  search?: string;
  role?: string;
}

export interface CreateUserRequest {
  username: string;
  displayName: string;
  email: string;
  password: string;
  siteRole: string;
}

export interface UserPatch {
  siteRole?: string;
  displayName?: string;
  email?: string | null;
  active?: boolean;
}

export interface GroupPatch {
  name?: string;
  minimumSiteRole?: string | null;
}

export interface CreateSiteRequest {
  name: string;
  contentUrl: string;
}

export interface SitePatch {
  name?: string;
  contentUrl?: string;
  state?: string;
}

export interface UsageLogParams {
  userId?: number;
  action?: string;
  limit?: number;
}

export const WORKBOOK_CAPS: Capability[] = [
  'Read',
  'Filter',
  'ViewComments',
  'AddComment',
  'ExportImage',
  'ExportData',
  'ViewUnderlyingData',
  'ShareView',
  'WebAuthoring',
  'Write',
  'ExportXml',
  'ChangeHierarchy',
  'Delete',
  'ChangePermissions',
];

export const DATASOURCE_CAPS: Capability[] = [
  'Read',
  'Connect',
  'Write',
  'ExportXml',
  'ChangeHierarchy',
  'Delete',
  'ChangePermissions',
];

export const PROJECT_CAPS: Capability[] = [
  'Read',
  'Write',
  'ProjectLeader',
];

export const CAP_LABELS: Record<Capability, string> = {
  Read: 'View',
  Filter: 'Filter',
  ViewComments: 'View comments',
  AddComment: 'Add comments',
  ExportImage: 'Download image/PDF',
  ExportData: 'Download summary data',
  ViewUnderlyingData: 'View underlying data',
  ShareView: 'Share customised',
  WebAuthoring: 'Web edit',
  Write: 'Save',
  ExportXml: 'Download workbook',
  ChangeHierarchy: 'Move',
  Delete: 'Delete',
  ChangePermissions: 'Set permissions',
  Connect: 'Connect',
  ProjectLeader: 'Project leader',
};
