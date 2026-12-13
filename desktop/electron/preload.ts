import type { SearchAction } from '../shared/search-console'
import type { BackgroundUpdate, CloseChoice, StartupPreferences } from '../shared/background-preferences'
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { IPC } from './ipc/types'
import type { CloudflareState, CloudflareAction } from './cloudflare/cloudflare-auth'
import type { GithubState, GithubStart, GithubPoll } from './github/github-auth'
import type { GithubRepository, GithubBranch } from './github/github-repositories'
import type { SiteSnapshot } from './site/site-project'
import type { SiteSourceSnapshot } from './site/site-source-tracker'
import type { ReleaseRecord, ReleaseRecovery, PublishPreview } from './site/site-publish'
import type { PagesProject, PagesStatus } from './cloudflare/cloudflare-pages'
import type { RunKind, SiteRuntimeSnapshot } from './site/site-runtime'
import type { SendFreeDialogueResult } from './opencode/free-dialogue'
import type { ChatReferenceView } from './opencode/chat-references'
import type {
  AgentEventPayload,
  ReplyQuestionInput,
  ReplyQuestionResult,
  ReplyPermissionResult,
  AppStatus,
  OpenCodeActionResult,
  ExploreTasksSnapshotDto,
  KeywordExpansionDto,
  RunReview,
  VersionPage,
  KeywordsExpandResult,
  KeywordsSaveInput,
  KeywordsSaveResult,
  ExploreR2SiteDto,
  DiscoverLeadsInput,
  DiscoverLeadsResult,
  LeadsSnapshotDto,
  RawLeadSaveInput,
  RawLeadSaveResult,
  SaveLeadIcebreakInput,
  SaveLeadIcebreakResult,
  ExportLeadsCsvInput,
  ExportLeadsCsvResult,
  ScoreAndDedupeResult,
  DraftEmailsInput,
  DraftEmailsResult,
  DraftEmailSlotInput,
  DraftEmailSlotResult,
  GenerateEmailDraftZhInput,
  GenerateEmailDraftZhResult,
  EmailDraftsSnapshotDto,
  EmailDraftSlotDetailDto,
  EmailRecipientPoolResultDto,
  GetEmailDraftSlotInput,
  GetEmailRecipientPoolInput,
  SaveEmailDraftSlotInput,
  SaveEmailDraftSlotResult,
  RejectEmailDraftInput,
  RejectEmailDraftResult,
  ApproveEmailDraftInput,
  ApproveEmailDraftResult,
  AgentPreflightKind,
  AgentPreflightOptions,
  AgentPreflightResult,
  BuiltinBrowserSlot,
  BuiltinBrowserTabsPayload,
  BuiltinBrowserUiState,
  MainViewLayout,
  AuthActionResult,
  AuthSessionSnapshot,
  InboxAckResult,
  InboxAnswer,
  InboxConfig,
  InboxPullResult,
  LibraryMutationResult,
  LibrarySnapshot,
  ProfileDetail,
  ProfileGenerateInput,
  ProfileGenerateResult,
  ProfileSaveInput,
  ProfileSaveResult,
  ProfileSummary,
  SettingsSaveInput,
  SettingsSaveResult,
  SettingsSnapshot,
  ProvisionOfficialResult,
  RefreshOfficialModelsResult,
  RefreshOfficialUsageResult,
  OpenOfficialRechargeResult,
  OpenOfficialPortalResult,
  PlacesOfficialIpcResult,
  BusinessGuideState,
  OnboardingState,
  EnvProbeResult,
  NodeInstallProgress,
  NodeInstallResult,
  OpenCodeInstallProgress,
  OpenCodeInstallResult,
  OfficeCliInstallProgress,
  OfficeCliInstallResult,
  OfficeCliReadyResult,
  UpdateCheckResult,
  UpdateDownloadState,
  SaveTextToDownloadsInput,
  SaveTextToDownloadsResult,
  WorkflowDeletePlanResult,
  WorkflowListPlansResult,
  WorkflowPlanSaveInput,
  WorkflowSavePlanResult,
} from './ipc/types'

const mailbox: import('./mailbox/types').MailboxAPI = {
  openTranslationSession: (ctx, account, id, attempt, token) => ipcRenderer.invoke(IPC.MAIL_TRANSLATION_VIEW, ctx, account, id, attempt, token),
  translations: (ctx, account, ids) => ipcRenderer.invoke(IPC.MAIL_TRANSLATIONS, ctx, account, ids),
  translate: (ctx, account, id, retryAttempt) => ipcRenderer.invoke(IPC.MAIL_TRANSLATE, ctx, account, id, retryAttempt),
  cancelTranslation: (ctx, account, id, attempt) => ipcRenderer.invoke(IPC.MAIL_TRANSLATION_CANCEL, ctx, account, id, attempt),
  translationChanged(callback) {
    const listener = (_: Electron.IpcRendererEvent, ...args: Parameters<typeof callback>) => callback(...args)
    ipcRenderer.on(IPC.MAIL_TRANSLATION_CHANGED, listener)
    return () => ipcRenderer.removeListener(IPC.MAIL_TRANSLATION_CHANGED, listener)
  },
  sendReview: (ctx, account, input) => ipcRenderer.invoke(IPC.MAILBOX_REVIEW_SEND, ctx, account, input),
  reviewResult: (ctx, account, slot, request) => ipcRenderer.invoke(IPC.MAILBOX_REVIEW_RESULT, ctx, account, slot, request),
  markRead: (ctx, account, contact, ids) => ipcRenderer.invoke(IPC.MAILBOX_MARK_READ, ctx, account, contact, ids),
  onOpen: callback => {
    const listener = (_event: unknown, target: import('./mailbox/types').MailTarget) => callback(target)
    ipcRenderer.on(IPC.MAILBOX_OPEN, listener)
    return () => ipcRenderer.removeListener(IPC.MAILBOX_OPEN, listener)
  },
  composer: (ctx, account, email, action) => ipcRenderer.invoke(IPC.MAILBOX_COMPOSER, ctx, account, email, action),
  temporaryDrafts: (ctx, account) => ipcRenderer.invoke(IPC.MAILBOX_TEMP_DRAFTS, ctx, account),
  attachment: (ctx, account, message, ordinal, action) => ipcRenderer.invoke(IPC.MAILBOX_ATTACHMENT, ctx, account, message, ordinal, action),
  unreadCount: () => ipcRenderer.invoke(IPC.MAILBOX_UNREAD_COUNT),
  conversations: (ctx,account) => ipcRenderer.invoke(IPC.MAILBOX_CONVERSATIONS,ctx,account),
  timeline: (ctx,account,contact,before,aroundId) => ipcRenderer.invoke(IPC.MAILBOX_TIMELINE,ctx,account,contact,before,aroundId),
  snapshot: () => ipcRenderer.invoke(IPC.MAILBOX_GET),
  act: (ctx, action) => ipcRenderer.invoke(IPC.MAILBOX_ACTION, ctx, action),
  changed: callback => {
    const listener = () => callback()
    ipcRenderer.on(IPC.MAILBOX_CHANGED, listener)
    return () => ipcRenderer.removeListener(IPC.MAILBOX_CHANGED, listener)
  },
}
const api = {
  mailbox,
  platform: process.platform as NodeJS.Platform,
  getAppStatus: (): Promise<AppStatus> => ipcRenderer.invoke(IPC.APP_GET_STATUS),
  getSite: (): Promise<SiteSnapshot> => ipcRenderer.invoke(IPC.SITE_GET),
  getSiteSource: (root: string): Promise<SiteSourceSnapshot> => ipcRenderer.invoke(IPC.SITE_SOURCE_GET, root),
  onSiteSource: (callback: (snapshot: SiteSourceSnapshot) => void): (() => void) => {
    const listener = (_event: unknown, snapshot: SiteSourceSnapshot) => callback(snapshot)
    ipcRenderer.on(IPC.SITE_SOURCE_EVENT, listener)
    return () => ipcRenderer.removeListener(IPC.SITE_SOURCE_EVENT, listener)
  },
  getSiteRelease: (root: string): Promise<{ ok: true; value: ReleaseRecord } | { ok: false; message: string }> => ipcRenderer.invoke(IPC.SITE_RELEASE_GET, root),
  getSearchPerformance: (root: string, bindingId: string) => ipcRenderer.invoke(IPC.SEARCH_PERFORMANCE_GET, root, bindingId),
  getSearchConsole: (root: string) => ipcRenderer.invoke(IPC.SEARCH_CONSOLE_GET, root),
  searchConsoleAction: (root: string, revision: number, action: SearchAction) => ipcRenderer.invoke(IPC.SEARCH_CONSOLE_ACTION, root, revision, action),
  onSearchConsoleChanged: (callback: (value: { root: string }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, value: { root: string }) => callback(value)
    ipcRenderer.on(IPC.SEARCH_CONSOLE_EVENT, listener)
    return () => ipcRenderer.removeListener(IPC.SEARCH_CONSOLE_EVENT, listener)
  },
  listSiteDomains: (root: string) => ipcRenderer.invoke(IPC.SITE_DOMAINS_LIST, root),
  addSiteDomain: (root: string, name: string, kind: 'root' | 'subdomain') => ipcRenderer.invoke(IPC.SITE_DOMAINS_ADD, root, name, kind),
  checkSiteDomain: (root: string, name: string) => ipcRenderer.invoke(IPC.SITE_DOMAINS_CHECK, root, name),
  clearPendingSiteDomain: (root: string) => ipcRenderer.invoke(IPC.SITE_DOMAINS_CLEAR_PENDING, root),
  deleteSiteDomain: (root: string, name: string) => ipcRenderer.invoke(IPC.SITE_DOMAINS_DELETE, root, name),
  onSiteDomainsChanged: (callback: (value: { root: string }) => void): (() => void) => {
    const listener = (_event: unknown, value: { root: string }) => callback(value)
    ipcRenderer.on(IPC.SITE_DOMAINS_EVENT, listener)
    return () => ipcRenderer.removeListener(IPC.SITE_DOMAINS_EVENT, listener)
  },
  onSiteRefreshRequested: (callback: (value: { root: string }) => void): (() => void) => {
    const listener = (_event: unknown, value: { root: string }) => callback(value)
    ipcRenderer.on(IPC.SITE_REFRESH_REQUESTED, listener)
    return () => ipcRenderer.removeListener(IPC.SITE_REFRESH_REQUESTED, listener)
  },
  getAgentSiteRelease: (root: string): Promise<boolean> => ipcRenderer.invoke(IPC.SITE_AGENT_RELEASE_GET, root),
  onAgentSiteRelease: (callback: (value: { root: string; running: boolean }) => void): (() => void) => {
    const listener = (_event: unknown, value: { root: string; running: boolean }) => callback(value)
    ipcRenderer.on(IPC.SITE_AGENT_RELEASE_EVENT, listener)
    return () => ipcRenderer.removeListener(IPC.SITE_AGENT_RELEASE_EVENT, listener)
  },
  prepareSiteRelease: (root: string, id: number, branch: string, acceptReadme: boolean): Promise<{ ok: true; value: PublishPreview } | { ok: false; message: string }> => ipcRenderer.invoke(IPC.SITE_RELEASE_PREPARE, root, id, branch, acceptReadme),
  cancelSiteRelease: (root: string): Promise<{ ok: true; value: void } | { ok: false; message: string }> => ipcRenderer.invoke(IPC.SITE_RELEASE_CANCEL, root),
  getSiteReleaseFile: (root: string, id: string, name: string): Promise<{ ok: true; value: { text?: string; message?: string } } | { ok: false; message: string }> => ipcRenderer.invoke(IPC.SITE_RELEASE_FILE, root, id, name),
  commitSiteRelease: (root: string, id: string): Promise<{ ok: true; value: ReleaseRecord } | { ok: false; message: string }> => ipcRenderer.invoke(IPC.SITE_RELEASE_COMMIT, root, id),
  recoverSiteRelease: (root: string): Promise<{ ok: true; value: ReleaseRecovery } | { ok: false; message: string }> => ipcRenderer.invoke(IPC.SITE_RELEASE_RECOVER, root),
  listSitePages: (root: string): Promise<{ ok: true; value: { accountId: string; projects: PagesProject[] } } | { ok: false; message: string }> => ipcRenderer.invoke(IPC.SITE_PAGES_LIST, root),
  createSitePages: (root: string, name: string, nodeVersion: string): Promise<{ ok: true; value: ReleaseRecord } | { ok: false; message: string }> => ipcRenderer.invoke(IPC.SITE_PAGES_CREATE, root, name, nodeVersion),
  clearPendingSitePages: (root: string): Promise<{ ok: true; value: ReleaseRecord } | { ok: false; message: string }> => ipcRenderer.invoke(IPC.SITE_PAGES_CLEAR_PENDING, root),
  bindSitePages: (root: string, name: string): Promise<{ ok: true; value: ReleaseRecord } | { ok: false; message: string }> => ipcRenderer.invoke(IPC.SITE_PAGES_BIND, root, name),
  getSitePagesStatus: (root: string): Promise<{ ok: true; value: PagesStatus } | { ok: false; message: string }> => ipcRenderer.invoke(IPC.SITE_PAGES_STATUS, root),
  startSiteDeployment: (root: string): Promise<{ ok: true; value: ReleaseRecord } | { ok: false; message: string }> => ipcRenderer.invoke(IPC.SITE_PAGES_DEPLOY, root),
  clearSitePendingDeployment: (root: string): Promise<{ ok: true; value: ReleaseRecord } | { ok: false; message: string }> => ipcRenderer.invoke(IPC.SITE_PAGES_CLEAR_DEPLOYMENT, root),
  createSite: (workspaceRoot: string): Promise<{ ok: boolean; snapshot?: SiteSnapshot; message?: string }> => ipcRenderer.invoke(IPC.SITE_CREATE, workspaceRoot),
  adoptSite: (workspaceRoot: string): Promise<{ ok: boolean; snapshot?: SiteSnapshot; message?: string }> => ipcRenderer.invoke(IPC.SITE_ADOPT, workspaceRoot),
  openSiteDirectory: (kind: 'project' | 'workspace', workspaceRoot: string): Promise<{ ok: boolean; message?: string }> => ipcRenderer.invoke(IPC.SITE_OPEN_DIRECTORY, kind, workspaceRoot),
  getSiteRuntime: (root: string): Promise<SiteRuntimeSnapshot> => ipcRenderer.invoke(IPC.SITE_RUNTIME_GET, root),
  onSiteRuntime: (callback: (snapshot: SiteRuntimeSnapshot) => void): (() => void) => {
    const listener = (_event: unknown, snapshot: SiteRuntimeSnapshot) => callback(snapshot)
    ipcRenderer.on(IPC.SITE_RUNTIME_EVENT, listener)
    return () => ipcRenderer.removeListener(IPC.SITE_RUNTIME_EVENT, listener)
  },
  installSiteDependencies: (root: string, reinstall: boolean, thenPreview: boolean): Promise<{ ok: boolean; message?: string }> => ipcRenderer.invoke(IPC.SITE_RUNTIME_INSTALL, root, reinstall, thenPreview),
  startSitePreview: (root: string): Promise<{ ok: boolean; message?: string }> => ipcRenderer.invoke(IPC.SITE_RUNTIME_PREVIEW, root),
  setSitePreviewAddress: (root: string, id: string, url: string): Promise<{ ok: boolean; message?: string }> => ipcRenderer.invoke(IPC.SITE_RUNTIME_ADDRESS, root, id, url),
  openSitePreview: (root: string, id: string, pageUrl?: string): Promise<{ ok: boolean; message?: string }> => ipcRenderer.invoke(IPC.SITE_RUNTIME_OPEN, root, id, pageUrl),
  buildSite: (root: string): Promise<{ ok: boolean; message?: string }> => ipcRenderer.invoke(IPC.SITE_RUNTIME_BUILD, root),
  setSiteOutput: (root: string, output: string): Promise<{ ok: boolean; message?: string }> => ipcRenderer.invoke(IPC.SITE_RUNTIME_OUTPUT, root, output),
  cancelSiteRun: (root: string, kind: RunKind, id: string): Promise<{ ok: boolean; message?: string }> => ipcRenderer.invoke(IPC.SITE_RUNTIME_CANCEL, root, kind, id),
  openExternal: (url: string): Promise<{ ok: boolean; message: string }> =>
    ipcRenderer.invoke(IPC.APP_OPEN_EXTERNAL, url),
  checkAgentPreflight: (
    kind: AgentPreflightKind,
    options?: AgentPreflightOptions,
  ): Promise<AgentPreflightResult> =>
    ipcRenderer.invoke(IPC.APP_AGENT_PREFLIGHT, kind, options),
  getBuiltinBrowserState: (): Promise<BuiltinBrowserUiState> =>
    ipcRenderer.invoke(IPC.BUILTIN_BROWSER_GET_STATE),
  showBuiltinBrowser: (): Promise<BuiltinBrowserUiState> =>
    ipcRenderer.invoke(IPC.BUILTIN_BROWSER_SHOW),
  onBuiltinBrowserState: (callback: (state: BuiltinBrowserUiState) => void): (() => void) => {
    const listener = (_event: unknown, state: BuiltinBrowserUiState) => callback(state)
    ipcRenderer.on(IPC.BUILTIN_BROWSER_STATE, listener)
    return () => ipcRenderer.removeListener(IPC.BUILTIN_BROWSER_STATE, listener)
  },
  getBuiltinBrowserTabs: (): Promise<BuiltinBrowserTabsPayload> =>
    ipcRenderer.invoke(IPC.BUILTIN_BROWSER_GET_TABS),
  onBuiltinBrowserTabs: (callback: (payload: BuiltinBrowserTabsPayload) => void): (() => void) => {
    const listener = (_event: unknown, payload: BuiltinBrowserTabsPayload) => callback(payload)
    ipcRenderer.on(IPC.BUILTIN_BROWSER_TABS, listener)
    return () => ipcRenderer.removeListener(IPC.BUILTIN_BROWSER_TABS, listener)
  },
  openBuiltinBrowserTab: (): Promise<{ key: string }> => ipcRenderer.invoke(IPC.BUILTIN_BROWSER_OPEN),
  closeBuiltinBrowserTab: (key: string): Promise<boolean> =>
    ipcRenderer.invoke(IPC.BUILTIN_BROWSER_CLOSE, key),
  navigateBuiltinBrowser: (key: string, url: string): Promise<boolean> =>
    ipcRenderer.invoke(IPC.BUILTIN_BROWSER_NAVIGATE, key, url),
  controlBuiltinBrowser: (key: string, action: 'back' | 'forward' | 'reload'): Promise<void> =>
    ipcRenderer.invoke(IPC.BUILTIN_BROWSER_CONTROL, key, action),
  setBuiltinBrowserSlot: (slot: BuiltinBrowserSlot): Promise<void> =>
    ipcRenderer.invoke(IPC.BUILTIN_BROWSER_SET_SLOT, slot),
  getMainViewLayout: (): Promise<MainViewLayout | null> => ipcRenderer.invoke(IPC.LAYOUT_GET),
  setMainViewLayout: (layout: MainViewLayout): Promise<MainViewLayout | null> =>
    ipcRenderer.invoke(IPC.LAYOUT_SET, layout),
  startOpenCode: (): Promise<OpenCodeActionResult> =>
    ipcRenderer.invoke(IPC.OPENCODE_START),
  stopOpenCode: (): Promise<OpenCodeActionResult> =>
    ipcRenderer.invoke(IPC.OPENCODE_STOP),
  restartOpenCode: (): Promise<AppStatus> => ipcRenderer.invoke(IPC.OPENCODE_RESTART),
  reconnectMcp: (name: string): Promise<OpenCodeActionResult> =>
    ipcRenderer.invoke(IPC.OPENCODE_MCP_RECONNECT, name),
  getOpenCodeLogs: (): Promise<string[]> => ipcRenderer.invoke(IPC.OPENCODE_GET_LOGS),
  getCloudflareState: (): Promise<CloudflareState> => ipcRenderer.invoke(IPC.CLOUDFLARE_GET_STATE),
  connectCloudflare: (): Promise<CloudflareAction> => ipcRenderer.invoke(IPC.CLOUDFLARE_CONNECT),
  cancelCloudflareAuth: (): Promise<void> => ipcRenderer.invoke(IPC.CLOUDFLARE_CANCEL),
  selectCloudflareAccount: (accountId: string): Promise<CloudflareAction> => ipcRenderer.invoke(IPC.CLOUDFLARE_SELECT_ACCOUNT, accountId),
  disconnectCloudflare: (): Promise<void> => ipcRenderer.invoke(IPC.CLOUDFLARE_DISCONNECT),
  getGithubState: (): Promise<GithubState> => ipcRenderer.invoke(IPC.GITHUB_GET_STATE),
  listGithubRepositories: (root: string): Promise<{ ok: boolean; repositories?: GithubRepository[]; message?: string }> => ipcRenderer.invoke(IPC.GITHUB_REPOSITORIES, root),
  listGithubBranches: (root: string, id: number): Promise<{ ok: boolean; branches?: GithubBranch[]; message?: string }> => ipcRenderer.invoke(IPC.GITHUB_BRANCHES, root, id),
  createGithubRepository: (root: string, name: string, privateRepo: boolean): Promise<{ ok: boolean; repository?: { fullName: string }; message?: string }> => ipcRenderer.invoke(IPC.GITHUB_CREATE_REPOSITORY, root, name, privateRepo),
  startGithubAuth: (): Promise<GithubStart> => ipcRenderer.invoke(IPC.GITHUB_START_AUTH),
  pollGithubAuth: (): Promise<GithubPoll> => ipcRenderer.invoke(IPC.GITHUB_POLL_AUTH),
  cancelGithubAuth: (): Promise<void> => ipcRenderer.invoke(IPC.GITHUB_CANCEL_AUTH),
  disconnectGithub: (): Promise<void> => ipcRenderer.invoke(IPC.GITHUB_DISCONNECT),
  getAuthSession: (): Promise<AuthSessionSnapshot> =>
    ipcRenderer.invoke(IPC.AUTH_GET_SESSION),
  loginWithOAuth: (): Promise<AuthActionResult> => ipcRenderer.invoke(IPC.AUTH_LOGIN),
  cancelOAuthLogin: (): Promise<AuthActionResult> =>
    ipcRenderer.invoke(IPC.AUTH_CANCEL_LOGIN),
  logoutOAuth: (): Promise<AuthActionResult> => ipcRenderer.invoke(IPC.AUTH_LOGOUT),
  openFeedback: (): Promise<AuthActionResult> =>
    ipcRenderer.invoke(IPC.AUTH_OPEN_FEEDBACK),
  getInboxConfig: (): Promise<InboxConfig> =>
    ipcRenderer.invoke(IPC.INBOX_GET_CONFIG),
  pullInbox: (limit?: number): Promise<InboxPullResult> =>
    ipcRenderer.invoke(IPC.INBOX_PULL, limit),
  ackInbox: (input: {
    messageId: string
    answers?: InboxAnswer[]
  }): Promise<InboxAckResult> => ipcRenderer.invoke(IPC.INBOX_ACK, input),
  onAuthChanged: (handler: (session: AuthSessionSnapshot) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, session: AuthSessionSnapshot) => {
      handler(session)
    }
    ipcRenderer.on(IPC.AUTH_CHANGED, listener)
    return () => {
      ipcRenderer.removeListener(IPC.AUTH_CHANGED, listener)
    }
  },
  getSettings: (): Promise<SettingsSnapshot> => ipcRenderer.invoke(IPC.SETTINGS_GET),
  detectGoogleProxy: (): Promise<import('./ipc/types').GoogleProxyDetectResult> =>
    ipcRenderer.invoke(IPC.SETTINGS_DETECT_GOOGLE_PROXY),
  testGooglePlaces: (input?: {
    mode?: 'off' | 'system' | 'manual'
    manualProxyUrl?: string
  }): Promise<import('./ipc/types').GooglePlacesTestResult> =>
    ipcRenderer.invoke(IPC.SETTINGS_TEST_GOOGLE_PLACES, input),
  testHunter: (): Promise<import('./ipc/types').HunterTestResult> =>
    ipcRenderer.invoke(IPC.SETTINGS_TEST_HUNTER),
  provisionOfficialChannel: (input?: {
    reset?: boolean
  }): Promise<ProvisionOfficialResult & { status?: AppStatus }> =>
    ipcRenderer.invoke(IPC.GATEWAY_PROVISION_OFFICIAL, input ?? {}),
  refreshOfficialModels: (): Promise<RefreshOfficialModelsResult> =>
    ipcRenderer.invoke(IPC.GATEWAY_REFRESH_OFFICIAL_MODELS),
  refreshOfficialUsage: (): Promise<RefreshOfficialUsageResult> =>
    ipcRenderer.invoke(IPC.GATEWAY_REFRESH_OFFICIAL_USAGE),
  openOfficialRecharge: (): Promise<OpenOfficialRechargeResult> =>
    ipcRenderer.invoke(IPC.GATEWAY_OPEN_OFFICIAL_RECHARGE),
  openOfficialPortal: (): Promise<OpenOfficialPortalResult> =>
    ipcRenderer.invoke(IPC.GATEWAY_OPEN_OFFICIAL_PORTAL),
  applyPlacesOfficialKey: (): Promise<PlacesOfficialIpcResult> =>
    ipcRenderer.invoke(IPC.PLACES_OFFICIAL_APPLY),
  refreshPlacesOfficialKey: (): Promise<PlacesOfficialIpcResult> =>
    ipcRenderer.invoke(IPC.PLACES_OFFICIAL_REFRESH),
  getOnboardingState: (): Promise<OnboardingState> =>
    ipcRenderer.invoke(IPC.ONBOARDING_GET_STATE),
  setOnboardingState: (patch: Partial<OnboardingState>): Promise<OnboardingState> =>
    ipcRenderer.invoke(IPC.ONBOARDING_SET_STATE, patch),
  getBusinessGuideState: (): Promise<BusinessGuideState> =>
    ipcRenderer.invoke(IPC.BUSINESS_GUIDE_GET),
  markBusinessGuide: (
    disposition: 'completed' | 'skipped',
  ): Promise<BusinessGuideState> =>
    ipcRenderer.invoke(IPC.BUSINESS_GUIDE_MARK, disposition),
  probeEnvironment: (): Promise<EnvProbeResult> =>
    ipcRenderer.invoke(IPC.ONBOARDING_PROBE_ENV),
  installNode: (options?: { forceReinstall?: boolean }): Promise<NodeInstallResult> =>
    ipcRenderer.invoke(IPC.RUNTIME_INSTALL_NODE, options),
  onNodeInstallProgress: (
    handler: (progress: NodeInstallProgress) => void,
  ): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      progress: NodeInstallProgress,
    ) => {
      handler(progress)
    }
    ipcRenderer.on(IPC.RUNTIME_INSTALL_NODE_PROGRESS, listener)
    return () => {
      ipcRenderer.removeListener(IPC.RUNTIME_INSTALL_NODE_PROGRESS, listener)
    }
  },
  installOpenCode: (
    options?: { forceReinstall?: boolean },
  ): Promise<OpenCodeInstallResult> =>
    ipcRenderer.invoke(IPC.RUNTIME_INSTALL_OPENCODE, options),
  onOpenCodeInstallProgress: (
    handler: (progress: OpenCodeInstallProgress) => void,
  ): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      progress: OpenCodeInstallProgress,
    ) => {
      handler(progress)
    }
    ipcRenderer.on(IPC.RUNTIME_INSTALL_OPENCODE_PROGRESS, listener)
    return () => {
      ipcRenderer.removeListener(IPC.RUNTIME_INSTALL_OPENCODE_PROGRESS, listener)
    }
  },
  installOfficeCli: (): Promise<OfficeCliInstallResult> =>
    ipcRenderer.invoke(IPC.RUNTIME_INSTALL_OFFICECLI),
  onOfficeCliInstallProgress: (
    handler: (progress: OfficeCliInstallProgress) => void,
  ): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      progress: OfficeCliInstallProgress,
    ) => {
      handler(progress)
    }
    ipcRenderer.on(IPC.RUNTIME_INSTALL_OFFICECLI_PROGRESS, listener)
    return () => {
      ipcRenderer.removeListener(IPC.RUNTIME_INSTALL_OFFICECLI_PROGRESS, listener)
    }
  },
  getOfficeCliReady: (): Promise<OfficeCliReadyResult> =>
    ipcRenderer.invoke(IPC.RUNTIME_OFFICECLI_READY),
  quitApp: (): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC.APP_QUIT),
  getAppVersion: (): Promise<string> => ipcRenderer.invoke(IPC.APP_GET_VERSION),
  saveTextToDownloads: (
    input: SaveTextToDownloadsInput,
  ): Promise<SaveTextToDownloadsResult> =>
    ipcRenderer.invoke(IPC.APP_SAVE_TEXT_TO_DOWNLOADS, input),
  checkForUpdate: (opts?: { forceNotify?: boolean }): Promise<UpdateCheckResult> =>
    ipcRenderer.invoke(IPC.UPDATE_CHECK, opts ?? {}),
  snoozeUpdate: (): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC.UPDATE_SNOOZE),
  dismissUpdate: (version: string): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke(IPC.UPDATE_DISMISS, version),
  getUpdateState: (): Promise<UpdateDownloadState> => ipcRenderer.invoke(IPC.UPDATE_STATE),
  onUpdateProgress: (handler: (state: UpdateDownloadState) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: UpdateDownloadState) => {
      handler(state)
    }
    ipcRenderer.on(IPC.UPDATE_PROGRESS, listener)
    return () => {
      ipcRenderer.removeListener(IPC.UPDATE_PROGRESS, listener)
    }
  },
  onUpdateChecked: (handler: (result: UpdateCheckResult) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, result: UpdateCheckResult) => {
      handler(result)
    }
    ipcRenderer.on(IPC.UPDATE_CHECKED, listener)
    return () => {
      ipcRenderer.removeListener(IPC.UPDATE_CHECKED, listener)
    }
  },
  retryUpdateDownload: (): Promise<UpdateDownloadState> => ipcRenderer.invoke(IPC.UPDATE_RETRY),
  installUpdate: (): Promise<{ ok: boolean; message: string }> =>
    ipcRenderer.invoke(IPC.UPDATE_INSTALL),
  deferUpdate: (): Promise<UpdateDownloadState> => ipcRenderer.invoke(IPC.UPDATE_DEFER),
  setWorkflowNotifySuppressed: (suppressed: boolean): Promise<void> =>
    ipcRenderer.invoke(IPC.NOTIFY_SET_WORKFLOW_SUPPRESSED, suppressed),
  showTaskDoneNotification: (input: {
    ok: boolean
    body: string
  }): Promise<boolean> => ipcRenderer.invoke(IPC.NOTIFY_SHOW_TASK_DONE, input),
  listWorkflowSchedules: (): Promise<import('../shared/schedule').ScheduleList> => ipcRenderer.invoke(IPC.SCHEDULE_LIST),
  saveDailySchedule: (context: import('../shared/schedule').ScheduleContext, settings: import('../shared/schedule').DailyScheduleSettings) =>
    ipcRenderer.invoke(IPC.DAILY_SCHEDULE_SAVE, context, settings),
  getScheduleHistory: (context: import('../shared/schedule').ScheduleContext, id: string) =>
    ipcRenderer.invoke(IPC.SCHEDULE_HISTORY, context, id),
  openScheduleSession: (context: import('../shared/schedule').ScheduleContext, id: string, taskId: string, token: string) =>
    ipcRenderer.invoke(IPC.SESSION_VIEW_OPEN, context, id, taskId, token),
  closeScheduleSession: (token: string) => ipcRenderer.invoke(IPC.SESSION_VIEW_CLOSE, token),
  onScheduleSession: (callback: (view: import('../shared/schedule').SessionViewUpdate) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, view: import('../shared/schedule').SessionViewUpdate) => callback(view)
    ipcRenderer.on(IPC.SESSION_VIEW_UPDATE, listener)
    return () => ipcRenderer.removeListener(IPC.SESSION_VIEW_UPDATE, listener)
  },
  saveWorkflowSchedule: (
    input: import('./schedule/workflow-schedule-types').WorkflowScheduleSaveInput,
  ): Promise<
    | { ok: true; schedule: import('./schedule/workflow-schedule-types').WorkflowSchedule }
    | { ok: false; message: string }
  > => ipcRenderer.invoke(IPC.SCHEDULE_SAVE, input),
  deleteWorkflowSchedule: (
    id: string,
  ): Promise<{ ok: true } | { ok: false; message: string }> =>
    ipcRenderer.invoke(IPC.SCHEDULE_DELETE, id),
  markWorkflowScheduleRun: (input: {
    executionId?: string
    scheduleId: string
    skipped?: boolean
    ok?: boolean
  }): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC.SCHEDULE_MARK_RUN, input),
  onScheduleTrigger: (
    handler: (payload: {
      scheduleId: string
      productId: string
      planId: string
      reason: 'due'
    }) => void,
  ): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: {
        scheduleId: string
        productId: string
        planId: string
        reason: 'due'
      },
    ) => {
      handler(payload)
    }
    ipcRenderer.on(IPC.SCHEDULE_TRIGGER, listener)
    ipcRenderer.send(IPC.SCHEDULE_RENDERER_READY, true)
    return () => {
      ipcRenderer.removeListener(IPC.SCHEDULE_TRIGGER, listener)
      ipcRenderer.send(IPC.SCHEDULE_RENDERER_READY, false)
    }
  },
  saveSettings: (
    input: SettingsSaveInput,
  ): Promise<SettingsSaveResult & { status: AppStatus }> =>
    ipcRenderer.invoke(IPC.SETTINGS_SAVE, input),
  setOpenAtLogin: (
    enabled: boolean,
  ): Promise<{ ok: boolean; openAtLogin: boolean; message?: string }> =>
    ipcRenderer.invoke(IPC.SETTINGS_SET_OPEN_AT_LOGIN, enabled),
  setBackgroundPreferences: (patch: BackgroundUpdate): Promise<StartupPreferences> =>
    ipcRenderer.invoke(IPC.SETTINGS_SET_BACKGROUND, patch),
  onBackgroundPreferences: (callback: (value: StartupPreferences) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, value: StartupPreferences) => callback(value)
    ipcRenderer.on(IPC.BACKGROUND_CHANGED, handler)
    return () => ipcRenderer.removeListener(IPC.BACKGROUND_CHANGED, handler)
  },
  onClosePrompt: (callback: (id: number | null) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, id: number | null) => callback(id)
    ipcRenderer.on(IPC.CLOSE_PROMPT, handler)
    ipcRenderer.send(IPC.CLOSE_PROMPT)
    return () => ipcRenderer.removeListener(IPC.CLOSE_PROMPT, handler)
  },
  answerClosePrompt: (id: number, action: CloseChoice['action'], remember: boolean) =>
    ipcRenderer.send(IPC.CLOSE_PROMPT_REPLY, id, action, remember),
  setCloseToTray: (
    enabled: boolean,
  ): Promise<{ ok: boolean; closeToTrayEnabled: boolean }> =>
    ipcRenderer.invoke(IPC.SETTINGS_SET_CLOSE_TO_TRAY, enabled),
  setUiTheme: (
    mode: 'dark' | 'light' | 'system',
  ): Promise<{ ok: boolean; mode: string; effective: string }> =>
    ipcRenderer.invoke(IPC.SETTINGS_SET_UI_THEME, mode),
  setExploreIntensity: (
    intensity: 'low' | 'medium' | 'high',
  ): Promise<{ ok: boolean; exploreIntensity: 'low' | 'medium' | 'high' }> =>
    ipcRenderer.invoke(IPC.SETTINGS_SET_EXPLORE_INTENSITY, intensity),
  restartInWorkspace: (dir: string): Promise<void> => ipcRenderer.invoke(IPC.SETTINGS_RESTART_WORKSPACE, dir),
  pickWorkspace: (): Promise<{ path: string | null }> =>
    ipcRenderer.invoke(IPC.SETTINGS_PICK_WORKSPACE),
  getPathForFile: (file: File): string => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },
  listLibrary: (cwd = ''): Promise<LibrarySnapshot> =>
    ipcRenderer.invoke(IPC.LIBRARY_LIST, cwd),
  addWebsite: (url: string, cwd = ''): Promise<LibraryMutationResult> =>
    ipcRenderer.invoke(IPC.LIBRARY_ADD_WEBSITE, url, cwd),
  deleteWebsite: (relativePath: string, cwd = ''): Promise<LibraryMutationResult> =>
    ipcRenderer.invoke(IPC.LIBRARY_DELETE_WEBSITE, relativePath, cwd),
  listLibraryDir: (cwd = ''): Promise<LibraryMutationResult> =>
    ipcRenderer.invoke(IPC.LIBRARY_LIST_DIR, cwd),
  createLibraryFolder: (name: string, cwd = ''): Promise<LibraryMutationResult> =>
    ipcRenderer.invoke(IPC.LIBRARY_MKDIR, { cwd, name }),
  uploadLibraryFiles: (cwd = ''): Promise<LibraryMutationResult> =>
    ipcRenderer.invoke(IPC.LIBRARY_UPLOAD_FILES, cwd),
  importLibraryPaths: (paths: string[], cwd = ''): Promise<LibraryMutationResult> =>
    ipcRenderer.invoke(IPC.LIBRARY_IMPORT_PATHS, { cwd, paths }),
  importLibraryFolders: (cwd = ''): Promise<LibraryMutationResult> =>
    ipcRenderer.invoke(IPC.LIBRARY_IMPORT_FOLDERS, cwd),
  pasteClipboardFiles: (cwd = ''): Promise<LibraryMutationResult> =>
    ipcRenderer.invoke(IPC.LIBRARY_PASTE_CLIPBOARD, cwd),
  deleteLibraryEntry: (relativePath: string, cwd = ''): Promise<LibraryMutationResult> =>
    ipcRenderer.invoke(IPC.LIBRARY_DELETE_ENTRY, { relativePath, cwd }),
  renameLibraryEntry: (relativePath: string, newName: string, cwd = ''): Promise<LibraryMutationResult> =>
    ipcRenderer.invoke(IPC.LIBRARY_RENAME, { relativePath, newName, cwd }),
  moveLibraryEntry: (relativePath: string, destDir: string, cwd = ''): Promise<LibraryMutationResult> =>
    ipcRenderer.invoke(IPC.LIBRARY_MOVE, { relativePath, destDir, cwd }),
  generateProfile: (input: ProfileGenerateInput): Promise<ProfileGenerateResult> =>
    ipcRenderer.invoke(IPC.PROFILE_GENERATE, input),
  abortProfile: (): Promise<{ ok: boolean }> => ipcRenderer.invoke(IPC.PROFILE_ABORT),
  createAgentSession: (): Promise<{ ok: boolean; message: string }> => ipcRenderer.invoke(IPC.AGENT_CREATE_SESSION),
  claimManualWorkflow: (): Promise<string> => ipcRenderer.invoke(IPC.WORKFLOW_CLAIM),
  releaseManualWorkflow: (id: string) => ipcRenderer.invoke(IPC.WORKFLOW_RELEASE, id),
  ensureDailySuggestions: () => ipcRenderer.invoke(IPC.DAILY_SUGGESTIONS_ENSURE),
  onOpenDailySuggestion: (handler: (ref: import('../shared/daily-suggestions').DailyItemRef) => void) => {
    let subscribed = true
    const take = async () => {
      const ref = await ipcRenderer.invoke(IPC.DAILY_SUGGESTIONS_OPEN)
      if (subscribed && ref) handler(ref)
    }
    ipcRenderer.on(IPC.DAILY_SUGGESTIONS_OPEN, take)
    void take()
    return () => { subscribed = false; ipcRenderer.removeListener(IPC.DAILY_SUGGESTIONS_OPEN, take) }
  },
  appendDailySuggestions: (ref: import('../shared/daily-suggestions').DailyAppendRef) =>
    ipcRenderer.invoke(IPC.DAILY_SUGGESTIONS_APPEND, ref),
  retryDailySuggestions: () => ipcRenderer.invoke(IPC.DAILY_SUGGESTIONS_RETRY),
  onDailySuggestionsChanged: (handler: () => void) => {
    const listener = () => handler()
    ipcRenderer.on(IPC.DAILY_SUGGESTIONS_CHANGED, listener)
    return () => { ipcRenderer.removeListener(IPC.DAILY_SUGGESTIONS_CHANGED, listener) }
  },
  resolveDailySuggestionTarget: (ref: import('../shared/daily-suggestions').DailyItemRef) =>
    ipcRenderer.invoke(IPC.DAILY_SUGGESTIONS_RESOLVE, ref),
  setDailySuggestionFeedback: (ref: import('../shared/daily-suggestions').DailyItemRef, choice: import('../shared/daily-suggestions').FeedbackChoice) =>
    ipcRenderer.invoke(IPC.DAILY_SUGGESTIONS_FEEDBACK, ref, choice),
  getDailySuggestions: () => ipcRenderer.invoke(IPC.DAILY_SUGGESTIONS_GET),
  generateDailySuggestions: () => ipcRenderer.invoke(IPC.DAILY_SUGGESTIONS_GENERATE),
  currentAgentSession: (): Promise<string | null> => ipcRenderer.invoke(IPC.AGENT_CURRENT_SESSION),
  pickAgentReferences: (): Promise<ChatReferenceView[]> => ipcRenderer.invoke(IPC.AGENT_PICK_REFERENCES),
  addAgentReference: (input: { kind: 'library' | 'website' | 'profile'; value: string }): Promise<ChatReferenceView> => ipcRenderer.invoke(IPC.AGENT_ADD_REFERENCE, input),
  discardAgentReferences: (ids: string[]): Promise<void> => ipcRenderer.invoke(IPC.AGENT_DISCARD_REFERENCES, ids),
  sendAgentMessage: (text: string, productId?: string, referenceIds: string[] = []): Promise<SendFreeDialogueResult> =>
    ipcRenderer.invoke(IPC.AGENT_SEND_MESSAGE, text, productId, referenceIds),
  noteActiveProduct: (productId: string): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke(IPC.AGENT_NOTE_PRODUCT, productId),
  replyQuestion: (input: ReplyQuestionInput): Promise<ReplyQuestionResult> =>
    ipcRenderer.invoke(IPC.AGENT_REPLY_QUESTION, input),
  replyPermission: (reply: 'once' | 'reject'): Promise<ReplyPermissionResult> =>
    ipcRenderer.invoke(IPC.AGENT_REPLY_PERMISSION, reply),
  getProfile: (productId: string): Promise<ProfileDetail | null> =>
    ipcRenderer.invoke(IPC.PROFILE_GET, productId),
  listProfiles: (): Promise<ProfileSummary[]> => ipcRenderer.invoke(IPC.PROFILE_LIST),
  saveProfile: (input: ProfileSaveInput): Promise<ProfileSaveResult> =>
    ipcRenderer.invoke(IPC.PROFILE_SAVE, input),
  deleteProfile: (productId: string): Promise<ProfileSaveResult> =>
    ipcRenderer.invoke(IPC.PROFILE_DELETE, productId),
  createDraftProfile: (): Promise<ProfileSaveResult> =>
    ipcRenderer.invoke(IPC.PROFILE_CREATE_DRAFT),
  expandKeywords: (productId: string): Promise<KeywordsExpandResult> =>
    ipcRenderer.invoke(IPC.KEYWORDS_EXPAND, productId),
  getKeywords: (productId: string, version?: string): Promise<KeywordExpansionDto | null> =>
    ipcRenderer.invoke(IPC.KEYWORDS_GET, productId, version),
  keywordHistory: (productId: string, before?: string): Promise<VersionPage> =>
    ipcRenderer.invoke(IPC.KEYWORDS_HISTORY, productId, before),
  queryReview: (productId: string, runId: string): Promise<RunReview> =>
    ipcRenderer.invoke(IPC.QUERY_REVIEW, productId, runId),
  saveKeywords: (input: KeywordsSaveInput): Promise<KeywordsSaveResult> =>
    ipcRenderer.invoke(IPC.KEYWORDS_SAVE, input),
  getExploreR2Sites: (): Promise<{
    ok: boolean
    sites: ExploreR2SiteDto[]
    message?: string
  }> => ipcRenderer.invoke(IPC.EXPLORATION_GET_R2_SITES),
  setExploreR2SiteEnabled: (
    siteId: string,
    enabled: boolean,
  ): Promise<{ ok: boolean; sites: ExploreR2SiteDto[]; message?: string }> =>
    ipcRenderer.invoke(IPC.EXPLORATION_SET_R2_SITE_ENABLED, { siteId, enabled }),
  listWorkflowPlans: (): Promise<WorkflowListPlansResult> =>
    ipcRenderer.invoke(IPC.WORKFLOW_LIST_PLANS),
  saveWorkflowPlan: (input: WorkflowPlanSaveInput): Promise<WorkflowSavePlanResult> =>
    ipcRenderer.invoke(IPC.WORKFLOW_SAVE_PLAN, input),
  deleteWorkflowPlan: (id: string): Promise<WorkflowDeletePlanResult> =>
    ipcRenderer.invoke(IPC.WORKFLOW_DELETE_PLAN, id),
  listExploreTasks: (productId: string): Promise<ExploreTasksSnapshotDto> =>
    ipcRenderer.invoke(IPC.EXPLORATION_LIST_TASKS, productId),
  startExploreR1: (input: DiscoverLeadsInput): Promise<DiscoverLeadsResult> =>
    ipcRenderer.invoke(IPC.EXPLORATION_START_R1, input),
  startExploreR2: (input: DiscoverLeadsInput): Promise<DiscoverLeadsResult> =>
    ipcRenderer.invoke(IPC.EXPLORATION_START_R2, input),
  startExploreR3: (input: DiscoverLeadsInput): Promise<DiscoverLeadsResult> =>
    ipcRenderer.invoke(IPC.EXPLORATION_START_R3, input),
  listLeads: (productId: string): Promise<LeadsSnapshotDto> =>
    ipcRenderer.invoke(IPC.LEADS_LIST, productId),
  saveRawLead: (input: RawLeadSaveInput): Promise<RawLeadSaveResult> =>
    ipcRenderer.invoke(IPC.LEADS_SAVE_RAW, input),
  saveLeadIcebreak: (input: SaveLeadIcebreakInput): Promise<SaveLeadIcebreakResult> =>
    ipcRenderer.invoke(IPC.LEADS_SAVE_ICEBREAK, input),
  saveScoredPeople: (
    input: import('./ipc/types').SaveScoredPeopleInput,
  ): Promise<import('./ipc/types').SaveScoredPeopleResult> =>
    ipcRenderer.invoke(IPC.LEADS_SAVE_PEOPLE, input),
  verifyPersonEmail: (
    input: import('./ipc/types').VerifyPersonEmailInput,
  ): Promise<import('./ipc/types').VerifyPersonEmailResult> =>
    ipcRenderer.invoke(IPC.LEADS_VERIFY_PERSON_EMAIL, input),
  exportLeadsCsv: (input: ExportLeadsCsvInput): Promise<ExportLeadsCsvResult> =>
    ipcRenderer.invoke(IPC.LEADS_EXPORT_CSV, input),
  scoreAndDedupeLeads: (productId: string): Promise<ScoreAndDedupeResult> =>
    ipcRenderer.invoke(IPC.LEADS_SCORE_AND_DEDUPE, productId),
  listEmailDrafts: (
    productId: string,
    includeLeadId?: string,
  ): Promise<EmailDraftsSnapshotDto> =>
    ipcRenderer.invoke(IPC.EMAIL_DRAFT_LIST, productId, includeLeadId),
  getEmailDraftSlot: (input: GetEmailDraftSlotInput): Promise<EmailDraftSlotDetailDto> =>
    ipcRenderer.invoke(IPC.EMAIL_DRAFT_GET, input),
  saveEmailDraftSlot: (input: SaveEmailDraftSlotInput): Promise<SaveEmailDraftSlotResult> =>
    ipcRenderer.invoke(IPC.EMAIL_DRAFT_SAVE, input),
  getEmailRecipientPool: (
    input: GetEmailRecipientPoolInput,
  ): Promise<EmailRecipientPoolResultDto> =>
    ipcRenderer.invoke(IPC.EMAIL_RECIPIENT_POOL, input),
  draftEmails: (input: DraftEmailsInput): Promise<DraftEmailsResult> =>
    ipcRenderer.invoke(IPC.EMAIL_DRAFT_GENERATE, input),
  draftEmailSlot: (input: DraftEmailSlotInput): Promise<DraftEmailSlotResult> =>
    ipcRenderer.invoke(IPC.EMAIL_DRAFT_GENERATE_SLOT, input),
  generateEmailDraftZh: (
    input: GenerateEmailDraftZhInput,
  ): Promise<GenerateEmailDraftZhResult> =>
    ipcRenderer.invoke(IPC.EMAIL_DRAFT_GENERATE_ZH, input),
  enrichLeadContacts: (
    input: import('./ipc/types').EnrichLeadContactsInput,
  ): Promise<import('./ipc/types').EnrichLeadContactsResult> =>
    ipcRenderer.invoke(IPC.LEADS_ENRICH_CONTACTS, input),
  rejectEmailDraft: (input: RejectEmailDraftInput): Promise<RejectEmailDraftResult> =>
    ipcRenderer.invoke(IPC.EMAIL_DRAFT_REJECT, input),
  approveEmailDraft: (input: ApproveEmailDraftInput): Promise<ApproveEmailDraftResult> =>
    ipcRenderer.invoke(IPC.EMAIL_DRAFT_APPROVE, input),
  taskSnapshot: () => ipcRenderer.invoke(IPC.TASK_SNAPSHOT),
  launchWorkflowStep: (node: string, productId: string, origin: string, executionId?: string) => ipcRenderer.invoke(IPC.WORKFLOW_LAUNCH_STEP, node, productId, origin, executionId),
  onAgentEvent: (handler: (payload: AgentEventPayload) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: AgentEventPayload) => {
      handler(payload)
    }
    ipcRenderer.on(IPC.AGENT_EVENT, listener)
    return () => {
      ipcRenderer.removeListener(IPC.AGENT_EVENT, listener)
    }
  },
  restartSidecar: (): Promise<AppStatus> => ipcRenderer.invoke(IPC.OPENCODE_RESTART),
  getSidecarLogs: (): Promise<string[]> => ipcRenderer.invoke(IPC.OPENCODE_GET_LOGS),
}

contextBridge.exposeInMainWorld('ftcs', api)

export type FtcsDesktopApi = typeof api
