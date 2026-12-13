/** Locale bundles for the Agent Team presets page and composer control. */

import type { TeamPresetImportFailure } from '../preset-transfer.ts'
import type { TeamExecutionState, TeamSkillAssetView } from '../types.ts'
import type { DefaultsRestore, TeamPresetsFormIssue, TeamSelectionFailure } from './team-presets-controller.ts'

/** Locale keys this plugin renders. */
export type TeamPresetsLocaleKey =
  | 'nav' | 'title' | 'description'
  | 'newTeam' | 'duplicate' | 'remove' | 'removeMember'
  | 'teamList' | 'emptyTeams' | 'emptySelection' | 'memberCount'
  | 'teamName' | 'teamNamePlaceholder' | 'teamDescription'
  | 'captain' | 'captainHint' | 'members' | 'addMember' | 'membersHint'
  | 'agentName' | 'agentNamePlaceholder' | 'agentColor' | 'agentDescription'
  | 'route' | 'routeInherit' | 'provider' | 'model' | 'effort' | 'effortDefault'
  | 'captainModelHint' | 'captainFollowsSession' | 'modelsPartial' | 'modelsFailed'
  | 'tools' | 'toolsHint' | 'toolMode' | 'toolsDefault' | 'toolsCustom'
  | 'toolsAllHint' | 'toolsEmpty' | 'toolsScoped' | 'toolsSelectAll' | 'toolsClear' | 'toolsRemove'
  | 'toolsUnavailable' | 'toolsLoading' | 'toolsFailed' | 'toolsNoCatalog' | 'toolsCaptainOnly'
  | 'toolsGroupPresets' | 'toolsGroupMcp' | 'toolsGroupOther' | 'toolsInvert'
  | 'toolsSearch' | 'toolsSearchEmpty' | 'toolsSearchHint'
  | 'composerMissing' | 'composerMissingHint'
  | 'systemPrompt' | 'systemPromptPlaceholder' | 'systemPromptHint'
  | 'promptWarnBraces'
  | 'save' | 'saving' | 'saveFailed' | 'discard' | 'unsaved' | 'readOnly' | 'unavailable'
  | 'sectionLoading'
  | 'formIssueSettingsUnavailable' | 'formIssueNamespaceMissing' | 'formIssueSchemaRejected'
  | 'selectionUnavailable' | 'selectionRefused' | 'selectionFailed'
  | 'teamNameRequired'
  | 'externalUpdateOne' | 'externalUpdateMany'
  | 'externalUpdateOverriddenOne' | 'externalUpdateOverriddenMany'
  | 'executionBusy' | 'executionBusyShared' | 'executionIdle' | 'executionUnknown'
  | 'executionPtcOverridden'
  | 'externalAddedOne' | 'externalAddedMany'
  | 'externalRemovedOne' | 'externalRemovedMany'
  | 'externalRemovedEditedOne' | 'externalRemovedEditedMany'
  | 'back' | 'backToList' | 'editCaptain' | 'editMember' | 'teamSections' | 'agentSections'
  | 'modelSection' | 'promptSection' | 'toolsSection' | 'identitySection'
  | 'emptyMembers' | 'inheritSession' | 'deleteAgent' | 'roleCaptain' | 'roleMember'
  | 'composerTitle' | 'composerNone' | 'composerHint'
  | 'trigger' | 'loading' | 'unavailable' | 'roster' | 'model' | 'open' | 'current'
  | 'memberStatus.running' | 'memberStatus.inactive'
  | 'presetMemberBadge' | 'presetMemberBadgeHint'
  | 'tasks' | 'empty' | 'owner' | 'unowned' | 'blockedBy' | 'writeScopes' | 'ready' | 'blocked'
  | 'task.expand' | 'task.collapse' | 'status.pending' | 'status.in_progress' | 'status.completed'
  | 'importPreset' | 'exportPreset' | 'importNote' | 'importConfirm' | 'cancel' | 'close'
  | 'restoreDefaults' | 'restoreDefaultsHint' | 'defaultsRestored' | 'defaultsUnchanged'
  | 'restoreMissingHint'
  | 'importConflictTitle' | 'importTeamConflict' | 'importTeamReplace' | 'importTeamRename' | 'importNewTeamName'
  | 'importCaptainConflict' | 'importCaptainReplace' | 'importCaptainRename'
  | 'importMemberConflict' | 'importMemberReplace' | 'importMemberRename'
  | 'importPreviewTitle' | 'importDraftNote' | 'importSkillDeclarations' | 'importSkillCatalog'
  | 'importTargetRewrite' | 'importTargetRewriteHint'
  | 'importSkillUnknown' | 'importSkillRoleMissing' | 'importSkillRoleAmbiguous' | 'importSkillCatalogIgnored'
  | 'importSkillEligible' | 'importSkillAssetMissing' | 'importSkillLibraryUnavailable' | 'importSkillLocalOverride'
  | 'importInvalidJson' | 'importInvalidFormat' | 'importUnsupportedVersion' | 'importUnsupportedFields'
  | 'importDuplicateMembers' | 'importTooManyMembers' | 'importTooLarge' | 'importInvalidMetadata'
  // Team Skills panel copy.
  | 'skillsEmpty'
  | 'skillsImport'
  | 'skillsNew'
  | 'skillsSave'
  | 'skillsDelete'
  | 'skillsAssign'
  | 'skillsUnassign'
  | 'skillsBuiltinList'
  | 'skillsFiles'
  | 'skillsBindings'
  | 'skillsNamePlaceholder'
  | 'skillsDescriptionPlaceholder'
  | 'skillsRoot'
  | 'skillsRefresh'
  | 'tabTeams' | 'tabSkills' | 'tabLinks' | 'tabAdvisors' | 'tabGlobal'
  | 'watchdogLabel' | 'watchdogDescription' | 'watchdogUnavailable' | 'watchdogSaved' | 'watchdogSaveFailed'
  | 'reuseLabel' | 'reuseDescription' | 'reuseUnavailable' | 'reuseSaved' | 'reuseSaveFailed'
  | 'reuseNext' | 'reuseNextOff' | 'reuseNone'
  // Model-menu Advisory team gate.
  | 'advisoryLabel' | 'advisoryOn' | 'advisoryOff' | 'advisoryDescription'
  | 'advisoryFailed' | 'advisorySaveFailed'
  // Advisor settings and model-menu routes.
  | 'advisorRoute' | 'advisorRouteUnset' | 'advisorEnabled'
  | 'advisorModeTitle' | 'advisorModeHint'
  | 'advisorModeTool' | 'advisorModeToolHint'
  | 'advisorModeProactive' | 'advisorModeProactiveHint'
  | 'advisorSaved' | 'advisorSaveFailed' | 'advisorUnavailable'
  | 'advisorRow.title' | 'advisorRow.preparing' | 'advisorRow.running' | 'advisorRow.failed'
  | 'advisorRow.advisorFallback' | 'advisorRow.advice' | 'advisorRow.inspect'
  | 'advisorRow.waitingSlow' | 'advisorRow.elapsedSeconds' | 'advisorRow.elapsedMinutes'
  | 'advisorRow.elapsedMinutesSeconds'
  | 'advisorRow.noConcerns' | 'advisorRow.truncated' | 'advisorRow.timedOut'
  | 'advisorRow.cancelled' | 'advisorRow.contextOverflow' | 'advisorRow.unavailable'
  | 'advisorRow.disabled' | 'advisorRow.rejected'
  | 'advisorRow.copyCode' | 'advisorRow.copiedCode' | 'advisorRow.codeBlock'
  | 'advisorRow.wrapCode' | 'advisorRow.unwrapCode' | 'advisorRow.footnotes'
  // Card-patch integrations page copy.
  | 'patchIntro' | 'patchUnavailable'
  | 'patchStateAbsent' | 'patchStateUnsupported' | 'patchStatePristine' | 'patchStatePatched' | 'patchStateForeign'
  | 'patchUnsupportedReason'
  | 'patchActive' | 'patchSupported' | 'patchInstalledVersion' | 'patchSource'
  | 'patchPendingHint' | 'patchApplying' | 'patchWaiting' | 'patchInstall' | 'patchUninstall' | 'patchWorking'
  | 'patchInstallTitle' | 'patchUninstallTitle' | 'patchInstallBody' | 'patchUninstallBody'
  | 'patchPackage' | 'patchFile'
  | 'patchInstalledOk' | 'patchRemovedOk' | 'patchRefused'
  | 'skillsScan' | 'skillsScanHint' | 'skillsScanSummary' | 'skillsScanEmpty'
  | 'skillsScanImported' | 'skillsScanExisting' | 'skillsScanUpdated' | 'skillsScanInvalid' | 'skillsScanSourceMissing'
  | 'skillsScanMissingSkill' | 'skillsScanInvalidFrontmatter' | 'skillsScanInvalidName'
  | 'skillsScanMissingDescription' | 'skillsScanTooLarge' | 'skillsScanSymlink'
  | 'skillsScanNotDirectory' | 'skillsScanUnreadable' | 'skillsScanDuplicate'
  | 'skillsScanInstallRefused' | 'skillsScanBuiltinNameConflict' | 'skillsScanCopyNameConflict'
  | 'skillsScanDuplicateSourceName' | 'skillsScanSourceMissingReason' | 'skillsScanSourceChanged'
  | 'skillsInboxChanges' | 'skillsInboxNew' | 'skillsInboxUpdated' | 'skillsIgnoredDependencyFields'
  | 'skillsOpenScanFolder' | 'skillsCopyScanFolder'
  | 'skillsScanFolderOpened' | 'skillsScanFolderCopied' | 'skillsScanFolderCopyFailed'
  | 'skillsOverride'
  | 'skillsReset'
  | 'skillsBody' | 'skillsHint'
  | 'skillsAssignTitle' | 'skillsAssignHint' | 'skillsAssignEmpty' | 'skillsUnavailable'
  | 'skillsAssignSearch' | 'skillsAssignSearchEmpty'
  | 'skillsFilterBinding' | 'skillsFilterBindingAll' | 'skillsFilterBindingBound' | 'skillsFilterBindingUnbound'
  | 'skillsFilterNoMatch'
  | 'skillsNameClash'
  | 'skillsNameClashBody'
  | 'skillsBlockedAssign'
  | 'skillsMcpUnverified'
  | 'skillsDeclared' | 'skillsFound' | 'skillsMissing'
  | 'categoryRename'
  | 'categoryUp'
  | 'categoryDown'
  | 'categoryManagePage' | 'categoryTitle' | 'categorySub' | 'categoryTeams' | 'categorySave' | 'categoryRemove'
  | 'categoryNote'
  | 'categoryManage'
  | 'categoryFold'
  | 'categoryName'
  | 'categoryAdd'
  | 'categoryEmpty'
  | 'categoryOf'
  | 'categoryNone'
  | 'metadataTitle'
  | 'metadataOnlyDisplay'
  | 'metadataNote'
  | 'metadataFold'
  | 'metadataUnfold'
  | 'metadataSummary'
  | 'metadataTags'
  | 'metadataTagsHint'
  | 'metadataUseCases'
  | 'metadataQuickPrompts'
  | 'metadataNotes'
  | 'filterSource' | 'filterCategory' | 'filterNoCategory'
  | 'listSearch'
  | 'listAll'
  | 'listBuiltin'
  | 'listCustom'
  | 'seriesDevelopment'
  | 'seriesWorkModes'
  | 'listMatched'
  | 'listNoInject'
  | 'listNoMatch'
  | 'listResultCount'
  | 'restoreConfirmTitle' | 'restoreConfirmBody' | 'restoreConfirmAction'
  | 'composeTitle'
  | 'composeClose'
  | 'composeSearch'
  | 'composeAll'
  | 'composeFilterCategory' | 'composeCategoryAll' | 'composeUncategorized'
  | 'composeNoneSub'
  | 'composeSeriesDev'
  | 'composeSeriesModes'
  | 'composeEmpty'
  | 'composePanelTitle' | 'composePanelCaptain' | 'composePanelMembers' | 'composePanelSessionModel'
  | 'composePanelCaptainHint' | 'composePanelSoloHint' | 'composePanelEmptyMembers' | 'composePanelNoId'
  | 'composerMissingMember'
  | 'originBuiltin' | 'originCustom' | 'originOverride'
  | 'skillsTitle'
  | 'skillsSub'
  | 'skillsNote'
  | 'skillsOpenFolder'
  | 'skillsOpenAssetFolder'
  | 'skillsSearch'
  | 'skillsAll'
  | 'skillsBuiltin'
  | 'skillsCustom'
  | 'skillsBound'
  | 'skillsResources'
  | 'skillsSaveFile'
  | 'skillsEditable'
  | 'skillsReadonly'
  | 'skillsMakeCopy' | 'skillsMakeCopyTitle' | 'skillsMakeCopySwitchBindings' | 'skillsMakeCopySwitchIssue'
  | 'skillsResetCopy'
  | 'skillsNoBinding'
  | 'skillsUnbind'
  | 'skillsDeps'
  | 'skillsNoDeps'
  | 'skillsDeleteTitle'
  | 'skillsDeleteBody'
  | 'skillsDeleteBlocked'
  | 'skillsDeleteBoundWarning'
  | 'skillsDeleteBuiltinWarning'
  | 'skillsCancel'
  | 'skillsConfirm'
  | 'skillsName'
  | 'skillsDesc'
  | 'skillsNewTitle'
  | 'skillsVersion'
  | 'skillsOverrideOn'
  | 'skillAgentLeaderCommunication'
  | 'skillLeaderMediumTaskWorkflow'
  | 'skillLeaderLongTaskOrchestration'
  | 'skillLeaderWorkerContinuity'
  | 'skillAgentSubagentOrchestration'
  | 'skillFullstackAdvisor'
  | 'skillExecutorShortTaskWorkflow'
  | 'skillGithubRepositoryPresentation'
  | 'skillGitReleaseHygiene'
  | 'skillGrilling'
  | 'skillResearch'
  | 'skillFrontendEngineeringWorkflow'
  | 'skillBackendArchitectureWorkflow'
  | 'skillIndependentCodeReviewWorkflow'
  | 'skillsCategoryAll'
  | 'skillsCategoryWorkflow'
  | 'skillsCategoryDelivery'
  | 'skillsCategoryMethod'
  | 'skillsCategoryCustom'
  | 'skillsFilterEmpty'

/** Locale namespace owned by this plugin. */
export const NS = 'settings.agentTeamPresets'

/** English copy. */
export const en: Record<TeamPresetsLocaleKey, string> = {
  nav: 'Agent team presets',
  title: 'Agent team presets',
  description: 'Manage reusable named agent teams. Pick a team in the conversation and its captain takes over the session on the model you already chose, summoning members by name; each member runs with its own prompt, model, reasoning effort, and tools.',
  newTeam: 'New team',
  duplicate: 'Duplicate',
  remove: 'Delete team',
  removeMember: 'Remove member',
  teamList: 'Teams',
  emptyTeams: 'No team configured yet. Create one, then select it in the composer.',
  emptySelection: 'Select a team to edit it.',
  memberCount: 'members',
  teamName: 'Team name',
  teamNamePlaceholder: 'Feature build team',
  teamDescription: 'What this team is for',
  captain: 'Captain',
  captainHint: 'The captain replaces this session: its system prompt becomes the session prompt and its tool scope scopes the session tools. It leads on the model the session already selected, so a Team never changes your model.',
  members: 'Members',
  addMember: 'Add member',
  membersHint: 'Members are templates. The captain summons one by name with spawn_team_member, and the member runs with the prompt, model, reasoning effort, and tools below.',
  agentName: 'Name',
  agentNamePlaceholder: 'reviewer',
  agentColor: 'Color',
  agentDescription: 'Description',
  route: 'Model',
  routeInherit: 'Follow the session',
  provider: 'Provider',
  effort: 'Reasoning effort',
  effortDefault: 'Model default',
  captainModelHint: 'The captain leads on the model this session already selected. Pick that model in the composer; a Team never changes it.',
  captainFollowsSession: 'Session model',
  modelsPartial: 'Some providers did not answer, so their models are missing from this list. Reopen this page to read them again.',
  modelsFailed: 'The provider catalogue could not be read at all, so no model can be offered here. The route already stored for this agent is kept.',
  tools: 'Allowed tools',
  toolMode: 'Tool permissions',
  toolsDefault: 'Default: all tools',
  toolsCustom: 'Custom allowed tools',
  toolsHint: 'Only checked configurable tools are allowed.',
  toolsAllHint: 'Adds no tool restriction. Your custom selections are kept when you switch modes.',
  toolsEmpty: 'No tools selected: all configurable tools are disabled.',
  toolsScoped: 'Custom mode also controls agent-local Team tools: select the coordination tools this role needs. General code and ordinary delegation are disabled; preset-managed creation stays available only when selected.',
  toolsNoCatalog: 'This deployment exposes no configurable tools.',
  toolsCaptainOnly: 'Captain only: a member selecting it is still refused by the Team service.',
  toolsGroupPresets: 'This plugin (Agent Team presets)',
  toolsGroupMcp: 'MCP server',
  toolsGroupOther: 'Other (native Harness and third-party plugin tools)',
  toolsInvert: 'Invert',
  toolsSearch: 'Search tools by name, description, or group',
  toolsSearchHint: 'A keyword narrows what the groups below show; it never changes what is already checked.',
  toolsSearchEmpty: 'No tool matches this keyword',
  toolsSelectAll: 'Select all',
  toolsClear: 'Clear',
  toolsRemove: 'Remove',
  toolsUnavailable: 'Unavailable saved tools — remove these before applying custom permissions.',
  toolsLoading: 'Loading tools…',
  toolsFailed: 'The tool list could not be read; only the tools already chosen are shown.',
  systemPrompt: 'System prompt',
  systemPromptPlaceholder: 'You are…',
  systemPromptHint: 'Registered as a prompt section template: complete {{variable}} groups interpolate against registered prompt variables, and an unknown variable fails the request.',
  promptWarnBraces: 'This text contains a {{…}} group. DSH interpolates it against registered prompt variables and fails the request on an unknown name.',
  back: 'Back',
  backToList: 'All teams',
  editCaptain: 'Edit captain',
  editMember: 'Edit member',
  teamSections: 'What this team contains',
  agentSections: 'How this agent runs',
  modelSection: 'Model',
  promptSection: 'System prompt',
  toolsSection: 'Tools',
  identitySection: 'Identity',
  emptyMembers: 'No member yet. Add one, then tell the captain to summon it by name.',
  inheritSession: 'Follow the session',
  deleteAgent: 'Delete this agent',
  roleCaptain: 'Captain',
  roleMember: 'Member',
  save: 'Save',
  saving: 'Saving…',
  saveFailed: 'The host did not accept these values; your edits are kept.',
  discard: 'Discard',
  unsaved: 'Unsaved changes',
  teamNameRequired: 'A Team needs a name before it can be saved: {teams}.',
  externalUpdateOne: 'Team {team} was updated outside this page; the saved version is shown now.',
  externalUpdateMany: '{count} teams were updated outside this page ({teams}); the saved versions are shown now.',
  externalUpdateOverriddenOne: 'Your unsaved changes to {team} were replaced.',
  externalUpdateOverriddenMany: 'Your unsaved changes to {count} of them were replaced ({teams}).',
  externalAddedOne: 'Team {team} was added outside this page and joined your draft.',
  externalAddedMany: '{count} teams were added outside this page and joined your draft ({teams}).',
  externalRemovedOne: 'Team {team} was deleted outside this page and removed from your draft.',
  externalRemovedMany: '{count} teams were deleted outside this page and removed from your draft ({teams}).',
  externalRemovedEditedOne: 'Your unsaved changes to {team} were dropped with it.',
  externalRemovedEditedMany: 'Your unsaved changes to {count} of them were dropped with them.',
  executionBusy: 'This team is running a task right now. A change to its purpose, roles, prompts, roster, or tool policy takes effect before its next team task; a member\'s model route applies to the next member it summons, including in this task.',
  executionBusyShared: 'The preset is shared by every session that selected it: an idle session adopts a definition change right away, and a session in a running team task adopts it before its next one.',
  executionIdle: 'No session is running this team\'s task, so a save takes effect right away.',
  executionUnknown: 'Whether this team is running a task cannot be confirmed right now. A definition change does not affect a task already in progress; a member\'s model route applies to the next member summoned.',
  executionPtcOverridden: 'This session\'s Agent preset asks for PTC batch calling. This team\'s strict custom tool policy is applied with native tool calling, so its allowed tools are called directly and the general-purpose code transport stays denied.',
  readOnly: 'This deployment stores settings read-only.',
  unavailable: 'The Agent team presets plugin is not loaded, so it cannot be configured right now.',
  sectionLoading: 'Reading the Team configuration from the Host…',
  formIssueSettingsUnavailable: 'This page is not backed by a Host settings document, so Teams cannot be stored from here.',
  formIssueNamespaceMissing: 'This deployment serves no "agent-team-presets" settings section, so no Team can be stored or selected.',
  formIssueSchemaRejected: 'The Host serves the Team section, but this client refused the value it holds: the stored Teams are shown read-only and a save would be refused.',
  selectionUnavailable: 'No Team selection could be written: the Team settings section is not available in this page.',
  selectionRefused: 'The Host refused the Team selection write.',
  selectionFailed: 'The Team selection write did not complete.',
  trigger: 'Agent team',
  loading: 'Loading team…',
  roster: 'Members',
  'tasks': 'Shared tasks',
  'empty': 'No shared tasks yet. Create them through the conversation.',
  'owner': 'Owner',
  'unowned': 'Unowned',
  'blockedBy': 'Blocked by',
  'writeScopes': 'Write scopes',
  'ready': 'Ready',
  'blocked': 'Blocked by dependencies',
  'task.expand': 'Show more',
  'task.collapse': 'Show less',
  'status.pending': 'Pending',
  'status.in_progress': 'In progress',
  'status.completed': 'Completed',

  model: 'Model',
  open: 'Open member conversation',
  current: 'Current chat',
  'memberStatus.running': 'Running',
  'memberStatus.inactive': 'Inactive',
  presetMemberBadge: 'Preset',
  presetMemberBadgeHint: 'Created from an Agent Team preset',
  composerTitle: 'Team',
  composerNone: 'No preset',
  composerHint: 'Apply one Team preset to this session.',
  composerMissing: 'Missing Team: {team}',
  composerMissingHint: 'This is not No team. An unapplicable selection denies tools; a running task keeps its old policy until idle. Choose a valid Team or No team.',
  importPreset: 'Import preset',
  exportPreset: 'Export',
  importNote: 'A shared document carries names, descriptions, system prompts, colors, display metadata, and built-in skill declarations. Model routes and tool permissions stay local.',
  importDraftNote: 'Import stages the preset as a draft. Save to apply it. Skill defaults respect existing local overrides and manual unbinding.',
  importTargetRewrite: 'These roles are summoned under a different name',
  importTargetRewriteHint: 'A role name is free text, but the summon target is derived from it: it must be lowercase letters, digits and single hyphens, cannot be "lead", and is at most 64 characters. Rename the role to keep its own target, or keep the name and summon it by the target shown here.',
  restoreDefaults: 'Restore built-in presets',
  restoreDefaultsHint: 'Puts every preset this plugin ships back to its shipped name, description, prompts, colors, and roster. The model routes and tool permissions you configured stay as they are, and teams you created yourself are not touched.',
  defaultsRestored: 'Default presets restored in this draft. Save to apply them.',
  defaultsUnchanged: 'The default presets already match what this plugin ships; nothing was staged.',
  restoreMissingHint: 'This deployment was offered the {count} built-in Team presets, but none of them are in the list. Unless you deleted them yourself, click "Restore built-in presets" to bring them back, then save.',
  importConfirm: 'Import',
  cancel: 'Cancel',
  close: 'Close',
  importConflictTitle: 'Resolve import conflicts',
  importTeamConflict: 'A team already uses this name',
  importTeamReplace: 'Replace that team',
  importTeamRename: 'Add as a new team',
  importNewTeamName: 'New team name',
  importCaptainConflict: 'Its captain already uses this name',
  importCaptainReplace: 'Replace that captain',
  importCaptainRename: 'Rename the imported captain',
  importMemberConflict: 'These members already exist in that team',
  importMemberReplace: 'Replace that member',
  importMemberRename: 'Add it renamed',
  importPreviewTitle: 'Review preset import',
  importSkillDeclarations: 'Preset skill declarations',
  importSkillCatalog: 'Built-in team defaults',
  importSkillUnknown: 'Invalid declaration. Only built-in skills are supported.',
  importSkillRoleMissing: 'Invalid declaration. The role does not exist.',
  importSkillRoleAmbiguous: 'Invalid declaration. The role does not resolve to a unique slot.',
  importSkillCatalogIgnored: 'This team ID uses the built-in catalog rules.',
  importSkillEligible: 'Eligible for automatic binding after saving.',
  importSkillAssetMissing: 'The built-in asset is missing. The declaration is kept for automatic binding when the asset becomes available.',
  importSkillLibraryUnavailable: 'Asset availability could not be checked. The declaration is kept.',
  importSkillLocalOverride: 'This role’s existing local override takes precedence.',
  importInvalidJson: 'That file is not valid JSON.',
  importInvalidFormat: 'That file is not a Team preset document.',
  importUnsupportedVersion: 'That document was written by a newer version of this plugin.',
  importUnsupportedFields: 'That document carries fields a shared preset cannot hold, such as a model route or a tool permission.',
  importDuplicateMembers: 'That document names the same member twice.',
  importTooManyMembers: 'That document declares too many members.',
  importTooLarge: 'That file is too large to be a Team preset.',
  importInvalidMetadata: 'That file carries display metadata this release cannot read.',
  skillsEmpty: 'No Team Skill is installed yet.',
  skillsImport: 'Import folder',
  skillsNew: 'New skill',
  skillsSave: 'Save',
  skillsDelete: 'Delete',
  skillsAssign: 'Assign',
  skillsUnassign: 'Remove',
  skillsBuiltinList: 'Built-in skills',
  skillsFiles: 'Files',
  skillsBindings: 'Assigned to',
  skillsNamePlaceholder: 'kebab-case name, e.g. release-notes',
  skillsDescriptionPlaceholder: 'When should this method apply?',
  skillsRoot: 'Private library',
  skillsRefresh: 'Refresh',
  tabLinks: 'Integrations',
  tabAdvisors: 'Advisory team',
  advisoryLabel: 'Start Advisory team consultation',
  advisoryOn: 'On',
  advisoryOff: 'Off',
  advisoryDescription: 'The global switch in Settings makes advisors available; this per-Session gate enables consultation for this conversation.',
  advisoryFailed: 'Could not confirm the Advisory team gate was saved. Try again: {message}',
  advisorySaveFailed: 'Could not confirm the Advisory team gate was saved. Try again.',
  advisorRoute: 'Advisor model route',
  advisorRouteUnset: 'Choose a route',
  advisorEnabled: 'Enable advisor',
  advisorModeTitle: 'Advisor intervention',
  advisorModeHint: 'Choose one intervention mode for Sessions with consultation enabled.',
  advisorModeTool: 'Main Agent calls on demand',
  advisorModeToolHint: 'The main Agent requests a second opinion through the advisor tool.',
  advisorModeProactive: 'Periodic review',
  advisorModeProactiveHint: 'The Runtime schedules reviews automatically; the main Agent does not need to initiate each review.',
  advisorSaved: 'Advisor settings saved.',
  advisorSaveFailed: 'Could not confirm the advisor settings change. Try again.',
  advisorUnavailable: 'This host does not expose the advisor settings.',
  'advisorRow.title': 'Consult advisor',
  'advisorRow.preparing': 'Consulting the advisor',
  'advisorRow.running': 'The advisor is answering',
  'advisorRow.failed': 'The consultation failed',
  'advisorRow.advisorFallback': 'advisor',
  'advisorRow.advice': 'Advice',
  'advisorRow.inspect': 'Inspect',
  'advisorRow.waitingSlow': 'Waiting {elapsed} · up to {limit} min · sending a message interrupts',
  'advisorRow.elapsedSeconds': '{seconds}s',
  'advisorRow.elapsedMinutes': '{minutes}m',
  'advisorRow.elapsedMinutesSeconds': '{minutes}m {seconds}s',
  'advisorRow.noConcerns': 'no concerns',
  'advisorRow.truncated': 'advice truncated',
  'advisorRow.timedOut': 'timed out',
  'advisorRow.cancelled': 'cancelled',
  'advisorRow.contextOverflow': 'context overflow',
  'advisorRow.unavailable': 'unavailable',
  'advisorRow.disabled': 'not enabled for this Session',
  'advisorRow.rejected': 'rejected',
  'advisorRow.copyCode': 'Copy',
  'advisorRow.copiedCode': 'Copied',
  'advisorRow.codeBlock': 'Code',
  'advisorRow.wrapCode': 'Wrap',
  'advisorRow.unwrapCode': 'Unwrap',
  'advisorRow.footnotes': 'Footnotes',
  tabGlobal: 'Global settings',
  watchdogLabel: 'Team Watchdog',
  watchdogDescription: 'Monitors failures in team members and their subagents and notifies the captain. When off, the host handles notifications as usual. Changes are saved immediately.',
  watchdogUnavailable: 'This host does not expose the Team Watchdog setting.',
  watchdogSaved: 'Team Watchdog setting saved.',
  watchdogSaveFailed: 'Could not confirm the Team Watchdog change. Try again.',
  reuseLabel: 'Reuse the last Team choice',
  reuseDescription: 'When on, a new Session starts with the collaboration switch and the Team — or the member you talk to individually — that you used last, so its first message needs no setup. Reopening an existing conversation keeps that conversation\'s own choice, and merely reading one never changes what the next new Session gets. Changes are saved immediately.',
  reuseUnavailable: 'This host does not expose the reuse setting.',
  reuseSaved: 'Reuse setting saved.',
  reuseSaveFailed: 'Could not confirm the reuse change. Try again.',
  reuseNext: 'Next new Session: {value}',
  reuseNextOff: 'Next new Session: collaboration off.',
  reuseNone: 'collaboration on, no Team',
  patchIntro: 'These optional patches mark the subagents a Team created on another plugin\'s cards. Each patch replaces that plugin\'s installed browser bundle with one built from the same source plus a small registration service; the original is kept so the change can be undone.',
  patchUnavailable: 'This session cannot read the integrations state.',
  patchStateAbsent: 'not installed',
  patchStateUnsupported: 'version not supported',
  patchUnsupportedReason: 'installed {installed}, this build supports up to {supported}',
  patchStatePristine: 'not patched',
  patchStatePatched: 'patched',
  patchStateForeign: 'modified by something else',
  patchActive: 'active',
  patchSupported: 'Patch built for',
  patchInstalledVersion: 'Installed version',
  patchSource: 'Built from',
  patchPendingHint: 'Written. The page is loading the new module; this row turns active within a second. If it stays like this, reload the page.',
  patchInstall: 'Install patch',
  patchUninstall: 'Remove patch',
  patchWorking: 'Working…',
  patchApplying: 'Backing up the published bundle and writing the replacement…',
  patchWaiting: 'Waiting for the page to load the new module…',
  patchInstallTitle: 'Install this patch?',
  patchInstallBody: 'The target plugin\'s installed browser bundle is replaced by this plugin\'s build. The original is backed up first, and Remove patch restores it. No restart is needed: the running page reloads that plugin in place.',
  patchUninstallTitle: 'Remove this patch?',
  patchUninstallBody: 'The published browser bundle is restored from this plugin\'s backup, and the backup is then deleted. No restart is needed: the running page drops the replacement in place.',
  patchPackage: 'Package',
  patchFile: 'File replaced',
  patchInstalledOk: 'Patch installed.',
  patchRemovedOk: 'Patch removed.',
  patchRefused: 'Nothing changed.',
  skillsScan: 'Scan import folder',
  skillsScanHint: 'Folder path:',
  skillsScanSummary: 'Scanned {scanned}. Imported {imported}, updated {updated}, unchanged {existing}, missing {missing}, refused {invalid}.',
  skillsScanEmpty: 'No skill folder was found in the import folder.',
  skillsScanImported: 'imported',
  skillsScanExisting: 'unchanged',
  skillsScanUpdated: 'updated',
  skillsScanInvalid: 'refused',
  skillsScanSourceMissing: 'source missing',
  skillsScanMissingSkill: 'missing SKILL.md',
  skillsScanInvalidFrontmatter: 'invalid frontmatter',
  skillsScanInvalidName: 'name is not kebab-case',
  skillsScanMissingDescription: 'missing description',
  skillsScanTooLarge: 'exceeds the size limit',
  skillsScanSymlink: 'contains a symlink',
  skillsScanNotDirectory: 'not a folder',
  skillsScanUnreadable: 'cannot be read',
  skillsScanDuplicate: 'same skill name',
  skillsScanInstallRefused: 'publish refused',
  skillsScanBuiltinNameConflict: 'name matches a built-in skill',
  skillsScanCopyNameConflict: 'name matches an existing local copy',
  skillsScanDuplicateSourceName: 'another source folder declares this skill name',
  skillsScanSourceMissingReason: 'the previously imported source folder is missing',
  skillsScanSourceChanged: 'source changed during the scan. Scan again.',
  skillsInboxChanges: 'Changes in the import folder ({count})',
  skillsInboxNew: 'new skill',
  skillsInboxUpdated: 'update available',
  skillsIgnoredDependencyFields: 'Dependency fields ignored on import ({fields}). Use set_team_skill_dependencies to configure this skill’s dependencies.',
  skillsOpenScanFolder: 'Open scan folder',
  skillsCopyScanFolder: 'Copy scan folder path',
  skillsScanFolderOpened: 'The scan folder is open. Put one skill folder inside it, then scan.',
  skillsScanFolderCopied: 'The scan folder is ready; its path is on the clipboard.',
  skillsScanFolderCopyFailed: 'The scan folder is ready, but the browser blocked the clipboard; use the path shown by the scan result.',
  skillsOverride: 'Create editable copy',
  skillsReset: 'Reset to the built-in version',
  tabTeams: 'Team presets',
  tabSkills: 'Team skills',
  skillsBody: 'SKILL.md body',
  skillsHint: 'Select a skill on the left to see its files and assignments.',
  originBuiltin: 'Built-in',
  originCustom: 'Custom',
  originOverride: 'Local copy',
  skillsTitle: 'Team skills',
  skillsSub: 'Manage the plugin Team Skill library. SKILL.md, scripts, references and assets are kept intact; members bind skills on their own edit pages.',
  skillsNote: 'Team Skills live in the plugin private directory and are not registered as user or project skills. Only an assigned team member discovers them through the plugin scope. Global DSH skills are not managed here.',
  skillsOpenFolder: 'Copy library path',
  skillsOpenAssetFolder: 'Copy this skill\'s folder path',
  skillsSearch: 'Search a team skill by name or description',
  skillsAll: 'All',
  skillsBuiltin: 'Built-in',
  skillsCustom: 'Custom',
  skillsBound: 'bound to',
  skillsResources: 'Resource files',
  skillsSaveFile: 'Save file',
  skillsEditable: 'editable',
  skillsReadonly: 'read-only original',
  skillsMakeCopy: 'Create an editable copy',
  skillsMakeCopyTitle: 'Create an editable copy of {skill}?',
  skillsMakeCopySwitchBindings: 'Switch currently bound roles to the copy ({count})',
  skillsMakeCopySwitchIssue: 'The editable copy was created. Role bindings could not be switched. {issue}',
  skillsResetCopy: 'Reset copy and switch roles back to the built-in skill',
  skillsNoBinding: 'Not assigned to any member yet',
  skillsUnbind: 'Remove',
  skillsDeps: 'MCP and runtime dependencies',
  skillsNoDeps: 'This skill declares no MCP server or runtime dependency.',
  skillsDeleteTitle: 'Delete this team skill?',
  skillsDeleteBody: 'A skill still bound to a member, used by a running task, or required by another skill cannot be deleted; the Host lists why.',
  skillsDeleteBlocked: 'This skill cannot be deleted for the following reasons:',
  skillsDeleteBoundWarning: 'Currently assigned to the following members (unbind first):',
  skillsDeleteBuiltinWarning: 'Built-in original skills are read-only and cannot be deleted.',
  skillsCancel: 'Cancel',
  skillsConfirm: 'Confirm',
  skillsName: 'Skill name (directory name)',
  skillsDesc: 'What does this skill handle?',
  skillsNewTitle: 'New team skill',
  skillsVersion: 'version',
  skillsAssignTitle: 'Team Skill assignment',
  skillsNameClash: 'same name, separate copies',
  skillsNameClashBody: 'These assets reuse one skill name. They never overwrite each other, and this plugin never writes to a global skill',
  skillsBlockedAssign: 'Assignment is refused until these required dependencies exist',
  skillsMcpUnverified: 'These required MCP servers are declared; whether they are connected is decided by the host, not this page',
  skillsDeclared: 'declared',
  categoryManage: 'Manage categories',
  categoryRename: 'Rename',
  categoryManagePage: 'Manage preset categories',
  categoryTitle: 'Team preset categories',
  categorySub: 'Local grouping for this browser only. A category never travels with a preset and never reaches the runtime.',
  categoryTeams: 'teams',
  categorySave: 'Save',
  categoryRemove: 'Delete',
  categoryUp: 'Move up',
  categoryDown: 'Move down',
  categoryNote: 'Local grouping only: it is not exported with the preset and never reaches the runtime.',
  categoryFold: 'Hide categories',
  categoryName: 'New category name',
  categoryAdd: 'Add',
  categoryEmpty: 'No category yet',
  categoryOf: 'Category',
  categoryNone: 'Uncategorised',
  skillsFound: 'found on PATH',
  skillsMissing: 'missing from PATH',
  composeTitle: 'Choose a team',
  metadataTitle: 'Team display metadata',
  metadataOnlyDisplay: 'display only',
  metadataNote: 'This part is never injected into the runtime context. It is used for search, grouping, the Team intro and preset transfer only; it adds no tokens to any prompt.',
  metadataFold: 'Fold',
  metadataUnfold: 'Unfold',
  metadataSummary: 'Summary',
  metadataTags: 'Tags (separate with a half-width comma ,)',
  metadataTagsHint: 'Use a half-width comma, for example: frontend, review, release',
  metadataUseCases: 'Use cases (one per line)',
  metadataQuickPrompts: 'Suggested tasks (one per line)',
  metadataNotes: 'Notes',
  filterSource: 'Team source',
  filterNoCategory: 'No custom category yet — add one under 管理团队预设分类',
  filterCategory: 'Team category',
  listSearch: 'Search name, summary, tags, use cases, suggested tasks',
  listAll: 'All',
  listBuiltin: 'Built-in',
  listCustom: 'Custom',
  seriesDevelopment: 'Development scale',
  seriesWorkModes: 'Work modes',
  listResultCount: 'Found {count} presets',
  restoreConfirmTitle: 'Restore built-in team presets?',
  restoreConfirmBody: 'The presets this plugin ships go back to their initial name, description, system prompt, colors, and member roster. Model routes and tool permissions you configured for them are kept, and teams you created yourself are not touched.',
  restoreConfirmAction: 'Restore built-in presets',
  listMatched: 'Matched',
  listNoInject: 'display metadata is never injected into runtime context',
  listNoMatch: 'No team matches this filter',
  composeClose: 'Close',
  composeSearch: 'Search name, tags, use cases…',
  composeAll: 'All',
  composeFilterCategory: 'Category',
  composeCategoryAll: 'All categories',
  composeUncategorized: 'Uncategorized',
  composeNoneSub: 'This session loads no preset',
  composeSeriesDev: 'Built-in · development',
  composeSeriesModes: 'Built-in · work modes',
  composeEmpty: 'No team matches',
  composePanelTitle: 'Team members',
  composePanelCaptain: 'Captain',
  composePanelMembers: 'Members',
  composePanelSessionModel: 'Session model',
  composePanelCaptainHint: 'The captain takes over this session: its system prompt becomes the session prompt, its tool policy scopes the session tools, and it follows the model you already selected — the team never changes your model.',
  composePanelSoloHint: 'Select a member to talk to it alone: its role card, tool policy, Team Skills, and model route are injected into this session.',
  composePanelEmptyMembers: 'This team has no members yet.',
  composePanelNoId: 'This member has no stable id, so it cannot be selected on its own.',
  composerMissingMember: 'Missing member: {member} (team {team})',
  skillsAssignHint: 'Checked skills belong to this member only. They are discovered through this Agent scope, never globally.',
  skillsAssignEmpty: 'No team skill is installed yet. Add one on the Team skills page.',
  skillsAssignSearch: 'Search skills by name or description',
  skillsAssignSearchEmpty: 'No skill matches this keyword',
  skillsFilterBinding: 'Binding',
  skillsFilterBindingAll: 'All skills',
  skillsFilterBindingBound: 'Bound to this role',
  skillsFilterBindingUnbound: 'Not bound to this role',
  skillsFilterNoMatch: 'No skill matches the current filters.',
  skillsUnavailable: 'the Team Skill library is currently unavailable',
  skillsOverrideOn: 'a local override is active',
  skillAgentLeaderCommunication: 'agent-leader-communication',
  skillLeaderMediumTaskWorkflow: 'leader-medium-task-workflow',
  skillLeaderLongTaskOrchestration: 'leader-long-task-orchestration',
  skillLeaderWorkerContinuity: 'leader-worker-continuity',
  skillAgentSubagentOrchestration: 'agent-subagent-orchestration',
  skillFullstackAdvisor: 'fullstack-advisor',
  skillExecutorShortTaskWorkflow: 'executor-short-task-workflow',
  skillGithubRepositoryPresentation: 'github-repository-presentation',
  skillGitReleaseHygiene: 'git-release-hygiene',
  skillFrontendEngineeringWorkflow: 'frontend-engineering-workflow',
  skillBackendArchitectureWorkflow: 'backend-architecture-workflow',
  skillIndependentCodeReviewWorkflow: 'independent-code-review-workflow',
  skillGrilling: 'grilling',
  skillResearch: 'research',
  skillsCategoryAll: 'All categories',
  skillsCategoryWorkflow: 'Workflow',
  skillsCategoryDelivery: 'Delivery',
  skillsCategoryMethod: 'Method',
  skillsCategoryCustom: 'Custom',
  skillsFilterEmpty: 'No skill in this category.',
}

/** Simplified Chinese copy. */
export const zh: Record<TeamPresetsLocaleKey, string> = {
  nav: '智能体团队预设',
  title: '智能体团队预设',
  description: '管理可复用的命名智能体团队。在对话中选择团队后，队长使用当前选定的模型接管会话，并按名称召唤队员；每位队员使用各自配置的提示词、模型、思考强度和工具。',
  newTeam: '新建团队',
  duplicate: '复制',
  remove: '删除团队',
  removeMember: '删除队员',
  teamList: '团队列表',
  emptyTeams: '还没有配置团队。先新建一个，再到对话框里选择使用。',
  emptySelection: '选择一个团队进行编辑。',
  memberCount: '名队员',
  teamName: '团队名称',
  teamNamePlaceholder: '功能开发团队',
  teamDescription: '团队用途说明',
  captain: '队长',
  captainHint: '队长会接管本会话：队长的系统提示词成为会话提示词、工具权限作用于会话工具。队长使用会话当前已选的模型，团队不会改动你的模型。',
  members: '队员',
  addMember: '添加队员',
  membersHint: '队员是角色模板。队长用 spawn_team_member 按名字召唤，队员以此处配置的提示词、模型、思考强度和工具运行。',
  agentName: '名称',
  agentNamePlaceholder: 'reviewer',
  agentColor: '颜色标记',
  agentDescription: '描述',
  route: '模型',
  routeInherit: '跟随会话',
  provider: '提供商',
  effort: '思考强度',
  effortDefault: '模型默认',
  captainModelHint: '队长使用本会话当前已选的模型。请在对话框里选择该模型；团队不会改动它。',
  captainFollowsSession: '会话模型',
  modelsPartial: '部分提供商没有返回模型列表，下面可能缺少它们的模型。重新打开本页可再次读取。',
  modelsFailed: '完全无法读取提供商模型目录，因此这里无法提供模型选择。该智能体已保存的路由会保留。',
  tools: '可用工具',
  toolMode: '工具权限',
  toolsDefault: '默认所有工具',
  toolsCustom: '自定义可用工具',
  toolsHint: '仅允许使用勾选的可配置工具。',
  toolsAllHint: '不额外限制工具。切换模式不会清除已保存的自定义勾选。',
  toolsEmpty: '未勾选任何工具：禁用全部可配置工具。',
  toolsScoped: '自定义模式同样限制作用域内的团队工具；请勾选该角色需要的协作工具。禁用通用代码和普通委派，预设成员创建也须勾选。',
  toolsNoCatalog: '当前部署没有可配置工具。',
  toolsCaptainOnly: '仅队长可用：队员勾选后仍会被团队服务拒绝。',
  toolsGroupPresets: '本插件（Agent Team presets）',
  toolsGroupMcp: 'MCP 服务器',
  toolsGroupOther: '其他（原生 Harness 与第三方插件工具）',
  toolsInvert: '反选',
  toolsSearch: '搜索工具名称、描述或所属分组',
  toolsSearchHint: '关键字只缩小下方分组的显示范围，不会改变已经勾选的工具。',
  toolsSearchEmpty: '没有匹配该关键字的工具',
  toolsSelectAll: '全选',
  toolsClear: '清空',
  toolsRemove: '移除',
  toolsUnavailable: '以下已保存的工具当前不可用，请先移除再应用自定义权限。',
  toolsLoading: '正在读取工具列表…',
  toolsFailed: '工具列表读取失败，下面只显示已经选中的工具。',
  systemPrompt: '系统提示词',
  systemPromptPlaceholder: '你负责……',
  systemPromptHint: '作为提示词段落模板注册：完整的 {{变量}} 会按已注册的提示词变量插值，未知变量会让请求失败。',
  promptWarnBraces: '这段文本包含 {{…}}。DSH 会按已注册的提示词变量插值，名字未知会让请求失败。',
  back: '返回',
  backToList: '全部团队',
  editCaptain: '编辑队长',
  editMember: '编辑队员',
  teamSections: '这个团队包含什么',
  agentSections: '这个智能体怎么运行',
  modelSection: '模型',
  promptSection: '系统提示词',
  toolsSection: '工具',
  identitySection: '基本信息',
  emptyMembers: '还没有队员。先添加一个，然后让队长按名字召唤它。',
  inheritSession: '跟随会话',
  deleteAgent: '删除该队员',
  roleCaptain: '队长',
  roleMember: '队员',
  save: '保存',
  saving: '保存中…',
  saveFailed: '宿主没有接受这些值，你的修改已保留。',
  discard: '放弃修改',
  unsaved: '有未保存的修改',
  teamNameRequired: '团队名称不能为空，无法保存：{teams}。',
  externalUpdateOne: '团队 {team} 已被外部更新，页面已显示最新保存的版本。',
  externalUpdateMany: '{count} 个团队已被外部更新（{teams}），页面已显示最新保存的版本。',
  externalUpdateOverriddenOne: '你在 {team} 的未保存修改已被覆盖。',
  externalUpdateOverriddenMany: '其中 {count} 个团队的未保存修改已被覆盖（{teams}）。',
  externalAddedOne: '外部新增了团队 {team}，已加入你的草稿。',
  externalAddedMany: '外部新增了 {count} 个团队（{teams}），已加入你的草稿。',
  externalRemovedOne: '团队 {team} 已被外部删除，已从你的草稿移除。',
  externalRemovedMany: '{count} 个团队已被外部删除（{teams}），已从你的草稿移除。',
  externalRemovedEditedOne: '你在 {team} 的未保存修改随之丢失。',
  externalRemovedEditedMany: '其中 {count} 个团队的未保存修改随之丢失。',
  executionBusy: '当前团队正在执行任务。对团队用途、角色、提示词、成员名单或工具权限的修改，将在下一次团队任务开始前生效；队员的模型路由则在下次召唤该队员时生效，进行中的任务同样适用。',
  executionBusyShared: '此预设由多个会话共享：空闲会话立即采用定义修改，执行中的会话在下一次任务前采用。',
  executionIdle: '当前没有会话在执行该团队任务，保存后立即生效。',
  executionUnknown: '无法确认该团队是否正在执行任务。定义修改不会改变进行中的任务；队员的模型路由在下次召唤时生效。',
  executionPtcOverridden: '本会话的 Agent 预设要求 PTC 批量调用。该团队的严格自定义工具权限改用原生工具调用，因此白名单内的工具直接调用，通用代码传输仍被拒绝。',
  readOnly: '本部署的设置为只读。',
  unavailable: '智能体团队插件当前未加载，暂时无法配置。',
  sectionLoading: '正在从宿主读取团队配置…',
  formIssueSettingsUnavailable: '当前页面没有连接宿主设置文档，因此无法在这里保存团队。',
  formIssueNamespaceMissing: '本部署没有提供「agent-team-presets」设置分区，团队无法保存或选择。',
  formIssueSchemaRejected: '宿主提供了团队分区，但客户端拒绝接受其中的存储值：下面只读显示已保存的团队，保存会被拒绝。',
  selectionUnavailable: '无法写入团队选择：当前页面没有可用的团队设置分区。',
  selectionRefused: '宿主拒绝了团队选择写入。',
  selectionFailed: '团队选择写入未完成。',
  trigger: '智能体团队',
  loading: '正在加载团队…',
  roster: '成员',
  'tasks': '共享任务',
  'empty': '暂无共享任务，可以通过对话创建',
  'owner': 'Owner',
  'unowned': '未分配',
  'blockedBy': '依赖',
  'writeScopes': '写入范围',
  'ready': '可开始',
  'blocked': '被依赖阻塞',
  'task.expand': '展开',
  'task.collapse': '收起',
  'status.pending': '待处理',
  'status.in_progress': '进行中',
  'status.completed': '已完成',

  model: '模型',
  open: '打开成员会话',
  current: '当前会话',
  'memberStatus.running': '运行中',
  'memberStatus.inactive': '未运行',
  presetMemberBadge: '预设',
  presetMemberBadgeHint: '由团队预设创建的子代理',
  composerTitle: '团队',
  composerNone: '不加载预设',
  composerHint: '为本会话启用一个团队预设。',
  composerMissing: '团队已失效：{team}',
  composerMissingHint: '这不是“不使用团队”。无法应用时权限保持拒绝；进行中的任务保留旧策略直到空闲。请改选有效团队或“不使用团队”。',
  importPreset: '导入预设',
  exportPreset: '导出',
  importNote: '共享文档携带名称、描述、系统提示词、颜色、展示信息和内置技能声明。模型路由与工具权限保留在本地。',
  importDraftNote: '导入会暂存为草稿，保存后生效。技能默认规则会保留已有的本地副本绑定和手动解绑。',
  importTargetRewrite: '这些角色会用另一个名字被召唤',
  importTargetRewriteHint: '角色名可以自由填写，但召唤 target 由它派生：只能是小写字母、数字和单个连字符，不能是 “lead”，最长 64 字符。改名可保留它自己的 target；保留原名则以这里显示的 target 召唤。',
  restoreDefaults: '恢复内置预设',
  restoreDefaultsHint: '把插件自带的预设全部恢复到出厂的名称、说明、提示词、颜色和成员名单；你为它们配置的模型路由与工具权限保持不变，你自己创建的团队完全不受影响。',
  defaultsRestored: '默认预设已恢复到草稿，保存后生效。',
  defaultsUnchanged: '默认预设与插件出厂状态一致，无需恢复。',
  restoreMissingHint: '这个部署曾经拿到过插件自带的 {count} 个团队预设，但它们现在都不在列表里。如果不是你主动删除的，点「恢复内置预设」可以把它们找回来，然后记得保存。',
  importConfirm: '导入',
  cancel: '取消',
  close: '关闭',
  importConflictTitle: '处理导入冲突',
  importTeamConflict: '已有团队使用了这个名称',
  importTeamReplace: '替换该团队',
  importTeamRename: '重命名后新增',
  importNewTeamName: '新团队名称',
  importCaptainConflict: '该团队的队长已使用这个名称',
  importCaptainReplace: '替换该队长',
  importCaptainRename: '重命名导入的队长',
  importMemberConflict: '该团队已存在这些队员',
  importMemberReplace: '替换该队员',
  importMemberRename: '重命名后新增',
  importPreviewTitle: '预览预设导入',
  importSkillDeclarations: '预设技能声明',
  importSkillCatalog: '内置团队默认技能',
  importSkillUnknown: '声明无效，仅支持插件内置技能。',
  importSkillRoleMissing: '声明无效，找不到该角色。',
  importSkillRoleAmbiguous: '声明无效，无法唯一确定该角色。',
  importSkillCatalogIgnored: '该团队 ID 使用内置团队默认规则。',
  importSkillEligible: '保存后符合自动绑定条件。',
  importSkillAssetMissing: '当前缺少该内置资产。声明会保留，资产可用后可自动补绑。',
  importSkillLibraryUnavailable: '暂时无法核实资产是否可用。声明会保留。',
  importSkillLocalOverride: '该角色已有对应的本地副本绑定，将优先保留。',
  importInvalidJson: '该文件不是合法的 JSON。',
  importInvalidFormat: '该文件不是团队预设文档。',
  importUnsupportedVersion: '该文档由更新版本的插件生成。',
  importUnsupportedFields: '该文档包含共享预设无法携带的字段，例如模型路由或工具权限。',
  importDuplicateMembers: '该文档中有两个队员使用了相同名称。',
  importTooManyMembers: '该文档声明的队员数量过多。',
  importTooLarge: '该文件过大，不像是团队预设。',
  importInvalidMetadata: '该文件包含本版本无法读取的展示信息。',
  skillsEmpty: '还没有安装任何团队技能。',
  skillsImport: '导入文件夹',
  skillsNew: '新建技能',
  skillsSave: '保存',
  skillsDelete: '删除',
  skillsAssign: '分配',
  skillsUnassign: '解除',
  skillsBuiltinList: '插件内置技能',
  skillsFiles: '文件',
  skillsBindings: '已分配给',
  skillsNamePlaceholder: 'kebab-case 名称，例如 release-notes',
  skillsDescriptionPlaceholder: '这个方法在什么情况下适用？',
  skillsRoot: '私有库目录',
  skillsRefresh: '刷新',
  tabLinks: '插件联动',
  tabAdvisors: '顾问团队',
  advisoryLabel: '启动顾问团队咨询',
  advisoryOn: '开启',
  advisoryOff: '关闭',
  advisoryDescription: '设置页全局开关决定顾问是否可用，此开关决定当前会话是否启用咨询。',
  advisoryFailed: '无法确认顾问团队咨询开关是否已保存，请重试：{message}',
  advisorySaveFailed: '无法确认顾问团队咨询开关是否已保存，请重试。',
  advisorRoute: '顾问模型路由',
  advisorRouteUnset: '选择路由',
  advisorEnabled: '启用顾问',
  advisorModeTitle: '顾问介入方式',
  advisorModeHint: '为已开启顾问咨询的会话选择一种介入方式。',
  advisorModeTool: '主模型按需调用',
  advisorModeToolHint: '主 Agent 通过顾问工具主动请求第二意见。',
  advisorModeProactive: '定期审阅',
  advisorModeProactiveHint: 'Runtime 自动安排审查，不需要主 Agent 每次发起。',
  advisorSaved: '顾问设置已保存。',
  advisorSaveFailed: '无法确认顾问设置的更改，请重试。',
  advisorUnavailable: '当前宿主未提供顾问设置。',
  'advisorRow.title': '咨询顾问',
  'advisorRow.preparing': '正在咨询顾问',
  'advisorRow.running': '顾问正在作答',
  'advisorRow.failed': '本次咨询失败',
  'advisorRow.advisorFallback': '顾问',
  'advisorRow.advice': '顾问建议',
  'advisorRow.inspect': '查看轨迹',
  'advisorRow.waitingSlow': '已等 {elapsed} · 最长 {limit} 分钟 · 发送消息可打断',
  'advisorRow.elapsedSeconds': '{seconds} 秒',
  'advisorRow.elapsedMinutes': '{minutes} 分',
  'advisorRow.elapsedMinutesSeconds': '{minutes} 分 {seconds} 秒',
  'advisorRow.noConcerns': '无异议',
  'advisorRow.truncated': '建议被截断',
  'advisorRow.timedOut': '已超时',
  'advisorRow.cancelled': '已取消',
  'advisorRow.contextOverflow': '上下文超出',
  'advisorRow.unavailable': '不可用',
  'advisorRow.disabled': '本会话未开启',
  'advisorRow.rejected': '已拒绝',
  'advisorRow.copyCode': '复制',
  'advisorRow.copiedCode': '已复制',
  'advisorRow.codeBlock': '代码',
  'advisorRow.wrapCode': '换行',
  'advisorRow.unwrapCode': '不换行',
  'advisorRow.footnotes': '脚注',
  tabGlobal: '全局配置',
  watchdogLabel: '团队保活',
  watchdogDescription: '监测团队成员及其下级代理的运行异常，并通知队长。关闭后，宿主照常处理通知。更改立即保存。',
  watchdogUnavailable: '当前宿主未提供团队保活设置。',
  watchdogSaved: '团队保活设置已保存。',
  watchdogSaveFailed: '无法确认团队保活设置是否已保存，请重试。',
  reuseLabel: '沿用上次团队配置',
  reuseDescription: '开启后，新会话会带出最近一次使用的协作开关和团队（或单独对话的成员），可以直接发第一条消息。重新打开已有会话仍保留它自己的选择；单纯查看不会改变下次新会话的默认值。更改立即保存。',
  reuseUnavailable: '当前宿主未提供沿用设置。',
  reuseSaved: '沿用设置已保存。',
  reuseSaveFailed: '无法确认沿用设置是否已保存，请重试。',
  reuseNext: '下次新会话：{value}',
  reuseNextOff: '下次新会话：协作关闭。',
  reuseNone: '协作开启，未选团队',
  patchIntro: '这些可选补丁让其他插件的子代理卡片标出由团队预设创建的子代理。每个补丁用「同一份源码 + 一个很小的注册服务」重建该插件已安装的浏览器包并替换它，原包会被保留，因此随时可以撤回。',
  patchUnavailable: '当前会话无法读取插件联动状态。',
  patchStateAbsent: '未安装',
  patchStateUnsupported: '版本不支持',
  patchUnsupportedReason: '已安装 {installed}，本版本最高适配 {supported}',
  patchStatePristine: '未打补丁',
  patchStatePatched: '已打补丁',
  patchStateForeign: '已被其他改动修改',
  patchActive: '已生效',
  patchSupported: '适配版本',
  patchInstalledVersion: '已安装版本',
  patchSource: '构建来源',
  patchPendingHint: '已写入。页面正在加载新模块，约一秒后本行会变为「已生效」；若一直停在此状态，请刷新页面。',
  patchInstall: '安装补丁',
  patchUninstall: '卸载补丁',
  patchWorking: '处理中…',
  patchApplying: '正在备份原包并写入替换包…',
  patchWaiting: '等待页面加载新模块…',
  patchInstallTitle: '确定安装该补丁？',
  patchInstallBody: '目标插件已安装的浏览器包会被替换为本插件的构建产物。替换前会先备份原包，「卸载补丁」可将其还原。无需重启：当前页面会就地重新加载该插件。',
  patchUninstallTitle: '确定卸载该补丁？',
  patchUninstallBody: '将从本插件的备份还原目标插件发布时的浏览器包，并删除该备份。无需重启：当前页面会就地卸载该替换。',
  patchPackage: '目标插件',
  patchFile: '被替换的文件',
  patchInstalledOk: '补丁已安装。',
  patchRemovedOk: '补丁已卸载。',
  patchRefused: '未做任何修改。',
  skillsScan: '扫描导入目录',
  skillsScanHint: '目录路径：',
  skillsScanSummary: '已扫描 {scanned} 个目录。导入 {imported}，更新 {updated}，无变化 {existing}，来源缺失 {missing}，无法导入 {invalid}。',
  skillsScanEmpty: '导入目录里没有发现技能文件夹。',
  skillsScanImported: '已导入',
  skillsScanExisting: '无变化',
  skillsScanUpdated: '已更新',
  skillsScanInvalid: '无法导入',
  skillsScanSourceMissing: '来源缺失',
  skillsScanMissingSkill: '缺少 SKILL.md',
  skillsScanInvalidFrontmatter: 'frontmatter 格式不正确',
  skillsScanInvalidName: 'name 不符合 kebab-case',
  skillsScanMissingDescription: '缺少 description',
  skillsScanTooLarge: '超出大小限制',
  skillsScanSymlink: '包含符号链接',
  skillsScanNotDirectory: '不是文件夹',
  skillsScanUnreadable: '无法读取',
  skillsScanDuplicate: '技能名重复',
  skillsScanInstallRefused: '发布被拒绝',
  skillsScanBuiltinNameConflict: '与内置技能同名',
  skillsScanCopyNameConflict: '与已有本地副本同名',
  skillsScanDuplicateSourceName: '另一个来源目录已声明此技能名',
  skillsScanSourceMissingReason: '此前导入该技能的来源目录已缺失',
  skillsScanSourceChanged: '来源在扫描期间发生了变化，请重新扫描。',
  skillsInboxChanges: '导入目录有变动（{count}）',
  skillsInboxNew: '新技能',
  skillsInboxUpdated: '有更新',
  skillsIgnoredDependencyFields: '导入时已忽略依赖字段（{fields}）。请使用 set_team_skill_dependencies 配置此技能的依赖。',
  skillsOpenScanFolder: '打开扫描技能目录',
  skillsCopyScanFolder: '复制扫描技能目录',
  skillsScanFolderOpened: '已打开扫描目录。把一个技能文件夹放进去后点扫描即可。',
  skillsScanFolderCopied: '扫描目录已就绪，路径已复制到剪贴板。',
  skillsScanFolderCopyFailed: '扫描目录已就绪，但浏览器拒绝了剪贴板，请使用扫描结果里显示的路径。',
  skillsOverride: '创建可编辑副本',
  skillsReset: '恢复为插件内置版本',
  tabTeams: '团队预设',
  tabSkills: '团队技能',
  skillsBody: 'SKILL.md 正文',
  skillsHint: '在左侧选择一个技能，查看它的文件与分配情况。',
  originBuiltin: '插件内置',
  originCustom: '自定义',
  originOverride: '本地副本',
  skillsTitle: '团队技能配置',
  skillsSub: '独立管理插件 Team Skills 库。完整保留 SKILL.md、scripts、references 和 assets；成员绑定在各自编辑页配置。',
  skillsNote: 'Team Skills 位于插件私有目录，默认不注册为用户级或项目级 Skill。只有获分配的团队成员才能通过插件作用域发现。普通 DSH 全局 Skills 不在这里管理。',
  skillsOpenFolder: '复制库目录路径',
  skillsOpenAssetFolder: '复制该技能目录路径',
  skillsSearch: '搜索团队技能名称或简介',
  skillsAll: '全部',
  skillsBuiltin: '插件内置',
  skillsCustom: '自定义',
  skillsBound: '绑定',
  skillsResources: '资源文件',
  skillsSaveFile: '保存文件内容',
  skillsEditable: '可编辑',
  skillsReadonly: '只读原版',
  skillsMakeCopy: '创建本地可编辑副本',
  skillsMakeCopyTitle: '创建「{skill}」的本地可编辑副本？',
  skillsMakeCopySwitchBindings: '将当前绑定此技能的角色切换到副本（{count}）',
  skillsMakeCopySwitchIssue: '已创建可编辑副本。未能切换角色绑定。{issue}',
  skillsResetCopy: '重置副本并将角色切回内置技能',
  skillsNoBinding: '尚未分配给任何成员',
  skillsUnbind: '解除绑定',
  skillsDeps: 'MCP 及运行环境依赖',
  skillsNoDeps: '此技能未声明 MCP 服务或运行环境依赖。',
  skillsDeleteTitle: '删除这个团队技能？',
  skillsDeleteBody: '仍被成员绑定、被运行中的任务使用，或被其他技能依赖时不能删除；宿主会列出具体原因。',
  skillsDeleteBlocked: '无法删除此技能，原因如下：',
  skillsDeleteBoundWarning: '当前已被以下成员绑定（需先解除绑定）：',
  skillsDeleteBuiltinWarning: '插件内置只读原版不可删除。',
  skillsCancel: '取消',
  skillsConfirm: '确认',
  skillsName: 'Skill 名称（目录名）',
  skillsDesc: '这个技能处理什么任务',
  skillsNewTitle: '新建 Team Skill',
  skillsVersion: '版本',
  skillsAssignTitle: 'Team Skill 分配',
  skillsNameClash: '同名，各自独立',
  skillsNameClashBody: '以下资产共用同一个技能名。它们互不覆盖，插件不会改写任何全局 Skill',
  skillsBlockedAssign: '缺少必需依赖，分配会被拒绝',
  skillsMcpUnverified: '以下 MCP 服务为必需项且已声明；是否已连接由宿主决定，本页无法判断',
  skillsDeclared: '已声明',
  categoryManage: '管理分类',
  categoryRename: '重命名',
  categoryManagePage: '管理团队预设分类',
  categoryTitle: '团队预设分类',
  categorySub: '仅在本机浏览器生效的分组。分类不会随预设导出，也不会进入运行时。',
  categoryTeams: '个团队',
  categorySave: '保存',
  categoryRemove: '删除',
  categoryUp: '上移',
  categoryDown: '下移',
  categoryNote: '仅本地分组：不会随预设导出，也不会进入运行时。',
  categoryFold: '收起分类',
  categoryName: '新分类名称',
  categoryAdd: '添加',
  categoryEmpty: '还没有分类',
  categoryOf: '所属分类',
  categoryNone: '未分类',
  skillsFound: 'PATH 中存在',
  skillsMissing: 'PATH 中缺失',
  composeTitle: '选择团队',
  metadataTitle: '团队展示信息',
  metadataOnlyDisplay: '仅用于展示',
  metadataNote: '这部分不会注入运行时上下文。仅用于搜索、分类、团队介绍及预设导入导出，不会增加任何 Prompt 的 Token。',
  metadataFold: '折叠',
  metadataUnfold: '展开',
  metadataSummary: '团队简介',
  metadataTags: '标签（使用英文逗号 , 分隔）',
  metadataTagsHint: '多个标签请用英文半角逗号，例如：frontend, review, release',
  metadataUseCases: '适用场景（每行一项）',
  metadataQuickPrompts: '推荐任务（每行一项）',
  metadataNotes: '备注',
  filterSource: '团队来源',
  filterNoCategory: '还没有自定义分类，可在「管理团队预设分类」里创建',
  filterCategory: '团队分类',
  listSearch: '搜索名称、简介、标签、适用场景、推荐任务',
  listAll: '全部',
  listBuiltin: '插件内置',
  listCustom: '自定义',
  seriesDevelopment: '研发规模',
  seriesWorkModes: '工作模式',
  listResultCount: '找到 {count} 个预设',
  restoreConfirmTitle: '恢复内置团队预设？',
  restoreConfirmBody: '将插件自带的团队预设恢复为初始名称、说明、系统提示词、颜色和成员名单。你为这些预设配置的模型路由与工具权限会保留，自定义团队不受影响。',
  restoreConfirmAction: '恢复内置预设',
  listMatched: '匹配',
  listNoInject: '展示信息不会注入运行时上下文',
  listNoMatch: '没有匹配的团队',
  composeClose: '关闭',
  composeSearch: '搜索名称、标签、适用场景…',
  composeAll: '全部',
  composeFilterCategory: '分类',
  composeCategoryAll: '全部分类',
  composeUncategorized: '未分类',
  composeNoneSub: '本会话不加载预设',
  composeSeriesDev: '插件内置 · 研发规模',
  composeSeriesModes: '插件内置 · 工作模式',
  composeEmpty: '没有匹配的团队',
  composePanelTitle: '团队成员',
  composePanelCaptain: '队长',
  composePanelMembers: '队员',
  composePanelSessionModel: '会话模型',
  composePanelCaptainHint: '队长会接管本会话：队长的系统提示词成为会话提示词，工具权限作用于会话工具；队长跟随会话已选模型，不会改动你的模型。',
  composePanelSoloHint: '选择队员即可只与该成员单独对话：其角色卡、工具权限、Team Skill 与模型路由会注入本会话。',
  composePanelEmptyMembers: '该团队还没有队员。',
  composePanelNoId: '该成员缺少稳定 ID，无法单独选择。',
  composerMissingMember: '成员已失效：{member}（团队 {team}）',
  skillsAssignHint: '勾选的技能只属于这名成员，通过该 Agent 的作用域发现，不会全局注册。',
  skillsAssignEmpty: '还没有安装任何团队技能，请先到「团队技能」页添加。',
  skillsAssignSearch: '搜索技能名称或简介',
  skillsAssignSearchEmpty: '没有匹配该关键字的技能',
  skillsFilterBinding: '绑定状态',
  skillsFilterBindingAll: '全部',
  skillsFilterBindingBound: '已绑定',
  skillsFilterBindingUnbound: '未绑定',
  skillsFilterNoMatch: '当前筛选条件下没有技能。',
  skillsUnavailable: '团队技能库当前不可用',
  skillsOverrideOn: '已启用本地覆盖',
  skillAgentLeaderCommunication: '队长派发与通信',
  skillLeaderMediumTaskWorkflow: '中程任务工作流',
  skillLeaderLongTaskOrchestration: '长程任务编排',
  skillLeaderWorkerContinuity: '队长执行者接续',
  skillAgentSubagentOrchestration: '孙代理并行编排',
  skillFullstackAdvisor: '全栈技术咨询',
  skillExecutorShortTaskWorkflow: '执行者短程工作流',
  skillGithubRepositoryPresentation: '仓库展示规范',
  skillGitReleaseHygiene: 'Git 提交与发布规范',
  skillFrontendEngineeringWorkflow: '前端工程工作流',
  skillBackendArchitectureWorkflow: '后端架构工作流',
  skillIndependentCodeReviewWorkflow: '独立代码审查工作流',
  skillGrilling: '需求拷问',
  skillResearch: '一手来源调研',
  skillsCategoryAll: '全部分类',
  skillsCategoryWorkflow: '工作流型',
  skillsCategoryDelivery: '交付型',
  skillsCategoryMethod: '方法型',
  skillsCategoryCustom: '自定义',
  skillsFilterEmpty: '该分类下暂无技能。',
}

/**
 * Display names of the shipped Team Skills, keyed by the English skill id.
 *
 * The id is the asset's identity on every other surface — the skill catalogue
 * the model reads, the stored binding, the preset document, and the asset
 * directory — so the label is presentation only and never reaches the runtime or
 * the disk. English carries the original id rather than a prose title, so an
 * English page shows exactly the name every other surface already uses.
 */
export const SKILL_LABEL_KEYS: Readonly<Record<string, TeamPresetsLocaleKey>> = {
  'agent-leader-communication': 'skillAgentLeaderCommunication',
  'leader-medium-task-workflow': 'skillLeaderMediumTaskWorkflow',
  'leader-long-task-orchestration': 'skillLeaderLongTaskOrchestration',
  'leader-worker-continuity': 'skillLeaderWorkerContinuity',
  'agent-subagent-orchestration': 'skillAgentSubagentOrchestration',
  'fullstack-advisor': 'skillFullstackAdvisor',
  'executor-short-task-workflow': 'skillExecutorShortTaskWorkflow',
  'github-repository-presentation': 'skillGithubRepositoryPresentation',
  'git-release-hygiene': 'skillGitReleaseHygiene',
  'frontend-engineering-workflow': 'skillFrontendEngineeringWorkflow',
  'backend-architecture-workflow': 'skillBackendArchitectureWorkflow',
  'independent-code-review-workflow': 'skillIndependentCodeReviewWorkflow',
  'grilling': 'skillGrilling',
  'research': 'skillResearch',
}

/**
 * The name one Team Skill is shown under.
 * @param skillId - the asset's English identity.
 * @param t - the page's locale reader.
 * @returns the localized label, or the English id for a skill this build does not ship.
 */
export function skillLabel(skillId: string, t: (key: TeamPresetsLocaleKey) => string): string {
  const key = SKILL_LABEL_KEYS[skillId]
  return key === undefined ? skillId : t(key)
}

/**
 * The filter categories of a Team Skill list, in menu order.
 *
 * They describe the kind of work a shipped skill belongs to rather than the role
 * that happens to hold it, so a skill keeps its category when a Team re-binds it.
 * Everything this build does not ship — a user's own skill, and a shipped id a
 * newer release added before this table learned about it — is "custom".
 */
export const SKILL_CATEGORIES = ['workflow', 'delivery', 'method', 'custom'] as const

/** One filter category of a Team Skill list. */
export type SkillCategoryId = (typeof SKILL_CATEGORIES)[number]

/** Locale key of one category's label. */
export const SKILL_CATEGORY_LABELS: Readonly<Record<SkillCategoryId, TeamPresetsLocaleKey>> = {
  workflow: 'skillsCategoryWorkflow',
  delivery: 'skillsCategoryDelivery',
  method: 'skillsCategoryMethod',
  custom: 'skillsCategoryCustom',
}

/**
 * The category of every shipped skill, keyed by the English skill id.
 *
 * A shipped skill the table does not name falls back to "custom", which is why
 * the package's own test proves the table covers every shipped id: the fallback
 * is for a skill this build did not ship, never for one it did.
 */
const SHIPPED_SKILL_CATEGORIES: Readonly<Record<string, SkillCategoryId>> = {
  'agent-leader-communication': 'workflow',
  'leader-medium-task-workflow': 'workflow',
  'leader-long-task-orchestration': 'workflow',
  'leader-worker-continuity': 'workflow',
  'agent-subagent-orchestration': 'workflow',
  'fullstack-advisor': 'workflow',
  'executor-short-task-workflow': 'workflow',
  'github-repository-presentation': 'delivery',
  'git-release-hygiene': 'delivery',
  'frontend-engineering-workflow': 'workflow',
  'backend-architecture-workflow': 'workflow',
  'independent-code-review-workflow': 'workflow',
  'grilling': 'method',
  'research': 'method',
}

/**
 * The category one asset is filtered under.
 *
 * A local override of a shipped skill stays with that skill's category: it is the
 * same skill, edited. Only a skill the user brought in themselves is "custom".
 * @param asset - the asset row, as the page received it.
 * @returns its filter category.
 */
export function skillCategoryOf(asset: Pick<TeamSkillAssetView, 'skillId' | 'origin' | 'officialSkillId'>): SkillCategoryId {
  if (asset.origin === 'custom') return 'custom'
  return SHIPPED_SKILL_CATEGORIES[asset.officialSkillId ?? asset.skillId] ?? 'custom'
}

/**
 * Locale key for one Host disclosure about how the applied Team runs.
 *
 * A Host disclosure is a locale key, so the page renders it in the reader's own
 * language; an unrecognised one is shown verbatim rather than swallowed, because
 * a disclosure the page cannot translate is still a disclosure it must not hide.
 */
export const DISCLOSURE_NOTICE_KEYS: Record<string, TeamPresetsLocaleKey> = {
  'presentation.ptcOverridden': 'executionPtcOverridden',
}

/** Locale key of the execution hint one Team state shows. */
export const EXECUTION_NOTICE_KEYS: Record<TeamExecutionState, TeamPresetsLocaleKey> = {
  busy: 'executionBusy',
  idle: 'executionIdle',
  unknown: 'executionUnknown',
}

/** Locale key of the notice one default-preset restore shows. */
export const DEFAULTS_NOTICE_KEYS: Record<DefaultsRestore, TeamPresetsLocaleKey> = {
  restored: 'defaultsRestored',
  unchanged: 'defaultsUnchanged',
}

/** Locale key for one refused import. */
export const IMPORT_FAILURE_KEYS: Record<TeamPresetImportFailure, TeamPresetsLocaleKey> = {
  'invalid-json': 'importInvalidJson',
  'invalid-format': 'importInvalidFormat',
  'unsupported-version': 'importUnsupportedVersion',
  'unsupported-fields': 'importUnsupportedFields',
  'duplicate-members': 'importDuplicateMembers',
  'too-many-members': 'importTooManyMembers',
  'too-large': 'importTooLarge',
  'invalid-metadata': 'importInvalidMetadata',
}

/**
 * Locale key naming why the stored Team section cannot be edited.
 *
 * The three conditions have three different owners: a page with no Host
 * document is the deployment's, a namespace no row serves is the deployment's,
 * and a section this client refused to decode is this plugin's to report. The
 * page names which one it is instead of showing one "unavailable" for all.
 */
export const FORM_ISSUE_KEYS: Record<TeamPresetsFormIssue, TeamPresetsLocaleKey> = {
  'settings-unavailable': 'formIssueSettingsUnavailable',
  'namespace-missing': 'formIssueNamespaceMissing',
  'schema-rejected': 'formIssueSchemaRejected',
}

/**
 * Locale key for one failed Team selection write.
 *
 * The Host's own refusal text is appended verbatim when there is one: it is the
 * only part of the notice that names what to change, and translating it would
 * replace an actionable message with a summary.
 */
export const SELECTION_FAILURE_KEYS: Record<TeamSelectionFailure['kind'], TeamPresetsLocaleKey> = {
  unavailable: 'selectionUnavailable',
  refused: 'selectionRefused',
  failed: 'selectionFailed',
}

/**
 * Read one selection failure as the notice both surfaces render.
 *
 * The Host's refusal text is the only part of the notice that names what to
 * change, so it is appended verbatim rather than paraphrased: a translated
 * summary of "Config field \"selections\" is not volatile" would hide exactly
 * the sentence the reader needs. A `t` seat of any locale namespace is accepted
 * structurally, so both the page and the composer control can pass their own.
 * @param failure - the selection failure this client recorded.
 * @param t - the bound translate seat of this plugin's namespace.
 * @returns the notice text, with the Host's own detail when there is one.
 */
export function selectionFailureText(
  failure: TeamSelectionFailure,
  t: (key: TeamPresetsLocaleKey, params?: Record<string, string>) => string,
): string {
  const text = t(SELECTION_FAILURE_KEYS[failure.kind])
  return failure.detail === undefined || failure.detail === '' ? text : `${text} (${failure.detail})`
}
