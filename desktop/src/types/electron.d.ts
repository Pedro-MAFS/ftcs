import type { SearchAction, SearchSnapshot } from '../../shared/search-console'
import type { DailyAppendRef, DailyItemRef, DailyHomeList, DailyDestination, FeedbackChoice } from '../../shared/daily-suggestions'
import type { BackgroundUpdate, CloseChoice, StartupPreferences } from '../../shared/background-preferences'
interface CloudflareState { connected: boolean; checkFailed?: boolean; authorized?: boolean; pending?: boolean; accountId?: string; accountName?: string; accounts?: Array<{ id: string; name: string }>; message?: string }
interface SiteSnapshot { status: 'not_created' | 'empty' | 'existing' | 'ready' | 'missing' | 'invalid' | 'error'; workspaceRoot: string; projectPath: string; message: string; dependencies: 'missing' | 'unknown' }
interface SiteRun { id: string; state: 'idle' | 'starting' | 'running' | 'address_pending' | 'stopping' | 'succeeded' | 'failed' | 'cancelled'; message: string; log: string; url?: string; startedAt?: string; finishedAt?: string; node?: string; output?: string; sourceHash?: string }
interface SiteRuntimeSnapshot { workspaceRoot: string; sequence: number; outputDir: string | null; dependencies: 'missing' | 'unknown' | 'not_required'; install: SiteRun; preview: SiteRun; build: SiteRun }
interface SiteSourceSnapshot { workspaceRoot: string; sequence: number; state: 'not_ready' | 'unpublished' | 'clean' | 'changed' | 'unknown'; hash?: string; message: string; watching: boolean }
interface SiteRelease { version: 1; createdRepositories: string[]; target?: { id: number; owner: string; name: string; fullName: string; branch: string; private: boolean }; commitSha?: string; snapshotHash?: string; pending?: { target: { id: number; fullName: string; branch: string }; base: string }; pendingPages?: { accountId: string; project: string; commitSha: string }; pendingDeployment?: { accountId: string; project: string; commitSha: string; deploymentId?: string; requestedAt: string }; buildNotice?: string; cloudflare?: { accountId: string; project: string }; history?: Array<{ target: { id: number; fullName: string; branch: string }; commitSha: string; at: string }>; lastOnline?: { commitSha: string; project: string; url: string; confirmedAt: string } }
interface SitePublishPreview { id: string; target: { fullName: string; branch: string; private: boolean }; head: string; hash: string; files: Array<{ path: string; size: number; change: '新增' | '修改' | '未变化' }>; deleted: string[]; log: string; noChanges: boolean }
interface PagesProject { name: string; subdomain: string; owner: string; repo: string; repoId: string; branch: string; buildCommand: string; output: string; rootDir: string; autoDeploy: boolean | null; type: string }
interface PagesStatus { state: 'waiting' | 'building' | 'success' | 'failed' | 'skipped' | 'unknown'; message: string; deploymentId?: string; deploymentUrl?: string; productionUrl?: string; productionCurrent?: boolean }
interface PagesDomain { name: string; status: string; validation?: { method?: string; status?: string; error?: string; txtName?: string; txtValue?: string }; verification?: { status?: string; error?: string } }
interface SiteDomains { accountId: string; project: string; subdomain: string; domains: PagesDomain[]; pending?: { name: string; kind: 'root' | 'subdomain' } }
export type SiteResult<T> = { ok: true; value: T } | { ok: false; message: string }
import type { AppStatus, OpenCodeActionResult } from './app'
import type { AuthActionResult, AuthSessionSnapshot } from './auth'
import type { LibraryMutationResult, LibrarySnapshot } from './library'
import type { SettingsSaveInput, SettingsSaveResult, SettingsSnapshot } from './settings'
import type {
  EnvProbeResult,
  NodeInstallProgress,
  NodeInstallResult,
  BusinessGuideState,
  OnboardingState,
  OpenCodeInstallProgress,
  OpenCodeInstallResult,
  OfficeCliInstallProgress,
  OfficeCliInstallResult,
  OfficeCliReadyResult,
} from './onboarding'
import type { UpdateCheckResult, UpdateDownloadState } from './update'

export type AgentTimelineItem = import('../../shared/agent-timeline').AgentTimelineItem

export type AwaitingReplyQuestion = {
  header: string
  question: string
  multiple: boolean
  custom: boolean
  options: Array<{ label: string; description: string }>
}

export type AwaitingUserReply = {
  questions: AwaitingReplyQuestion[]
  renderable: boolean
} | null

export type PermissionAskView = {
  permission: string
  tool?: string
  command?: string
  directory?: string
} | null

export type ChatReferenceView = { id: string; kind: 'local' | 'library' | 'website' | 'profile'; label: string; detail: string }

export type AgentEventPayload =
  | { type: 'session.created' }
  | { type: 'task.changed'; task: import('../../electron/tasks/lifecycle').TaskRecord }
  | {
      type: 'state'
      skill: string
      status: 'idle' | 'running' | 'done' | 'error'
      productId?: string
      meta: Array<{ label: string; value: string; tone?: string }>
    }
  | {
      type: 'timeline'
      items: AgentTimelineItem[]
    }
  | {
      type: 'done'
      ok: boolean
      productId: string
      message: string
      profile?: ProfileDetail
      expansion?: KeywordExpansionDto
      explorationRun?: ExplorationRunDto
      scored?: ScoredLeadsSummaryDto
      emailDrafts?: EmailDraftsSummaryDto
    }
  | {
      type: 'awaiting-reply'
      pending: AwaitingUserReply
    }
  | {
      type: 'permission-ask'
      pending: PermissionAskView
    }

export interface ProfileGenerateInput {
  websitePaths: string[]
  filePaths: string[]
}

export interface ProfileSummary {
  id: string
  status: string
  readinessScore?: number
  companyName?: string
  productName?: string
  productNames?: string[]
  missingFields: string[]
  profilePath: string
  updatedAt?: string
}

export interface ProfileDetail extends ProfileSummary {
  raw: Record<string, unknown>
}

export interface ProfileProductEdit {
  name?: string
  name_en?: string
  category?: string
  materials?: string[]
  specs?: string[]
  moq?: string
  price_range?: string
  use_cases?: string[]
  differentiators?: string[]
}

export interface ProfileSaveInput {
  productId: string
  company: {
    name?: string
    website?: string
    country?: string
    description?: string
    certifications?: string[]
  }
  products: ProfileProductEdit[]
  buyer_personas: Array<{
    role?: string
    company_types?: string[]
    regions?: string[]
    pain_points?: string[]
  }>
  target_markets: {
    regions?: string[]
    excluded_regions?: string[]
    languages?: string[]
  }
}

export interface ProfileSaveResult {
  ok: boolean
  message: string
  profile?: ProfileDetail
}

export interface ProfileGenerateResult {
  taskId?: string
  ok: boolean
  message: string
  productId?: string
  skipped?: string[]
}

export interface KeywordsExpandResult {
  taskId?: string
  ok: boolean
  message: string
  productId?: string
}

export interface KeywordsSaveInput {
  productId: string
  search_queries: Array<{
    id?: string
    query: string
    dimension: string
    language?: string
    priority?: string
    round?: string
    site_id?: string
  }>
}

export interface KeywordExpansionDto {
  product_id: string
  generated_at: string
  dimensions: {
    product: string[]
    scenario: string[]
    buyer: string[]
    geo: string[]
    competitor: string[]
  }
  search_queries: Array<{
    id: string
    query: string
    dimension: string
    language: string
    priority: string
    round: string
    site_id?: string
  }>
  stats: {
    total_queries: number
    by_round: Record<string, number>
    by_dimension?: Record<string, number>
  }
}

export interface KeywordsSaveResult {
  ok: boolean
  message: string
  expansion?: KeywordExpansionDto
}

export interface ExploreR2SiteDto {
  id: string
  label: string
  include_domains: string[]
  default_enabled: boolean
  enabled: boolean
}

export type WorkflowNodeId =
  | 'expand-keywords'
  | 'discover-r1'
  | 'discover-r2'
  | 'discover-r3'
  | 'score-and-dedupe'
  | 'enrich-lead-contacts'
  | 'draft-outreach-email'

export interface WorkflowPlanStep {
  nodeId: WorkflowNodeId
}

export interface WorkflowPlan {
  id: string
  name: string
  steps: WorkflowPlanStep[]
  builtin?: boolean
  createdAt?: string
  updatedAt?: string
}

export interface WorkflowPlanSaveInput {
  id?: string
  name: string
  steps: WorkflowPlanStep[]
}

export type WorkflowScheduleRecurrence = 'daily' | 'weekly'

export interface WorkflowSchedule {
  id: string
  productId: string
  planId: string
  enabled: boolean
  recurrence: WorkflowScheduleRecurrence
  weekday?: number | null
  timeLocal: string
  lastRunAt?: string | null
  lastDueAt?: string | null
  createdAt: string
  updatedAt: string
}

export interface WorkflowScheduleSaveInput {
  id?: string
  productId: string
  planId: string
  enabled?: boolean
  recurrence: WorkflowScheduleRecurrence
  weekday?: number | null
  timeLocal: string
}

export type ScheduleTriggerPayload = {
  executionId?: string
  scheduleId: string
  productId: string
  planId: string
  reason: 'due'
}

export interface WorkflowListPlansResult {
  ok: boolean
  plans: WorkflowPlan[]
  message?: string
}

export interface WorkflowSavePlanResult {
  ok: boolean
  plan?: WorkflowPlan
  message?: string
}

export interface WorkflowDeletePlanResult {
  ok: boolean
  message?: string
}

export interface DiscoverLeadsInput {
  productId: string
  rounds?: string[]
  maxQueries?: number
}

export interface DiscoverLeadsResult {
  taskId?: string
  ok: boolean
  message: string
  productId?: string
}

export interface ExplorationRunDto {
  id: string
  product_id: string
  started_at: string
  finished_at: string | null
  status: 'running' | 'completed' | 'failed'
  rounds: string[]
  queries_executed: number
  leads_found: number
  leads_after_dedupe?: number
  api_usage: {
    search_calls: number
    crawl_pages: number
  }
  errors: string[]
}

export type ExploreTaskStatus =
  | 'keywords_ready'
  | 'running'
  | 'completed'
  | 'failed'

export interface ExploreTaskDto {
  id: string
  productId: string
  status: ExploreTaskStatus
  title: string
  subtitle: string
  startedAt?: string
  finishedAt?: string | null
  totalQueries: number
  queriesExecuted: number
  leadsFound: number
  leadsAfterDedupe?: number
  rounds: string[]
  dimensionCounts: Array<{ key: string; label: string; count: number }>
  sampleQueries: string[]
  expansionPath?: string
  runPath?: string
}

export interface ExploreTasksSnapshotDto {
  productId: string
  companyName?: string
  tasks: ExploreTaskDto[]
  summary: {
    total: number
    keywordsReady: number
    running: number
    completed: number
    failed: number
  }
  expansion: KeywordExpansionDto | null
}

export type LeadPhaseDto = 'raw' | 'scored' | 'discarded'
export type LeadTierDto = 'high' | 'medium' | 'low' | null

export interface LeadContactDto {
  type: string
  value: string
  confidence?: string
}

export interface LeadPersonDto {
  id: string
  name: string
  firstName: string | null
  lastName: string | null
  title: string
  email: string
  emailStatus: string
  confidence: number | null
  roleMatch: string
  matchReason: string
  provider: 'hunter' | 'manual'
  sources: LeadPersonSourceDto[]
  enrichedAt: string
}

export interface LeadPersonSourceDto {
  domain: string
  uri: string
  extractedOn: string
  lastSeenOn: string
  stillOnPage: boolean
}

export interface LeadCompanyDetailDto {
  name: string
  website: string
  country: string
  description: string
}

export interface LeadSourceDetailDto {
  url: string
  type: string
  snippet: string
}

export interface LeadScoreBreakdownDto {
  product_match: number
  purchase_intent: number
  size_fit: number
  geo_match: number
  reachability: number
  competition: number
}

export type CompanyIntelligenceStatusDto = 'pending' | 'ready' | 'failed'

export interface CompanyIntelligenceDto {
  businessModel: string
  productsBrands: string
  targetMarket: string
  supplyChain: string
  industryPosition: string
  collabOpportunity: string
  icebreak: string
  status: CompanyIntelligenceStatusDto
  errorMessage?: string
  updatedAt?: string
}

export interface LeadRowDto {
  id: string
  productId: string
  phase: LeadPhaseDto
  companyName: string
  domain: string
  country: string
  tier: LeadTierDto
  tierLabel: string
  score: number | null
  matchReason: string
  sourceUrl: string
  round: string
  status: string | null
  discoveredAt: string
  queryId: string
  /** 所属探索运行；历史数据可为空 */
  runId: string
  rawScore: number | null
  dedupeKey: string
  keptLeadId: string
  discardReason: string
  company: LeadCompanyDetailDto
  source: LeadSourceDetailDto
  scoreBreakdown: LeadScoreBreakdownDto | null
  contacts: LeadContactDto[]
  contactLabel: string
  people: LeadPersonDto[]
  peopleLabel: string
  companyIntelligence?: CompanyIntelligenceDto
  record: Record<string, unknown>
}

export interface LeadsSnapshotDto {
  productId: string
  updatedAt?: string
  rows: LeadRowDto[]
  stats: {
    total: number
    raw: number
    scored: number
    discarded: number
    byTier: { high: number; medium: number; low: number }
    pendingMail: number
  }
}

export interface ScoredLeadsSummaryDto {
  productId: string
  updatedAt: string
  total: number
  byTier: { high: number; medium: number; low: number }
}

export interface ScoreAndDedupeResult {
  taskId?: string
  ok: boolean
  message: string
  productId?: string
}

export interface EmailVariantDto {
  type: string
  subject: string
  body: string
}

export interface EmailDraftRowDto {
  id: string
  leadId: string
  productId: string
  createdAt: string
  status: string
  language: string
  companyName: string
  recipientEmail: string
  tier: string
  leadStatus: string
  score: number | null
  subject: string
  body?: string
  audience?: 'company' | 'person'
  hasCompanyDraft?: boolean
  personDraftCount?: number
  draftCount?: number
  approvedCount?: number
  pendingSlotCount?: number
  subjectZh?: string | null
  bodyZh?: string | null
  stylePrompt?: string | null
  recipientAliases?: string[]
  slots?: EmailDraftSlotDto[]
  selectedVariant: string
  variants: EmailVariantDto[]
  personalizationEvidence: string[]
  draftPath: string
  markdownPath: string
}

export interface EmailDraftSlotDto {
  slotKind: 'company' | 'person'
  recipientKey: string
  email: string
  name: string
  audience: 'company' | 'person'
  status: string
  subject: string
  draftPath: string
  hasZh: boolean
}

export interface EmailDraftsSnapshotDto {
  productId: string
  drafts: EmailDraftRowDto[]
  pendingHighLeadIds: string[]
  stats: {
    total: number
    pendingReview: number
    pendingHigh: number
    totalDraftFiles?: number
  }
}

export interface EmailDraftsSummaryDto {
  productId: string
  generatedLeadIds: string[]
  total: number
  newestCreatedAt: string
}

export interface DraftEmailsInput {
  productId: string
  leadIds?: string[]
}

export interface DraftEmailsResult {
  taskId?: string
  ok: boolean
  message: string
  productId?: string
  /** 本次实际起草的线索数；超过上限时已截断 */
  acceptedCount?: number
}

export interface RejectEmailDraftInput {
  productId: string
  leadId: string
  scope?: 'slot' | 'lead'
  recipientKey?: string
}

export interface RejectEmailDraftResult {
  ok: boolean
  message: string
  productId?: string
  leadId?: string
  recipientKey?: string
  scope?: 'slot' | 'lead'
  leadStatus?: string
  remainingDraftCount?: number
}

export interface EmailVariantEditDto {
  type: 'short' | 'professional'
  subject: string
  body: string
}

export interface ApproveEmailDraftInput {
  selectedTo?: string
  expectedVersion?: string
  productId: string
  leadId: string
  recipientKey?: string
  selectedVariant?: 'short' | 'professional'
  variants?: EmailVariantEditDto[]
  subject?: string
  body?: string
}

export interface ApproveEmailDraftResult {
  ok: boolean
  message: string
  productId?: string
  leadId?: string
  recipientKey?: string
  leadStatus?: string
  remainingDraftCount?: number
}

export interface GetEmailDraftSlotInput {
  productId: string
  leadId: string
  recipientKey: string
}

export interface EmailDraftSlotDetailDto {
  draftId?: string
  version?: string
  selectedTo?: string
  outreach?: import('../../electron/mailbox/outreach-types').OutreachBinding
  ok: boolean
  exists: boolean
  message?: string
  productId: string
  leadId: string
  recipientKey: string
  audience: 'company' | 'person'
  email: string
  name: string
  recipientAliases: string[]
  status: string
  language: string
  subject: string
  body: string
  subjectZh: string | null
  bodyZh: string | null
  zhStale?: boolean
  stylePrompt: string | null
  personalizationEvidence: string[]
  draftPath: string
  companyName: string
}

export interface SaveEmailDraftSlotInput {
  selectedTo?: string
  expectedVersion?: string
  productId: string
  leadId: string
  recipientKey: string
  subject: string
  body: string
}

export interface SaveEmailDraftSlotResult {
  ok: boolean
  message: string
  productId?: string
  leadId?: string
  recipientKey?: string
  draftPath?: string
}

export interface GetEmailRecipientPoolInput {
  productId: string
  leadId: string
}

export interface EmailRecipientPoolItemDto {
  recipientKey: string
  kind: 'company' | 'person'
  email: string | null
  emails: string[]
  displayName: string
  title: string | null
  emailLevel: 'generic' | 'personal' | null
  source: 'slot' | 'contacts' | 'people' | 'both'
  hasDraft: boolean
  draftStatus: string | null
}

export interface EmailRecipientPoolResultDto {
  ok: boolean
  message?: string
  productId: string
  leadId: string
  companyName: string
  tier: string
  leadStatus: string
  score: number | null
  pool: EmailRecipientPoolItemDto[]
  defaultRecipientKey: string
}

export interface DraftEmailSlotInput {
  productId: string
  leadId: string
  audience: 'company' | 'person'
  email?: string
  recipientKey?: string
}

export interface DraftEmailSlotResult {
  taskId?: string
  ok: boolean
  message: string
  productId?: string
  leadId?: string
  recipientKey?: string
}

export interface GenerateEmailDraftZhInput {
  productId: string
  leadId: string
  recipientKey?: string
}

export interface GenerateEmailDraftZhResult {
  taskId?: string
  ok: boolean
  message: string
  productId?: string
  leadId?: string
  recipientKey?: string
}

export type AgentPreflightKind =
  | 'extract-profile'
  | 'expand-keywords'
  | 'discover-leads'
  | 'discover-leads-r2'
  | 'discover-leads-r3'
  | 'score-and-dedupe'
  | 'draft-email'
  | 'enrich-lead-contacts'

export interface AgentPreflightCheck {
  id: string
  label: string
  ok: boolean
  detail?: string
}

export interface AgentPreflightResult {
  ok: boolean
  message: string
  checks: AgentPreflightCheck[]
}

export interface AgentPreflightOptions {
  requireBuiltinBrowser?: boolean
}

export type BuiltinBrowserMode = 'hidden' | 'thumbnail' | 'expanded'

export interface BuiltinBrowserUiState {
  alive: boolean
  visible: boolean
  mode: BuiltinBrowserMode
  title: string
  url: string
}

export interface BuiltinBrowserSlot {
  x: number
  y: number
  width: number
  height: number
  visible: boolean
  browserKey: string
}

export interface BuiltinBrowserTabSnapshot {
  browserKey: string
  title: string
  url: string
  origin: 'user' | 'task'
  taskId: string | null
  canGoBack: boolean
  canGoForward: boolean
}

export interface BuiltinBrowserTabsPayload {
  tabs: BuiltinBrowserTabSnapshot[]
  focusKey: string | null
}

export interface MainViewLayoutPrefs {
  ratios: { pipeline: number; main: number; agent: number }
  pipelineCollapsed: boolean
  agentCollapsed: boolean
  fill: 'none' | 'main' | 'agent'
  beforeFill: {
    ratios: { pipeline: number; main: number; agent: number }
    pipelineCollapsed: boolean
    agentCollapsed: boolean
  } | null
}

export interface RawLeadContactEditDto {
  type: string
  value: string
  confidence?: string
}

export interface RawLeadSaveInput {
  productId: string
  leadId: string
  company: {
    name?: string
    website?: string
    country?: string
    description?: string
  }
  source: {
    url: string
    type?: string
    snippet?: string
  }
  match_reason: string
  contacts: RawLeadContactEditDto[]
  raw_score?: number | null
}

export interface RawLeadSaveResult {
  ok: boolean
  message: string
  lead?: LeadRowDto
}

export interface SaveLeadIcebreakInput {
  productId: string
  leadId: string
  icebreak: string
}

export interface SaveLeadIcebreakResult {
  ok: boolean
  message: string
  lead?: LeadRowDto
}

export interface SaveScoredPeoplePersonInput {
  id?: string
  name: string
  firstName?: string | null
  lastName?: string | null
  title?: string | null
  roleMatch?: string | null
  matchReason?: string
  email: string
  emailStatus?: string
  confidence?: number
  provider?: 'hunter' | 'manual'
  sources?: LeadPersonSourceDto[]
  enrichedAt?: string
}

export interface SaveScoredPeopleInput {
  productId: string
  leadId: string
  people: SaveScoredPeoplePersonInput[]
}

export interface SaveScoredPeopleResult {
  ok: boolean
  message: string
  lead?: LeadRowDto
}

export interface VerifyPersonEmailInput {
  productId: string
  leadId: string
  personId: string
}

export interface VerifyPersonEmailResult {
  ok: boolean
  message: string
  lead?: LeadRowDto
}

export interface ExportLeadsCsvInput {
  content: string
  defaultFileName: string
}

export interface ExportLeadsCsvResult {
  ok: boolean
  canceled?: boolean
  path?: string
  message: string
}

export interface SaveTextToDownloadsInput {
  suggestedName: string
  content: string
}

export type SaveTextToDownloadsResult =
  | { ok: true; path: string }
  | { ok: false; error: string }

declare global {
  interface Window {
    ftcs?: {
      mailbox: import('../../electron/mailbox/types').MailboxAPI
      platform: NodeJS.Platform
      getAppStatus: () => Promise<AppStatus>
      getSite: () => Promise<SiteSnapshot>
      createSite: (workspaceRoot: string) => Promise<{ ok: boolean; snapshot?: SiteSnapshot; message?: string }>
      adoptSite: (workspaceRoot: string) => Promise<{ ok: boolean; snapshot?: SiteSnapshot; message?: string }>
      openSiteDirectory: (kind: 'project' | 'workspace', workspaceRoot: string) => Promise<{ ok: boolean; message?: string }>
      getSiteRuntime: (root: string) => Promise<SiteRuntimeSnapshot>
      onSiteRuntime: (callback: (snapshot: SiteRuntimeSnapshot) => void) => () => void
      installSiteDependencies: (root: string, reinstall: boolean, thenPreview: boolean) => Promise<{ ok: boolean; message?: string }>
      startSitePreview: (root: string) => Promise<{ ok: boolean; message?: string }>
      setSitePreviewAddress: (root: string, id: string, url: string) => Promise<{ ok: boolean; message?: string }>
      openSitePreview: (root: string, id: string, pageUrl?: string) => Promise<{ ok: boolean; message?: string }>
      buildSite: (root: string) => Promise<{ ok: boolean; message?: string }>
      setSiteOutput: (root: string, output: string) => Promise<{ ok: boolean; message?: string }>
      cancelSiteRun: (root: string, kind: 'install' | 'preview' | 'build', id: string) => Promise<{ ok: boolean; message?: string }>
      openExternal: (url: string) => Promise<{ ok: boolean; message: string }>
      checkAgentPreflight: (
        kind: AgentPreflightKind,
        options?: AgentPreflightOptions,
      ) => Promise<AgentPreflightResult>
      getBuiltinBrowserState: () => Promise<BuiltinBrowserUiState>
      showBuiltinBrowser: () => Promise<BuiltinBrowserUiState>
      onBuiltinBrowserState: (callback: (state: BuiltinBrowserUiState) => void) => () => void
      getBuiltinBrowserTabs: () => Promise<BuiltinBrowserTabsPayload>
      onBuiltinBrowserTabs: (callback: (payload: BuiltinBrowserTabsPayload) => void) => () => void
      openBuiltinBrowserTab: () => Promise<{ key: string }>
      closeBuiltinBrowserTab: (key: string) => Promise<boolean>
      navigateBuiltinBrowser: (key: string, url: string) => Promise<boolean>
      controlBuiltinBrowser: (key: string, action: 'back' | 'forward' | 'reload') => Promise<void>
      setBuiltinBrowserSlot: (slot: BuiltinBrowserSlot) => Promise<void>
      getMainViewLayout: () => Promise<MainViewLayoutPrefs | null>
      setMainViewLayout: (layout: MainViewLayoutPrefs) => Promise<MainViewLayoutPrefs | null>
      startOpenCode: () => Promise<OpenCodeActionResult>
      stopOpenCode: () => Promise<OpenCodeActionResult>
      restartOpenCode: () => Promise<AppStatus>
      reconnectMcp: (name: string) => Promise<OpenCodeActionResult>
      getOpenCodeLogs: () => Promise<string[]>
      getCloudflareState: () => Promise<CloudflareState>
      connectCloudflare: () => Promise<CloudflareState & { ok: boolean; needsPageAuthorization?: boolean }>
      cancelCloudflareAuth: () => Promise<void>
      selectCloudflareAccount: (accountId: string) => Promise<CloudflareState & { ok: boolean }>
      disconnectCloudflare: () => Promise<void>
      getGithubState: () => Promise<{ connected: boolean; checkFailed?: boolean; authorized?: boolean; login?: string; message?: string; installUrl?: string }>
      getSiteSource: (root: string) => Promise<SiteSourceSnapshot>
      onSiteSource: (callback: (snapshot: SiteSourceSnapshot) => void) => () => void
      getSiteRelease: (root: string) => Promise<SiteResult<SiteRelease>>
      getSearchPerformance: (root: string, bindingId: string) => Promise<SiteResult<import('../../shared/search-performance').SavedPerformance>>
      getSearchConsole: (root: string) => Promise<SiteResult<SearchSnapshot>>
      searchConsoleAction: (root: string, revision: number, action: SearchAction) => Promise<SiteResult<SearchSnapshot>>
      onSearchConsoleChanged: (callback: (value: { root: string }) => void) => () => void
      listSiteDomains: (root: string) => Promise<SiteResult<SiteDomains>>
      addSiteDomain: (root: string, name: string, kind: 'root' | 'subdomain') => Promise<SiteResult<{ domain: PagesDomain; subdomain: string }>>
      checkSiteDomain: (root: string, name: string) => Promise<SiteResult<PagesDomain>>
      clearPendingSiteDomain: (root: string) => Promise<SiteResult<void>>
      deleteSiteDomain: (root: string, name: string) => Promise<SiteResult<{ name: string; message: string }>>
      onSiteDomainsChanged: (callback: (value: { root: string }) => void) => () => void
      getAgentSiteRelease: (root: string) => Promise<boolean>
      onSiteRefreshRequested: (callback: (value: { root: string }) => void) => () => void
      onAgentSiteRelease: (callback: (value: { root: string; running: boolean }) => void) => () => void
      prepareSiteRelease: (root: string, id: number, branch: string, acceptReadme: boolean) => Promise<SiteResult<SitePublishPreview>>
      cancelSiteRelease: (root: string) => Promise<SiteResult<void>>
      getSiteReleaseFile: (root: string, id: string, name: string) => Promise<SiteResult<{ text?: string; message?: string }>>
      commitSiteRelease: (root: string, id: string) => Promise<SiteResult<SiteRelease>>
      recoverSiteRelease: (root: string) => Promise<SiteResult<SiteRelease & { recovery: 'matched' | 'unchanged' | 'none' }>>
      listSitePages: (root: string) => Promise<SiteResult<{ accountId: string; projects: PagesProject[] }>>
      createSitePages: (root: string, name: string, nodeVersion: string) => Promise<SiteResult<SiteRelease>>
      clearPendingSitePages: (root: string) => Promise<SiteResult<SiteRelease>>
      bindSitePages: (root: string, name: string) => Promise<SiteResult<SiteRelease>>
      getSitePagesStatus: (root: string) => Promise<SiteResult<PagesStatus>>
      startSiteDeployment: (root: string) => Promise<SiteResult<SiteRelease>>
      clearSitePendingDeployment: (root: string) => Promise<SiteResult<SiteRelease>>
      listGithubRepositories: (root: string) => Promise<{ ok: boolean; repositories?: Array<{ id: number; owner: string; name: string; fullName: string; private: boolean; defaultBranch: string; writeAccess: 'yes' | 'no' | 'unknown'; contentsAccess: 'write' | 'read' | 'none' | 'unknown' }>; message?: string }>
      listGithubBranches: (root: string, id: number) => Promise<{ ok: boolean; branches?: Array<{ name: string; protected: boolean }>; message?: string }>
      createGithubRepository: (root: string, name: string, privateRepo: boolean) => Promise<{ ok: boolean; repository?: { fullName: string }; message?: string }>
      startGithubAuth: () => Promise<{ ok: boolean; message?: string; userCode?: string; verificationUrl?: string; interval?: number }>
      pollGithubAuth: () => Promise<{ status: 'pending' | 'connected' | 'failed'; interval?: number; message?: string; login?: string }>
      cancelGithubAuth: () => Promise<void>
      disconnectGithub: () => Promise<void>
      getAuthSession: () => Promise<AuthSessionSnapshot>
      loginWithOAuth: () => Promise<AuthActionResult>
      cancelOAuthLogin: () => Promise<AuthActionResult>
      logoutOAuth: () => Promise<AuthActionResult>
      openFeedback: () => Promise<AuthActionResult>
      getInboxConfig: () => Promise<import('./inbox').InboxConfig>
      pullInbox: (limit?: number) => Promise<import('./inbox').InboxPullResult>
      ackInbox: (input: {
        messageId: string
        answers?: import('./inbox').InboxAnswer[]
      }) => Promise<import('./inbox').InboxAckResult>
      onAuthChanged: (handler: (session: AuthSessionSnapshot) => void) => () => void
      getSettings: () => Promise<SettingsSnapshot>
      provisionOfficialChannel: (input?: {
        reset?: boolean
      }) => Promise<
        import('./settings').ProvisionOfficialResult & { status?: AppStatus }
      >
      refreshOfficialModels: () => Promise<
        import('./settings').RefreshOfficialModelsResult
      >
      refreshOfficialUsage: () => Promise<
        import('./settings').RefreshOfficialUsageResult
      >
      openOfficialRecharge: () => Promise<
        import('./settings').OpenOfficialRechargeResult
      >
      openOfficialPortal: () => Promise<
        import('./settings').OpenOfficialPortalResult
      >
      applyPlacesOfficialKey: () => Promise<{
        ok: boolean
        needLogin: boolean
        message: string
        queried: boolean
        settings: SettingsSnapshot
      }>
      refreshPlacesOfficialKey: () => Promise<{
        ok: boolean
        needLogin: boolean
        message: string
        queried: boolean
        settings: SettingsSnapshot
      }>
      getOnboardingState: () => Promise<OnboardingState>
      setOnboardingState: (patch: Partial<OnboardingState>) => Promise<OnboardingState>
      getBusinessGuideState: () => Promise<BusinessGuideState>
      markBusinessGuide: (
        disposition: 'completed' | 'skipped',
      ) => Promise<BusinessGuideState>
      probeEnvironment: () => Promise<EnvProbeResult>
      installNode: (options?: { forceReinstall?: boolean }) => Promise<NodeInstallResult>
      onNodeInstallProgress: (handler: (progress: NodeInstallProgress) => void) => () => void
      installOpenCode: (options?: {
        forceReinstall?: boolean
      }) => Promise<OpenCodeInstallResult>
      onOpenCodeInstallProgress: (
        handler: (progress: OpenCodeInstallProgress) => void,
      ) => () => void
      installOfficeCli: () => Promise<OfficeCliInstallResult>
      onOfficeCliInstallProgress: (
        handler: (progress: OfficeCliInstallProgress) => void,
      ) => () => void
      getOfficeCliReady: () => Promise<OfficeCliReadyResult>
      quitApp: () => Promise<{ ok: boolean }>
      getAppVersion: () => Promise<string>
      saveTextToDownloads: (
        input: SaveTextToDownloadsInput,
      ) => Promise<SaveTextToDownloadsResult>
      checkForUpdate: (opts?: { forceNotify?: boolean }) => Promise<UpdateCheckResult>
      snoozeUpdate: () => Promise<{ ok: boolean }>
      dismissUpdate: (version: string) => Promise<{ ok: boolean }>
      getUpdateState: () => Promise<UpdateDownloadState>
      onUpdateProgress: (handler: (state: UpdateDownloadState) => void) => () => void
      onUpdateChecked: (handler: (result: UpdateCheckResult) => void) => () => void
      retryUpdateDownload: () => Promise<UpdateDownloadState>
      installUpdate: () => Promise<{ ok: boolean; message: string }>
      deferUpdate: () => Promise<UpdateDownloadState>
      setWorkflowNotifySuppressed?: (suppressed: boolean) => Promise<void>
      showTaskDoneNotification?: (input: {
        ok: boolean
        body: string
      }) => Promise<boolean>
      listWorkflowSchedules?: () => Promise<import('../../shared/schedule').ScheduleList>
      saveDailySchedule: (context: import('../../shared/schedule').ScheduleContext, settings: import('../../shared/schedule').DailyScheduleSettings) => Promise<void>
      getScheduleHistory: (context: import('../../shared/schedule').ScheduleContext, id: string) => Promise<import('../../electron/tasks/lifecycle').TaskRecord[]>
      openScheduleSession: (context: import('../../shared/schedule').ScheduleContext, id: string, taskId: string, token: string) => Promise<void>
      closeScheduleSession: (token: string) => Promise<void>
      onScheduleSession: (callback: (view: import('../../shared/schedule').SessionViewUpdate) => void) => () => void
      saveWorkflowSchedule?: (
        input: WorkflowScheduleSaveInput,
      ) => Promise<
        | { ok: true; schedule: WorkflowSchedule }
        | { ok: false; message: string }
      >
      deleteWorkflowSchedule?: (
        id: string,
      ) => Promise<{ ok: true } | { ok: false; message: string }>
      markWorkflowScheduleRun?: (input: {
        executionId?: string
        scheduleId: string
        skipped?: boolean
        ok?: boolean
      }) => Promise<{ ok: boolean }>
      onScheduleTrigger?: (
        handler: (payload: ScheduleTriggerPayload) => void,
      ) => () => void
      saveSettings: (
        input: SettingsSaveInput,
      ) => Promise<SettingsSaveResult & { status: AppStatus }>
      setOpenAtLogin?: (
        enabled: boolean,
      ) => Promise<{ ok: boolean; openAtLogin: boolean; message?: string }>
      setBackgroundPreferences: (patch: BackgroundUpdate) => Promise<StartupPreferences>
      onBackgroundPreferences: (callback: (value: StartupPreferences) => void) => () => void
      onClosePrompt: (callback: (id: number | null) => void) => () => void
      answerClosePrompt: (id: number, action: CloseChoice['action'], remember: boolean) => void
      setCloseToTray?: (
        enabled: boolean,
      ) => Promise<{ ok: boolean; closeToTrayEnabled: boolean }>
      setUiTheme?: (
        mode: 'dark' | 'light' | 'system',
      ) => Promise<{ ok: boolean; mode: string; effective: string }>
      setExploreIntensity?: (
        intensity: 'low' | 'medium' | 'high',
      ) => Promise<{ ok: boolean; exploreIntensity: 'low' | 'medium' | 'high' }>
      detectGoogleProxy: () => Promise<{
        ok: boolean
        rule: string
        url: string | null
        message: string
      }>
      testGooglePlaces: (input?: {
        mode?: 'off' | 'system' | 'manual'
        manualProxyUrl?: string
      }) => Promise<{
        ok: boolean
        message: string
        proxyUrl?: string | null
        systemRule?: string
        httpStatus?: number
      }>
      testHunter: () => Promise<{
        ok: boolean
        message: string
        keys: Array<{
          tail: string
          ok: boolean
          message: string
          remaining?: number | null
          resetDate?: string | null
          planName?: string | null
        }>
      }>
      pickWorkspace: () => Promise<{ path: string | null }>
      restartInWorkspace: (dir: string) => Promise<void>
      getPathForFile: (file: File) => string
      listLibrary: (cwd?: string) => Promise<LibrarySnapshot>
      addWebsite: (url: string, cwd?: string) => Promise<LibraryMutationResult>
      deleteWebsite: (relativePath: string, cwd?: string) => Promise<LibraryMutationResult>
      listLibraryDir: (cwd?: string) => Promise<LibraryMutationResult>
      createLibraryFolder: (name: string, cwd?: string) => Promise<LibraryMutationResult>
      uploadLibraryFiles: (cwd?: string) => Promise<LibraryMutationResult>
      importLibraryPaths: (paths: string[], cwd?: string) => Promise<LibraryMutationResult>
      importLibraryFolders: (cwd?: string) => Promise<LibraryMutationResult>
      pasteClipboardFiles: (cwd?: string) => Promise<LibraryMutationResult>
      deleteLibraryEntry: (relativePath: string, cwd?: string) => Promise<LibraryMutationResult>
      renameLibraryEntry: (relativePath: string, newName: string, cwd?: string) => Promise<LibraryMutationResult>
      moveLibraryEntry: (relativePath: string, destDir: string, cwd?: string) => Promise<LibraryMutationResult>
      generateProfile: (input: ProfileGenerateInput) => Promise<ProfileGenerateResult>
      abortProfile: () => Promise<{ ok: boolean }>
      createAgentSession: () => Promise<{ ok: boolean; message: string }>
      claimManualWorkflow: () => Promise<string>
      releaseManualWorkflow: (id: string) => Promise<void>
      ensureDailySuggestions: () => Promise<DailyHomeList | null>
      appendDailySuggestions: (ref: DailyAppendRef) => Promise<DailyHomeList | null>
      retryDailySuggestions: () => Promise<DailyHomeList | null>
      onDailySuggestionsChanged: (handler: () => void) => () => void
      resolveDailySuggestionTarget: (ref: DailyItemRef) => Promise<DailyDestination>
      onOpenDailySuggestion: (handler: (ref: DailyItemRef) => void) => () => void
      setDailySuggestionFeedback: (ref: DailyItemRef, choice: FeedbackChoice) => Promise<{ list: DailyHomeList; conflict: boolean }>
      getDailySuggestions: () => Promise<DailyHomeList | null>
      generateDailySuggestions: () => Promise<import('../../shared/daily-suggestions').SuggestionResult>
      currentAgentSession: () => Promise<string | null>
      pickAgentReferences: () => Promise<ChatReferenceView[]>
      addAgentReference: (input: { kind: 'library' | 'website' | 'profile'; value: string }) => Promise<ChatReferenceView>
      discardAgentReferences: (ids: string[]) => Promise<void>
      sendAgentMessage: (text: string, productId?: string, referenceIds?: string[]) => Promise<{
        ok: boolean
        message: string
        accepted: boolean
      }>
      noteActiveProduct: (productId: string) => Promise<{ ok: boolean }>
      replyQuestion: (input: {
        selections: Array<{ optionLabels: string[]; customText: string }>
      }) => Promise<{ ok: boolean; message: string }>
      replyPermission: (reply: 'once' | 'reject') => Promise<{ ok: boolean; message: string }>
      getProfile: (productId: string) => Promise<ProfileDetail | null>
      listProfiles: () => Promise<ProfileSummary[]>
      saveProfile: (input: ProfileSaveInput) => Promise<ProfileSaveResult>
      deleteProfile: (productId: string) => Promise<ProfileSaveResult>
      createDraftProfile: () => Promise<ProfileSaveResult>
      expandKeywords: (productId: string) => Promise<KeywordsExpandResult>
      getKeywords: (productId: string) => Promise<KeywordExpansionDto | null>
      saveKeywords: (input: KeywordsSaveInput) => Promise<KeywordsSaveResult>
      getExploreR2Sites: () => Promise<{
        ok: boolean
        sites: ExploreR2SiteDto[]
        message?: string
      }>
      setExploreR2SiteEnabled: (
        siteId: string,
        enabled: boolean,
      ) => Promise<{ ok: boolean; sites: ExploreR2SiteDto[]; message?: string }>
      listWorkflowPlans: () => Promise<WorkflowListPlansResult>
      saveWorkflowPlan: (input: WorkflowPlanSaveInput) => Promise<WorkflowSavePlanResult>
      deleteWorkflowPlan: (id: string) => Promise<WorkflowDeletePlanResult>
      listExploreTasks: (productId: string) => Promise<ExploreTasksSnapshotDto>
      startExploreR1: (input: DiscoverLeadsInput) => Promise<DiscoverLeadsResult>
      startExploreR2: (input: DiscoverLeadsInput) => Promise<DiscoverLeadsResult>
      startExploreR3: (input: DiscoverLeadsInput) => Promise<DiscoverLeadsResult>
      listLeads: (productId: string) => Promise<LeadsSnapshotDto>
      saveRawLead: (input: RawLeadSaveInput) => Promise<RawLeadSaveResult>
      saveLeadIcebreak: (input: SaveLeadIcebreakInput) => Promise<SaveLeadIcebreakResult>
      saveScoredPeople: (input: SaveScoredPeopleInput) => Promise<SaveScoredPeopleResult>
      verifyPersonEmail: (
        input: VerifyPersonEmailInput,
      ) => Promise<VerifyPersonEmailResult>
      exportLeadsCsv: (input: ExportLeadsCsvInput) => Promise<ExportLeadsCsvResult>
      scoreAndDedupeLeads: (productId: string) => Promise<ScoreAndDedupeResult>
      listEmailDrafts: (
        productId: string,
        includeLeadId?: string,
      ) => Promise<EmailDraftsSnapshotDto>
      getEmailDraftSlot: (input: GetEmailDraftSlotInput) => Promise<EmailDraftSlotDetailDto>
      saveEmailDraftSlot: (input: SaveEmailDraftSlotInput) => Promise<SaveEmailDraftSlotResult>
      getEmailRecipientPool: (
        input: GetEmailRecipientPoolInput,
      ) => Promise<EmailRecipientPoolResultDto>
      draftEmails: (input: DraftEmailsInput) => Promise<DraftEmailsResult>
      draftEmailSlot: (input: DraftEmailSlotInput) => Promise<DraftEmailSlotResult>
      generateEmailDraftZh: (
        input: GenerateEmailDraftZhInput,
      ) => Promise<GenerateEmailDraftZhResult>
      enrichLeadContacts: (input: {
        productId: string
        leadId?: string
        leadIds?: string[]
        verifyEmails?: boolean
      }) => Promise<{
        ok: boolean
        message: string
        productId?: string
        leadId?: string
        leadIds?: string[]
      }>
      rejectEmailDraft: (input: RejectEmailDraftInput) => Promise<RejectEmailDraftResult>
      approveEmailDraft: (input: ApproveEmailDraftInput) => Promise<ApproveEmailDraftResult>
      taskSnapshot: () => Promise<import('../../electron/tasks/lifecycle').TaskRecord[]>
      launchWorkflowStep: (node: WorkflowNodeId, productId: string, origin: 'workflow' | 'schedule', executionId?: string) => Promise<string>
      onAgentEvent: (handler: (payload: AgentEventPayload) => void) => () => void
      restartSidecar: () => Promise<AppStatus>
      getSidecarLogs: () => Promise<string[]>
    }
  }
}

export {}
