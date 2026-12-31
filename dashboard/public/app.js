/**
 * Agent Relay - Client Application
 * Observability, live telemetry, and handoff orchestration for AI coding agents.
 */

// Bespoke SVG icon set for high-craft developer UX (Linear / Raycast aesthetic)
const ICONS = {
  folder: '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M1.5 3.5A1.5 1.5 0 0 1 3 2h3.172a1.5 1.5 0 0 1 1.06.44l1.328 1.328a1.5 1.5 0 0 0 1.06.44H13A1.5 1.5 0 0 1 14.5 5.707V12.5A1.5 1.5 0 0 1 13 14H3a1.5 1.5 0 0 1-1.5-1.5V3.5z"></path></svg>',
  clock: '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="8" cy="8" r="6.5"></circle><polyline points="8 4.5 8 8 10.5 9.5"></polyline></svg>',
  bolt: '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><polygon points="9 1.5 2.5 9 7.5 9 7 14.5 13.5 7 8.5 7 9 1.5"></polygon></svg>',
  cpu: '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3.5" y="3.5" width="9" height="9" rx="1.5"></rect><path d="M6 1.5v2M10 1.5v2M6 12.5v2M10 12.5v2M1.5 6h2M1.5 10h2M12.5 6h2M12.5 10h2"></path></svg>',
  terminal: '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><polyline points="3 5 6.5 8 3 11"></polyline><line x1="8.5" y1="11" x2="13" y2="11"></line></svg>',
  edit: '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M11 2.5l2.5 2.5-8 8H3v-2.5l8-8z"></path></svg>',
  file: '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 2.5h6.5l3.5 3.5V13.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1z"></path></svg>',
  search: '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="7" cy="7" r="5"></circle><line x1="10.5" y1="10.5" x2="14.5" y2="14.5"></line></svg>',
  tool: '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9.8 2.2a4 4 0 0 1 4 4l-1.5 1.5-3-3L10.8 3.2a1.5 1.5 0 0 0-1-1zM6.5 7.5l3 3-5 5H2v-2.5l4.5-5.5z"></path></svg>',
  copy: '<svg class="ui-icon copy-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"></rect><path d="M3.5 10.5H3A1.5 1.5 0 0 1 1.5 9V3A1.5 1.5 0 0 1 3 1.5h6A1.5 1.5 0 0 1 10.5 3v.5"></path></svg>',
  check: '<svg class="ui-icon copy-check" viewBox="0 0 16 16" fill="none" stroke="var(--success)" stroke-width="2"><polyline points="3.5 8.5 6.5 11.5 12.5 4.5"></polyline></svg>',
  info: '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="8" cy="8" r="6.5"></circle><line x1="8" y1="7.5" x2="8" y2="11.5"></line><circle cx="8" cy="4.75" r="0.75" fill="currentColor"></circle></svg>',
  fullscreen: '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2 5.5V2h3.5M14 5.5V2h-3.5M2 10.5V14h3.5M14 10.5V14h-3.5"></path></svg>',
  exitFullscreen: '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M5.5 2v3.5H2M10.5 2v3.5H14M5.5 14v-3.5H2M10.5 14v-3.5H14"></path></svg>',
  alertTriangle: '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M7.13 2.5a1 1 0 0 1 1.74 0l5.5 9.5A1 1 0 0 1 13.5 13.5h-11a1 1 0 0 1-.87-1.5l5.5-9.5z"></path><line x1="8" y1="6" x2="8" y2="9"></line><circle cx="8" cy="11.25" r="0.75" fill="currentColor"></circle></svg>',
  x: '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><line x1="3.5" y1="3.5" x2="12.5" y2="12.5"></line><line x1="12.5" y1="3.5" x2="3.5" y2="12.5"></line></svg>',
  arrowRight: '<svg class="ui-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3.5 8h9M9 4.5l3.5 3.5L9 11.5"></path></svg>',
};

// --- Application State ---
const INITIAL_LOG_TAIL_BYTES = 256 * 1024;
const MAX_TERMINAL_LINES = 2000;
const MAX_RAW_LINE_CHARS = 4096;
const MAX_RENDERED_DIFF_CHARS = 120 * 1024;
const MAX_RENDERED_DIFF_LINES = 1500;
const MAX_RENDERED_TOOLS = 250;

const state = {
  activeRuns: [],
  historyRuns: [],
  workspaces: [],
  analytics: null,
  danglingProcesses: [],
  selectedRun: null,
  selectedRowIndex: -1,
  activeRunData: null,
  filteredToolCalls: [],
  dashboardRefreshTimer: null,
  modalRefreshTimer: null,
  workspaceRefreshTimer: null,
  lastStatsSig: null,
  lastModalHeavySig: null,
  dirtyModalTabs: new Set(['tools', 'markdown', 'diffs']),
  pendingVisibilityRefresh: false,
  
  // Filters & Pagination
  filterProvider: 'all',
  filterStatus: 'all',
  filterOutcome: 'all',
  filterAttention: '0',
  filterWorkspace: 'all',
  filterSearch: '',
  pageLimit: 30,
  pageOffset: 0,
  totalRuns: 0,

  // Settings
  theme: localStorage.getItem('agent_relay_theme') || localStorage.getItem('subagent_theme') || 'midnight',
  density: localStorage.getItem('agent_relay_density') || localStorage.getItem('subagent_density') || 'comfortable',
  notificationsEnabled: (localStorage.getItem('agent_relay_notif') || localStorage.getItem('subagent_notif')) === 'true',
  activeModalTab: 'terminal',
  isFullscreen: false,
  
  // Terminal
  activeLogStream: null,
  rawLogLines: [],
  formattedLogLines: [],
  logPartialLine: '',
  logStartOffset: 0,
  logTotalBytes: 0,
  logTruncatedLines: 0,
  logViewMode: 'live',
  filterLogQuery: '',
  autoscroll: true,
  wordWrap: true,
};

// --- DOM Elements ---
const el = {
  // Navigation & Metrics
  activeCount: document.getElementById('metric-active-count'),
  danglingChip: document.getElementById('metric-dangling-chip'),
  danglingCount: document.getElementById('metric-dangling-count'),
  btnKillAllDangling: document.getElementById('btn-kill-all-dangling'),
  todayCount: document.getElementById('metric-today-count'),
  totalCount: document.getElementById('metric-total-count'),
  themeSelector: document.getElementById('theme-selector'),
  btnToggleNotif: document.getElementById('btn-toggle-notif'),
  iconNotifOff: document.getElementById('icon-notif-off'),
  iconNotifOn: document.getElementById('icon-notif-on'),
  btnShortcuts: document.getElementById('btn-shortcuts'),
  btnRefresh: document.getElementById('btn-refresh'),
  liveIndicator: document.getElementById('live-indicator'),

  // KPI Analytics
  kpiActiveVal: document.getElementById('kpi-active-val'),
  kpiActiveSub: document.getElementById('kpi-active-sub'),
  kpiTokensVal: document.getElementById('kpi-tokens-val'),
  kpiTokensSub: document.getElementById('kpi-tokens-sub'),
  kpiDurationVal: document.getElementById('kpi-duration-val'),
  kpiDurationSub: document.getElementById('kpi-duration-sub'),
  kpiSuccessVal: document.getElementById('kpi-success-val'),
  kpiSuccessSub: document.getElementById('kpi-success-sub'),

  // Sections
  activeBadge: document.getElementById('active-badge'),
  activeContainer: document.getElementById('active-container'),
  historyTotalBadge: document.getElementById('history-total-badge'),
  filterSearch: document.getElementById('filter-search'),
  providerFilters: document.getElementById('provider-filters'),
  statusFilters: document.getElementById('status-filters'),
  outcomeFilters: document.getElementById('outcome-filters'),
  attentionFilters: document.getElementById('attention-filters'),
  attentionCount: document.getElementById('attention-count'),
  workspaceChipsContainer: document.getElementById('workspace-chips-container'),
  btnDensityComfortable: document.getElementById('btn-density-comfortable'),
  btnDensityCompact: document.getElementById('btn-density-compact'),
  historyTable: document.getElementById('history-table'),
  historyTbody: document.getElementById('history-tbody'),
  paginationInfo: document.getElementById('pagination-info'),
  btnPrevPage: document.getElementById('btn-prev-page'),
  btnNextPage: document.getElementById('btn-next-page'),

  // Full-Page Workspace Modal
  workspaceModalOverlay: document.getElementById('workspace-modal-overlay'),
  workspaceModal: document.getElementById('workspace-modal'),
  modalProvider: document.getElementById('modal-provider'),
  modalFilename: document.getElementById('modal-filename'),
  modalStatusPill: document.getElementById('modal-status-pill'),
  modalWorkspace: document.getElementById('modal-workspace'),
  modalModel: document.getElementById('modal-model'),
  modalPid: document.getElementById('modal-pid'),
  modalStartTime: document.getElementById('modal-start-time'),
  modalDuration: document.getElementById('modal-duration'),
  modalBtnKill: document.getElementById('modal-btn-kill'),
  btnModalCopyLog: document.getElementById('btn-modal-copy-log'),
  btnModalDownloadLog: document.getElementById('btn-modal-download-log'),
  btnToggleFullscreen: document.getElementById('btn-toggle-fullscreen'),
  btnCloseWorkspaceModal: document.getElementById('btn-close-workspace-modal'),

  // Left Sidebar
  modalTaskContent: document.getElementById('modal-task-content'),
  btnTaskCopySmall: document.getElementById('btn-task-copy-small'),
  miniTokensInput: document.getElementById('mini-tokens-input'),
  miniTokensOutput: document.getElementById('mini-tokens-output'),
  miniTokensReasoning: document.getElementById('mini-tokens-reasoning'),
  miniTokensCache: document.getElementById('mini-tokens-cache'),
  miniTokensTotal: document.getElementById('mini-tokens-total'),
  miniCost: document.getElementById('mini-cost'),
  modalFilesCount: document.getElementById('modal-files-count'),
  modalFilesChips: document.getElementById('modal-files-chips'),
  modalCliCode: document.getElementById('modal-cli-code'),
  btnCliCopySmall: document.getElementById('btn-cli-copy-small'),
  fsRelayCard: document.getElementById('fs-relay-card'),
  modalRelayActions: document.getElementById('modal-relay-actions'),

  // Right Viewport Tabs
  fsTabs: document.querySelectorAll('.fs-tab'),
  fsTabPanes: document.querySelectorAll('.fs-tab-pane'),
  tabModalToolsCount: document.getElementById('tab-modal-tools-count'),
  tabModalDiffsCount: document.getElementById('tab-modal-diffs-count'),
  streamStatusBadge: document.getElementById('stream-status-badge'),
  chkAutoscroll: document.getElementById('chk-autoscroll'),
  chkWrap: document.getElementById('chk-wrap'),
  logSearchInput: document.getElementById('log-search-input'),
  logLinesCount: document.getElementById('log-lines-count'),
  btnLoadOlderLog: document.getElementById('btn-load-older-log'),
  btnSearchFullLog: document.getElementById('btn-search-full-log'),
  modalTerminalBox: document.getElementById('modal-terminal-box'),
  modalTerminalContent: document.getElementById('modal-terminal-content'),
  modalToolsContainer: document.getElementById('modal-tools-container'),
  toolsFilterPills: document.getElementById('tools-filter-pills'),
  toolSearchInput: document.getElementById('tool-search-input'),
  countToolsAll: document.getElementById('count-tools-all'),
  countToolsCmd: document.getElementById('count-tools-cmd'),
  countToolsEdit: document.getElementById('count-tools-edit'),
  countToolsRead: document.getElementById('count-tools-read'),
  countToolsGrep: document.getElementById('count-tools-grep'),
  modalMarkdownContainer: document.getElementById('modal-markdown-container'),
  modalDiffContainer: document.getElementById('modal-diff-container'),

  // Modals
  shortcutsModalOverlay: document.getElementById('shortcuts-modal-overlay'),
  shortcutsModal: document.getElementById('shortcuts-modal'),
  btnCloseShortcutsModal: document.getElementById('btn-close-shortcuts-modal'),
  btnDismissShortcuts: document.getElementById('btn-dismiss-shortcuts'),

  danglingModalOverlay: document.getElementById('dangling-modal-overlay'),
  danglingModal: document.getElementById('dangling-modal'),
  btnCloseDanglingModal: document.getElementById('btn-close-dangling-modal'),
  btnDismissDangling: document.getElementById('btn-dismiss-dangling'),
  btnModalKillAll: document.getElementById('btn-modal-kill-all'),
  danglingListContainer: document.getElementById('dangling-list-container'),

  // Prune Logs Modal
  btnPruneLogs: document.getElementById('btn-prune-logs'),
  pruneModalOverlay: document.getElementById('prune-modal-overlay'),
  pruneModal: document.getElementById('prune-modal'),
  btnClosePruneModal: document.getElementById('btn-close-prune-modal'),
  btnCancelPrune: document.getElementById('btn-cancel-prune'),
  btnConfirmPrune: document.getElementById('btn-confirm-prune'),
  pruneOlderThan: document.getElementById('prune-older-than'),
  pruneResult: document.getElementById('prune-result'),
};

// --- Web Audio API Synth Chimes ---
let audioCtx = null;
function playChime(type = 'success') {
  if (!state.notificationsEnabled) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();

    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);

    const now = audioCtx.currentTime;
    if (type === 'success') {
      osc.frequency.setValueAtTime(587.33, now); // D5
      osc.frequency.setValueAtTime(880, now + 0.1); // A5
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
      osc.start(now);
      osc.stop(now + 0.35);
    } else {
      osc.frequency.setValueAtTime(329.63, now); // E4
      osc.frequency.setValueAtTime(220, now + 0.15); // A3
      gain.gain.setValueAtTime(0.2, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
      osc.start(now);
      osc.stop(now + 0.4);
    }
  } catch {}
}

function sendDesktopNotification(title, body) {
  if (!state.notificationsEnabled) return;
  if ('Notification' in window && Notification.permission === 'granted') {
    new Notification(title, { body, icon: '/favicon.svg' });
  }
}

// --- Theme & Density Management ---
function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.setAttribute('data-theme', theme);
  if (el.themeSelector) el.themeSelector.value = theme;
  localStorage.setItem('agent_relay_theme', theme);
}

function applyDensity(density) {
  state.density = density;
  localStorage.setItem('agent_relay_density', density);
  if (density === 'compact') {
    el.historyTable.classList.add('compact-mode');
    el.btnDensityCompact.classList.add('active');
    el.btnDensityComfortable.classList.remove('active');
  } else {
    el.historyTable.classList.remove('compact-mode');
    el.btnDensityComfortable.classList.add('active');
    el.btnDensityCompact.classList.remove('active');
  }
}

// --- API Calls ---
async function fetchStats() {
  try {
    const res = await fetch('/api/stats');
    if (!res.ok) return;
    const data = await res.json();

    el.activeCount.textContent = data.activeCount || 0;
    el.todayCount.textContent = data.todayCount || 0;
    el.totalCount.textContent = data.totalCount || 0;
    el.activeBadge.textContent = `${data.activeCount || 0} Running`;

    if (data.danglingCount > 0) {
      el.danglingChip.style.display = 'flex';
      el.danglingCount.textContent = data.danglingCount;
      state.danglingProcesses = data.danglingProcesses || [];
    } else {
      el.danglingChip.style.display = 'none';
      state.danglingProcesses = [];
    }

    renderActiveCards(data.activeRuns || []);
  } catch (err) {
    console.error('Failed to fetch stats:', err);
  }
}

async function fetchAnalytics() {
  try {
    const res = await fetch('/api/analytics');
    if (!res.ok) return;
    const data = await res.json();
    state.analytics = data;

    const activeCount = data.activeCount ?? state.activeRuns.length ?? 0;
    if (el.kpiActiveVal) el.kpiActiveVal.textContent = activeCount;
    if (el.kpiActiveSub) el.kpiActiveSub.textContent = `${activeCount} tasks executing`;
    if (el.kpiTokensVal) el.kpiTokensVal.textContent = formatNumber(data.totalTokens || 0);
    if (el.kpiDurationVal) el.kpiDurationVal.textContent = `${data.avgDurationSec || 0}s`;
    if (el.kpiSuccessVal) el.kpiSuccessVal.textContent = `${data.successRate || 100}%`;
    if (el.attentionCount) el.attentionCount.textContent = data.attentionCount || 0;
  } catch (err) {
    console.error('Failed to fetch analytics:', err);
  }
}

async function fetchWorkspaces() {
  try {
    const res = await fetch('/api/workspaces');
    if (!res.ok) return;
    const data = await res.json();
    state.workspaces = data.workspaces || [];
    renderWorkspaceChips();
  } catch (err) {
    console.error('Failed to fetch workspaces:', err);
  }
}

async function fetchRuns() {
  try {
    const params = new URLSearchParams({
      provider: state.filterProvider,
      status: state.filterStatus,
      outcome: state.filterOutcome,
      attention: state.filterAttention,
      workspace: state.filterWorkspace,
      q: state.filterSearch,
      limit: state.pageLimit,
      offset: state.pageOffset,
    });

    const res = await fetch(`/api/runs?${params.toString()}`);
    if (!res.ok) return;
    const data = await res.json();

    state.historyRuns = data.runs || [];
    state.totalRuns = data.total || 0;

    renderHistoryTable();
    updatePagination();
  } catch (err) {
    console.error('Failed to fetch runs:', err);
  }
}

// --- Rendering Functions ---

function renderWorkspaceChips() {
  el.workspaceChipsContainer.innerHTML = '';
  
  const allBtn = document.createElement('button');
  allBtn.className = `workspace-chip ${state.filterWorkspace === 'all' ? 'active' : ''}`;
  allBtn.textContent = 'All Workspaces';
  allBtn.addEventListener('click', () => {
    state.filterWorkspace = 'all';
    state.pageOffset = 0;
    renderWorkspaceChips();
    fetchRuns();
  });
  el.workspaceChipsContainer.appendChild(allBtn);

  for (const ws of state.workspaces) {
    if (ws.path === 'Unknown') continue;
    const chip = document.createElement('button');
    chip.className = `workspace-chip ${state.filterWorkspace === ws.path ? 'active' : ''}`;
    
    let activePulse = ws.activeRuns > 0 ? '<span class="pulse-dot" style="margin-right: 4px;"></span>' : '';
    chip.innerHTML = `${activePulse}${ICONS.folder} ${escapeHtml(ws.name)} <span class="chip-count">${ws.totalRuns}</span>`;
    
    chip.addEventListener('click', () => {
      state.filterWorkspace = ws.path;
      state.pageOffset = 0;
      renderWorkspaceChips();
      fetchRuns();
    });
    el.workspaceChipsContainer.appendChild(chip);
  }
}

function renderActiveCards(activeRuns) {
  const prevActiveCount = state.activeRuns.length;
  state.activeRuns = activeRuns;

  if (el.kpiActiveVal) el.kpiActiveVal.textContent = activeRuns.length;
  if (el.kpiActiveSub) el.kpiActiveSub.textContent = `${activeRuns.length} tasks executing`;

  if (activeRuns.length > prevActiveCount && prevActiveCount === 0) {
    // New run started
  } else if (activeRuns.length < prevActiveCount) {
    // A run completed
    playChime('success');
    sendDesktopNotification('Agent Completed', 'A local LLM agent run finished execution.');
  }

  if (activeRuns.length === 0) {
    if (el.activeContainer.querySelector('.empty-active-state')) {
      return;
    }
    el.activeContainer.innerHTML = `
      <div class="empty-active-state">
        <div class="standby-indicator">
          <div class="standby-badge">
            <span class="pulse-dot"></span>
            <span>STANDBY · LISTENING ON /PROC & LOGS</span>
          </div>
          <h3 class="standby-title">No Active Agent Runs</h3>
          <p class="standby-desc">Terminal processes dispatched with the CLI stream live progress, tokens, and diffs here automatically.</p>
          <div class="quick-cmd-pills">
            <button class="quick-cmd-pill" data-cmd='relay claude "..."' title="Click to copy CLI command">
              <span class="pill-dot dot-claude"></span><code>relay claude "..."</code>
            </button>
            <button class="quick-cmd-pill" data-cmd='relay codex "..."' title="Click to copy CLI command">
              <span class="pill-dot dot-codex"></span><code>relay codex "..."</code>
            </button>
            <button class="quick-cmd-pill" data-cmd='relay opencode "..."' title="Click to copy CLI command">
              <span class="pill-dot dot-opencode"></span><code>relay opencode "..."</code>
            </button>
            <button class="quick-cmd-pill" data-cmd='relay antigravity "..."' title="Click to copy CLI command">
              <span class="pill-dot dot-antigravity"></span><code>relay antigravity "..."</code>
            </button>
          </div>
        </div>
      </div>
    `;

    el.activeContainer.querySelectorAll('.quick-cmd-pill').forEach(btn => {
      btn.addEventListener('click', () => {
        copyToClipboard(btn.dataset.cmd, `Copied: ${btn.dataset.cmd}`);
      });
    });
    return;
  }

  // Remove empty active state if present
  const emptyState = el.activeContainer.querySelector('.empty-active-state');
  if (emptyState) {
    el.activeContainer.innerHTML = '';
  }

  const existingCards = new Map();
  el.activeContainer.querySelectorAll('.active-card').forEach(c => {
    if (c.dataset.filename) existingCards.set(c.dataset.filename, c);
  });

  const activeFilenames = new Set(activeRuns.map(r => r.filename));

  // Remove stale cards
  for (const [fname, cardEl] of existingCards.entries()) {
    if (!activeFilenames.has(fname)) {
      cardEl.remove();
    }
  }

  // Insert or update cards in-place without destroying DOM
  for (const run of activeRuns) {
    let card = existingCards.get(run.filename);
    const providerClass = `provider-${run.provider.toLowerCase()}`;
    const workspaceName = run.workspaceName || run.workspace || 'workspace';

    if (card) {
      // Update in-place to prevent flicker
      const clock = card.querySelector('.active-clock');
      if (clock) {
        clock.dataset.start = run.startTime || '';
        const span = clock.querySelector('span');
        const nextDur = run.durationHuman || '0s';
        if (span) {
          if (span.textContent !== nextDur) span.textContent = nextDur;
        } else {
          clock.innerHTML = `${ICONS.clock} <span>${escapeHtml(nextDur)}</span>`;
        }
      }
      const actionText = card.querySelector('.active-action-text');
      if (actionText) {
        actionText.textContent = run.currentAction || 'Running...';
      }
    } else {
      card = document.createElement('div');
      card.className = 'active-card';
      card.dataset.filename = run.filename;

      card.innerHTML = `
        <div class="active-card-top">
          <div class="card-provider-group">
            <span class="provider-pill ${providerClass}">${escapeHtml(run.provider)}</span>
            <span class="model-badge" title="${escapeHtml(run.model)}">${escapeHtml(run.model)}</span>
          </div>
          <span class="active-clock" data-start="${run.startTime || ''}">${ICONS.clock} <span>${escapeHtml(run.durationHuman || '0s')}</span></span>
        </div>

        <div class="active-workspace">
          ${ICONS.folder}
          <strong>${escapeHtml(workspaceName)}</strong>
          <span style="color: var(--text-dim); font-size: 0.75rem;">(PID: ${run.pid})</span>
        </div>

        <div class="active-prompt-preview" title="${escapeHtml(run.task || '')}">
          <span class="active-prompt-text">${escapeHtml(run.task || 'Executing agent instructions...')}</span>
        </div>

        <div class="active-action-row">
          ${ICONS.bolt}
          <span class="active-action-text" style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(run.currentAction || 'Running...')}</span>
        </div>

        <div class="active-card-actions">
          <button class="btn btn-sm btn-secondary btn-card-cli" title="Copy CLI Command">Copy CLI</button>
          <button class="btn btn-sm btn-danger btn-card-kill">Stop</button>
          <button class="btn btn-sm btn-secondary btn-card-view">Inspect Run</button>
        </div>
      `;

      card.querySelector('.btn-card-view').addEventListener('click', () => openWorkspaceModal(run.filename));
      card.querySelector('.btn-card-cli').addEventListener('click', (e) => {
        e.stopPropagation();
        copyToClipboard(run.cliCommand || `opencode-agent "${run.task || ''}"`, 'CLI command copied!');
      });
      card.querySelector('.btn-card-kill').addEventListener('click', (e) => {
        e.stopPropagation();
        killProcess(run.pid, run.filename);
      });

      el.activeContainer.appendChild(card);
    }
  }
}

function renderHistoryTable() {
  el.historyTbody.innerHTML = '';
  el.historyTotalBadge.textContent = `${state.totalRuns} Total`;

  if (state.historyRuns.length === 0) {
    el.historyTbody.innerHTML = `
      <tr>
        <td colspan="7" class="table-empty" style="text-align: center; padding: 2.5rem; color: var(--text-muted);">
          No matching agent runs found.
        </td>
      </tr>
    `;
    return;
  }

  state.historyRuns.forEach((run, idx) => {
    const tr = document.createElement('tr');
    if (idx === state.selectedRowIndex) tr.classList.add('selected-row');

    const providerClass = `provider-${run.provider.toLowerCase()}`;
    const statusClass = `status-${run.status.toLowerCase()}`;
    const outcome = run.outcome || run.result?.outcome || 'unknown';
    const outcomeClass = `status-${outcome.toLowerCase()}`;
    const workspaceName = run.workspaceName || run.workspace || 'workspace';

    const tokenDisplay = run.tokens && run.tokens.total 
      ? `${formatNumber(run.tokens.total)} tok` 
      : (run.fileSizeHuman || (run.size ? formatBytes(run.size) : '0 B'));
    const timeObj = formatTableTime(run.startTimeIST || run.startTime);

    tr.innerHTML = `
      <td class="col-time">
        <div style="display: flex; flex-direction: column; gap: 0.15rem;">
          <span style="font-family: var(--font-mono); font-size: 0.75rem; font-weight: 600; color: var(--text-main); line-height: 1.2;">${escapeHtml(timeObj.time)}</span>
          <span style="font-size: 0.675rem; color: var(--text-dim); line-height: 1.2;">${escapeHtml(timeObj.date)}</span>
          <div style="display: flex; gap: 0.25rem; flex-wrap: wrap; margin-top: 0.15rem;">
            <span class="status-pill ${statusClass}">${escapeHtml(run.status)}</span>
            ${run.status === 'completed' ? `<span class="status-pill ${outcomeClass}">${escapeHtml(outcome)}</span>` : ''}
          </div>
        </div>
      </td>
      <td class="col-provider">
        <div style="display: flex; flex-direction: column; gap: 0.25rem; align-items: flex-start; max-width: 100%;">
          <span class="provider-pill ${providerClass}">${escapeHtml(run.provider)}</span>
          <span class="model-badge" style="font-size: 0.7rem; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${escapeHtml(run.model)}">${escapeHtml(run.model)}</span>
        </div>
      </td>
      <td class="col-workspace">
        <div style="display: flex; flex-direction: column; overflow: hidden; max-width: 100%;">
          <strong style="color: var(--text-main); font-size: 0.8rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: flex; align-items: center; gap: 4px;" title="${escapeHtml(workspaceName)}">${ICONS.folder} <span>${escapeHtml(workspaceName)}</span></strong>
          <span style="color: var(--text-dim); font-size: 0.7rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">PID: ${run.pid}</span>
        </div>
      </td>
      <td class="col-task">
        <div class="task-preview-cell" title="${escapeHtml(run.task || '')}">
          ${escapeHtml(run.task || 'No task specified')}
        </div>
      </td>
      <td class="col-duration">
        <span style="font-family: var(--font-mono); font-weight: 600; white-space: nowrap;">${run.durationHuman}</span>
      </td>
      <td class="col-tokens">
        <span style="font-family: var(--font-mono); color: var(--text-dim); font-size: 0.75rem; white-space: nowrap;">${tokenDisplay}</span>
      </td>
      <td class="col-action">
        <div style="display: flex; align-items: center; justify-content: flex-end; gap: 0.35rem; white-space: nowrap;">
          <button class="btn btn-sm btn-secondary btn-row-cli" title="Copy CLI Command">CLI</button>
          <button class="btn btn-sm btn-secondary btn-row-inspect">Inspect</button>
        </div>
      </td>
    `;

    tr.addEventListener('click', () => {
      state.selectedRowIndex = idx;
      renderHistoryTable();
      openWorkspaceModal(run.filename);
    });

    tr.querySelector('.btn-row-cli').addEventListener('click', (e) => {
      e.stopPropagation();
      copyToClipboard(run.cliCommand || `opencode-agent "${run.task || ''}"`, 'CLI command copied!');
    });

    tr.querySelector('.btn-row-inspect').addEventListener('click', (e) => {
      e.stopPropagation();
      openWorkspaceModal(run.filename);
    });

    el.historyTbody.appendChild(tr);
  });
}

function updatePagination() {
  const start = state.totalRuns === 0 ? 0 : state.pageOffset + 1;
  const end = Math.min(state.pageOffset + state.pageLimit, state.totalRuns);
  el.paginationInfo.textContent = `Showing ${start}-${end} of ${state.totalRuns} runs`;

  el.btnPrevPage.disabled = state.pageOffset <= 0;
  el.btnNextPage.disabled = state.pageOffset + state.pageLimit >= state.totalRuns;
}

// --- Full-Page Workspace Modal Dialog ---

function applyModalMetadata(meta) {
  state.activeRunData = meta;

  // Header Meta
  el.modalProvider.textContent = meta.provider;
  el.modalProvider.className = `provider-tag provider-${meta.provider.toLowerCase()}`;
  el.modalFilename.textContent = meta.filename;
  const modalOutcome = meta.outcome || meta.result?.outcome || 'unknown';
  el.modalStatusPill.textContent = meta.status === 'completed' ? `${meta.status} / ${modalOutcome}` : meta.status;
  el.modalStatusPill.className = `status-pill status-${(meta.attentionRequired ? modalOutcome : meta.status).toLowerCase()}`;
  el.modalWorkspace.innerHTML = `${ICONS.folder} <span>${escapeHtml(meta.workspaceName || meta.workspace)}</span>`;
  el.modalModel.innerHTML = `${ICONS.cpu} <span>${escapeHtml(meta.model)}</span>`;
  el.modalPid.textContent = `PID: ${meta.pid}`;
  el.modalStartTime.innerHTML = `${ICONS.clock} <span>${formatISTTime(meta.startTimeIST || meta.startTime)}</span>`;
  el.modalDuration.innerHTML = `${ICONS.clock} <span>${escapeHtml(meta.durationHuman)}</span>`;
  el.btnModalDownloadLog.href = `/api/logs/${encodeURIComponent(meta.filename)}`;
  el.btnModalDownloadLog.style.display = meta.logAvailable === false ? 'none' : '';

  // Kill button
  if (meta.isAlive) {
    el.modalBtnKill.style.display = 'inline-flex';
    el.modalBtnKill.onclick = () => killProcess(meta.pid, meta.filename);
  } else {
    el.modalBtnKill.style.display = 'none';
  }

  // Left Sidebar: Task Prompt
  const taskPrompt = meta.fullTask || meta.task || '';
  el.modalTaskContent.textContent = taskPrompt || 'No task prompt recorded';
  const handleCopyTask = (btn) => {
    if (taskPrompt) {
      copyToClipboard(taskPrompt, 'Task prompt copied!').then(ok => {
        if (ok) flashButtonCopied(btn);
      });
    } else {
      showToast('No task prompt recorded');
    }
  };
  el.btnTaskCopySmall.onclick = () => handleCopyTask(el.btnTaskCopySmall);

  // Left Sidebar: CLI Command
  const effectiveCliCmd = meta.cliCommand || meta.runAgainCommand || '';
  el.modalCliCode.textContent = effectiveCliCmd || 'No command available';
  const handleCopyCli = (btn) => {
    if (effectiveCliCmd) {
      copyToClipboard(effectiveCliCmd, 'CLI command copied!').then(ok => {
        if (ok) flashButtonCopied(btn);
      });
    } else {
      showToast('No CLI command available for this run');
    }
  };
  el.btnCliCopySmall.onclick = () => handleCopyCli(el.btnCliCopySmall);

  // Left Sidebar: Relay Takeover
  if (el.fsRelayCard && el.modalRelayActions) {
    const relayCmds = meta.continuation?.relayCommands;
    if (relayCmds && Object.keys(relayCmds).length > 0) {
      el.fsRelayCard.style.display = 'block';
      el.modalRelayActions.innerHTML = '';
      for (const [targetProvider, cmd] of Object.entries(relayCmds)) {
        const btn = document.createElement('button');
        btn.className = 'btn btn-sm btn-secondary';
        const label = formatProviderName(targetProvider);
        btn.title = `Copy takeover command for ${label}: ${cmd}`;
        btn.innerHTML = `${ICONS.arrowRight} ${escapeHtml(label)}`;
        btn.onclick = () => {
          copyToClipboard(cmd, `Relay takeover command for ${label} copied!`).then(ok => {
            if (ok) flashButtonCopied(btn);
          });
        };
        el.modalRelayActions.appendChild(btn);
      }
    } else {
      el.fsRelayCard.style.display = 'none';
    }
  }

  // Left Sidebar: Tokens & Cost Mini Stats
  if (meta.tokens) {
    el.miniTokensInput.textContent = formatNumber(meta.tokens.input || 0);
    el.miniTokensOutput.textContent = formatNumber(meta.tokens.output || 0);
    el.miniTokensReasoning.textContent = formatNumber(meta.tokens.reasoning || 0);
    el.miniTokensCache.textContent = formatNumber(meta.tokens.cacheRead || 0);
    el.miniTokensTotal.textContent = formatNumber(meta.tokens.total || 0);
  } else {
    el.miniTokensInput.textContent = '-';
    el.miniTokensOutput.textContent = '-';
    el.miniTokensReasoning.textContent = '-';
    el.miniTokensCache.textContent = '-';
    el.miniTokensTotal.textContent = '-';
  }
  el.miniCost.textContent = meta.cost ? `$${meta.cost.toFixed(4)}` : '$0.00';

  // Left Sidebar: Touched Files Count & Diff Badge
  const filesModified = meta.filesModified || [];
  if (filesModified.length > 0) {
    el.modalFilesCount.textContent = filesModified.length;
    el.tabModalDiffsCount.style.display = 'inline-block';
    el.tabModalDiffsCount.textContent = filesModified.length;
  } else {
    el.modalFilesCount.textContent = '0';
    el.tabModalDiffsCount.style.display = 'none';
  }

  const tools = meta.toolCalls || [];
  if (tools.length > 0) {
    el.tabModalToolsCount.style.display = 'inline-block';
    el.tabModalToolsCount.textContent = tools.length;
  } else {
    el.tabModalToolsCount.style.display = 'none';
  }

  const heavySig = `${meta.filename}:${meta.status}:${tools.length}:${filesModified.length}:${(meta.diffs || '').length}:${(meta.markdownSummary || '').length}`;
  if (heavySig !== state.lastModalHeavySig) {
    state.lastModalHeavySig = heavySig;
    if (filesModified.length > 0) {
      el.modalFilesChips.innerHTML = filesModified.map(f => `<span class="touched-file-chip">${escapeHtml(f)}</span>`).join('');
    } else {
      el.modalFilesChips.innerHTML = '<span style="color: var(--text-dim); font-size: 0.75rem;">No files modified</span>';
    }
    state.dirtyModalTabs.add('tools');
    state.dirtyModalTabs.add('markdown');
    state.dirtyModalTabs.add('diffs');
    renderActiveModalTabContent();
  }
}

function renderMarkdownTab(meta) {
  if (meta.markdownSummary && !looksLikeRawLog(meta.markdownSummary)) {
    el.modalMarkdownContainer.innerHTML = renderMarkdownToHtml(meta.markdownSummary);
  } else if (!meta.isAlive) {
    el.modalMarkdownContainer.innerHTML = '<div class="markdown-empty">No structured markdown summary recorded for this run. Check the Live Terminal tab for full raw output.</div>';
  } else {
    el.modalMarkdownContainer.innerHTML = '<div class="markdown-empty">Run is in progress. Output summary will appear when complete.</div>';
  }
}

function renderActiveModalTabContent() {
  const meta = state.activeRunData;
  if (!meta) return;
  const tab = state.activeModalTab;
  if (tab === 'tools' && state.dirtyModalTabs.has('tools')) {
    renderToolsTab();
    state.dirtyModalTabs.delete('tools');
  } else if (tab === 'markdown' && state.dirtyModalTabs.has('markdown')) {
    renderMarkdownTab(meta);
    state.dirtyModalTabs.delete('markdown');
  } else if (tab === 'diffs' && state.dirtyModalTabs.has('diffs')) {
    renderDiffsTab(meta);
    state.dirtyModalTabs.delete('diffs');
  }
}

async function refreshOpenModalData(filename) {
  if (state.selectedRun !== filename) return;
  try {
    const res = await fetch(`/api/runs/${encodeURIComponent(filename)}`);
    if (!res.ok) return;
    const meta = await res.json();
    if (state.selectedRun === filename) {
      applyModalMetadata(meta);
    }
  } catch (err) {}
}

function updateModalBodyLock() {
  const isAnyModalOpen = Boolean(document.querySelector('.fullscreen-modal.open, .modal-card.open, .modal-overlay.open'));
  document.body.classList.toggle('modal-open', isAnyModalOpen);
  document.documentElement.classList.toggle('modal-open', isAnyModalOpen);
}

async function openWorkspaceModal(filename) {
  if (state.activeLogStream) {
    state.activeLogStream.close();
    state.activeLogStream = null;
  }
  if (state.modalPollInterval) {
    clearInterval(state.modalPollInterval);
    state.modalPollInterval = null;
  }
  if (state.modalRefreshTimer) {
    clearTimeout(state.modalRefreshTimer);
    state.modalRefreshTimer = null;
  }
  if (terminalRenderTimer) {
    clearTimeout(terminalRenderTimer);
    terminalRenderTimer = null;
  }

  state.selectedRun = filename;
  state.activeRunData = null;
  state.filteredToolCalls = [];
  state.lastModalHeavySig = null;
  state.dirtyModalTabs = new Set(['tools', 'markdown', 'diffs']);
  state.rawLogLines = [];
  state.formattedLogLines = [];
  state.logPartialLine = '';
  state.logStartOffset = 0;
  state.logTotalBytes = 0;
  state.logTruncatedLines = 0;
  state.logViewMode = 'live';
  el.modalTerminalContent.textContent = 'Loading log stream...';
  el.modalToolsContainer.innerHTML = '';
  el.modalMarkdownContainer.innerHTML = '<div class="markdown-empty">Loading markdown summary...</div>';
  el.modalDiffContainer.innerHTML = '<div class="diff-empty">Loading diffs...</div>';
  el.modalFilesChips.innerHTML = '';

  // Open Fullscreen Modal
  const modalSidebarEl = document.getElementById('modal-sidebar');
  if (modalSidebarEl) {
    modalSidebarEl.classList.remove('mobile-expanded');
    const hint = modalSidebarEl.querySelector('.fs-toggle-hint');
    if (hint) hint.textContent = 'tap to view';
    const btnDetails = document.getElementById('btn-modal-mobile-details');
    if (btnDetails) btnDetails.classList.remove('active');
  }

  el.workspaceModalOverlay.classList.add('open');
  el.workspaceModal.classList.add('open');
  updateModalBodyLock();

  // Reset copy button handlers while run metadata is loading
  el.btnCliCopySmall.onclick = () => showToast('Run details are loading...');
  el.btnTaskCopySmall.onclick = () => showToast('Run details are loading...');

  try {
    const res = await fetch(`/api/runs/${encodeURIComponent(filename)}`);
    if (!res.ok || state.selectedRun !== filename) return;
    const meta = await res.json();
    if (state.selectedRun !== filename) return;

    state.toolFilterType = 'all';
    state.toolFilterQuery = '';
    if (el.toolSearchInput) el.toolSearchInput.value = '';
    if (el.toolsFilterPills) {
      el.toolsFilterPills.querySelectorAll('.tool-pill').forEach(p => p.classList.toggle('active', p.dataset.toolType === 'all'));
    }

    applyModalMetadata(meta);

    // Start Log Streaming & Live Polling
    startLogStream(meta.filename);
  } catch (err) {
    console.error('Error opening workspace modal:', err);
  }
}

function renderToolsTab() {
  const tools = state.activeRunData?.toolCalls || [];
  const query = (state.toolFilterQuery || '').toLowerCase();
  const selectedType = state.toolFilterType || 'all';

  const counts = {
    all: tools.length,
    command: tools.filter(t => t.type === 'command').length,
    edit: tools.filter(t => t.type === 'edit').length,
    read: tools.filter(t => t.type === 'read').length,
    grep: tools.filter(t => t.type === 'grep').length,
  };

  if (el.countToolsAll) el.countToolsAll.textContent = counts.all;
  if (el.countToolsCmd) el.countToolsCmd.textContent = counts.command;
  if (el.countToolsEdit) el.countToolsEdit.textContent = counts.edit;
  if (el.countToolsRead) el.countToolsRead.textContent = counts.read;
  if (el.countToolsGrep) el.countToolsGrep.textContent = counts.grep;

  if (tools.length > 0) {
    el.tabModalToolsCount.style.display = 'inline-block';
    el.tabModalToolsCount.textContent = tools.length;
  } else {
    el.tabModalToolsCount.style.display = 'none';
  }

  let filtered = tools;
  if (selectedType !== 'all') {
    filtered = filtered.filter(t => t.type === selectedType);
  }
  if (query) {
    filtered = filtered.filter(t => 
      (t.summary && t.summary.toLowerCase().includes(query)) ||
      (t.detail && t.detail.toLowerCase().includes(query)) ||
      (t.tool && t.tool.toLowerCase().includes(query))
    );
  }

  state.filteredToolCalls = filtered;

  if (filtered.length === 0) {
    el.modalToolsContainer.innerHTML = `<div class="tools-empty">${tools.length === 0 ? 'No tools or shell commands recorded for this run.' : 'No tools match your filter.'}</div>`;
    return;
  }

  const iconMap = {
    command: ICONS.terminal,
    edit: ICONS.edit,
    read: ICONS.file,
    grep: ICONS.search,
    tool: ICONS.tool,
    other: ICONS.tool,
  };

  const badgeClassMap = {
    command: 'tool-badge-cmd',
    edit: 'tool-badge-edit',
    read: 'tool-badge-read',
    grep: 'tool-badge-grep',
    tool: 'tool-badge-cmd',
    other: 'tool-badge-cmd',
  };

  const visibleTools = filtered.slice(0, MAX_RENDERED_TOOLS);
  let html = visibleTools.map((t, idx) => {
    const icon = iconMap[t.type] || ICONS.tool;
    const badgeClass = badgeClassMap[t.type] || 'tool-badge-cmd';
    const escapedSummary = escapeHtml(t.summary || t.tool);
    const escapedDetail = escapeHtml(t.detail || t.summary || '');
    const durationText = t.durationMs ? `<span style="font-size: 0.7rem; color: var(--text-dim); margin-left: auto;">${t.durationMs}ms</span>` : '';

    return `
      <div class="tool-card">
        <div class="tool-card-header">
          <div class="tool-card-title">
            <span style="display: flex; align-items: center;">${icon}</span>
            <span class="${badgeClass}">${escapeHtml(t.tool)}</span>
            <span>${escapedSummary}</span>
          </div>
          ${durationText}
          <button class="tool-btn-copy" data-copy-idx="${idx}" title="Copy command/file detail">${ICONS.copy}</button>
        </div>
        <div class="tool-card-body">${escapedDetail}</div>
      </div>
    `;
  }).join('');

  if (filtered.length > MAX_RENDERED_TOOLS) {
    html += `<div class="tools-empty" style="padding: 1rem;">Showing first ${MAX_RENDERED_TOOLS} of ${filtered.length} tool calls — use filter above to narrow results.</div>`;
  }

  el.modalToolsContainer.innerHTML = html;
}

function closeWorkspaceModal() {
  state.selectedRun = null;
  state.activeRunData = null;
  state.filteredToolCalls = [];
  state.lastModalHeavySig = null;
  state.dirtyModalTabs = new Set(['tools', 'markdown', 'diffs']);
  state.rawLogLines = [];
  state.formattedLogLines = [];
  state.logPartialLine = '';
  state.logStartOffset = 0;
  state.logTotalBytes = 0;
  state.logTruncatedLines = 0;
  if (terminalRenderTimer) {
    clearTimeout(terminalRenderTimer);
    terminalRenderTimer = null;
  }
  if (state.modalPollInterval) {
    clearInterval(state.modalPollInterval);
    state.modalPollInterval = null;
  }
  if (state.modalRefreshTimer) {
    clearTimeout(state.modalRefreshTimer);
    state.modalRefreshTimer = null;
  }
  el.workspaceModalOverlay?.classList?.remove('open');
  el.workspaceModal?.classList?.remove('open');
  if (typeof document !== 'undefined') updateModalBodyLock();
  if (state.activeLogStream) {
    state.activeLogStream.close();
    state.activeLogStream = null;
  }
  if (el.modalTerminalContent) el.modalTerminalContent.textContent = '';
  if (el.modalToolsContainer) el.modalToolsContainer.innerHTML = '';
  if (el.modalMarkdownContainer) el.modalMarkdownContainer.innerHTML = '';
  if (el.modalDiffContainer) el.modalDiffContainer.innerHTML = '';
  if (el.modalFilesChips) el.modalFilesChips.innerHTML = '';
  if (el.modalRelayActions) el.modalRelayActions.innerHTML = '';
}

function toggleFullscreenModal() {
  state.isFullscreen = !state.isFullscreen;
  el.workspaceModal.classList.toggle('is-fullscreen', state.isFullscreen);
  el.btnToggleFullscreen.innerHTML = state.isFullscreen ? ICONS.exitFullscreen : ICONS.fullscreen;
  el.btnToggleFullscreen.title = state.isFullscreen ? 'Exit Fullscreen' : 'Toggle Fullscreen Width';
}

function switchModalTab(tabId) {
  state.activeModalTab = tabId;
  el.fsTabs.forEach(t => t.classList.toggle('active', t.dataset.tab === tabId));
  el.fsTabPanes.forEach(p => p.classList.toggle('active', p.id === `modal-pane-${tabId}`));
  renderActiveModalTabContent();
}

async function startLogStream(filename) {
  if (state.activeLogStream) {
    state.activeLogStream.close();
    state.activeLogStream = null;
  }
  if (state.modalPollInterval) {
    clearInterval(state.modalPollInterval);
    state.modalPollInterval = null;
  }
  if (terminalRenderTimer) {
    clearTimeout(terminalRenderTimer);
    terminalRenderTimer = null;
  }

  state.rawLogLines = [];
  state.formattedLogLines = [];
  state.logPartialLine = '';
  state.logTruncatedLines = 0;
  state.logViewMode = 'live';
  el.modalTerminalContent.innerHTML = 'Connecting to log stream...';
  el.streamStatusBadge.innerHTML = '<span class="stream-dot"></span> Live Streaming';
  el.streamStatusBadge.style.color = 'var(--accent)';

  // Initial immediate fetch for instant rendering of completed/existing logs
  let streamOffset = 0;
  try {
    const res = await fetch(`/api/logs/${encodeURIComponent(filename)}?tailBytes=${INITIAL_LOG_TAIL_BYTES}`);
    if (state.selectedRun !== filename) return;
    if (res.ok) {
      const fullText = await res.text();
      if (state.selectedRun !== filename) return;
      state.logStartOffset = Number(res.headers.get('X-Log-Offset') || 0);
      state.logTotalBytes = Number(res.headers.get('X-Log-Size') || 0);
      streamOffset = state.logTotalBytes || (state.logStartOffset + new TextEncoder().encode(fullText).length);
      appendLogChunk(fullText, true, state.logStartOffset > 0);
      renderTerminalLines();
    } else if (res.status === 404) {
      el.modalTerminalContent.innerHTML = `<div style="display: flex; align-items: center; justify-content: center; gap: 0.5rem; padding: 2.5rem; color: var(--text-dim); text-align: center; font-size: 0.9rem;">${ICONS.alertTriangle} <span>Log file not found on disk (may have been pruned or was a test run).</span></div>`;
      el.streamStatusBadge.innerHTML = '<span>●</span> Log Unavailable';
      el.streamStatusBadge.style.color = 'var(--text-dim)';
      return;
    }
  } catch (e) {
    console.warn('Initial log fetch failed:', e);
  }

  if (state.selectedRun !== filename) return;

  if (!state.activeRunData?.isAlive) {
    el.streamStatusBadge.innerHTML = '<span>●</span> Stream Finished';
    el.streamStatusBadge.style.color = 'var(--text-dim)';
    return;
  }

  // Safety fallback; normal metadata updates come from /api/events.
  state.modalPollInterval = setInterval(() => {
    if (state.selectedRun === filename) {
      if (typeof document === 'undefined' || !document.hidden) {
        refreshOpenModalData(filename);
      }
    } else {
      clearInterval(state.modalPollInterval);
      state.modalPollInterval = null;
    }
  }, 10000);

  const sse = new EventSource(`/api/logs/${encodeURIComponent(filename)}/stream?offset=${streamOffset}`);
  state.activeLogStream = sse;

  sse.onmessage = (e) => {
    if (state.selectedRun !== filename) {
      sse.close();
      return;
    }
    try {
      const data = JSON.parse(e.data);
      if (data.type === 'error') {
        if (!state.rawLogLines.length) {
          el.modalTerminalContent.innerHTML = `<div style="display: flex; align-items: center; justify-content: center; gap: 0.5rem; padding: 2.5rem; color: var(--text-dim); text-align: center; font-size: 0.9rem;">${ICONS.alertTriangle} <span>${escapeHtml(data.error || 'Log unavailable')}</span></div>`;
        }
        el.streamStatusBadge.innerHTML = '<span>●</span> Log Unavailable';
        el.streamStatusBadge.style.color = 'var(--text-dim)';
        sse.close();
        if (state.activeLogStream === sse) state.activeLogStream = null;
        return;
      }
      if (data.chunk) {
        if (data.size) state.logTotalBytes = data.size;
        appendLogChunk(data.chunk);
        scheduleTerminalRender();
      } else if (data.type === 'eof') {
        el.streamStatusBadge.innerHTML = '<span>●</span> Stream Finished';
        el.streamStatusBadge.style.color = 'var(--text-dim)';
        sse.close();
        if (state.activeLogStream === sse) state.activeLogStream = null;
        if (state.modalPollInterval) {
          clearInterval(state.modalPollInterval);
          state.modalPollInterval = null;
        }
        if (terminalRenderTimer) {
          clearTimeout(terminalRenderTimer);
          terminalRenderTimer = null;
          renderTerminalLines();
        }
        refreshOpenModalData(filename);
        fetchStats();
        fetchRuns();
      }
    } catch {}
  };

  sse.onerror = () => {
    el.streamStatusBadge.innerHTML = '<span>●</span> Stream Finished';
    el.streamStatusBadge.style.color = 'var(--text-dim)';
    if (!state.activeRunData?.isAlive) {
      sse.close();
      if (state.activeLogStream === sse) state.activeLogStream = null;
    }
  };
}

// --- Terminal formatting helpers ---

function streamBadge(kind) {
  const cls = { EXEC: 'stream-tool', TOOL: 'stream-tool', THOUGHT: 'stream-thought', INIT: 'stream-init', DONE: 'stream-complete' }[kind] || 'stream-tool';
  return `<span class="stream-badge ${cls}">${kind}</span>`;
}

function dimText(html) { return `<span class="term-dim">${html}</span>`; }

// Trim HUGE payloads (mcp tool calls, command output) with a marker, escaped last.
function clipEscaped(raw, max = 400) {
  let text = raw == null ? '' : String(raw);
  if (text.length > max) text = `${text.slice(0, max)} … (+${(text.length - max).toLocaleString()} chars)`;
  return escapeHtml(text);
}

// Codex item.completed / claude content blocks → readable lines. '' = skip noise.
function formatCodexItem(item) {
  const it = item || {};
  const out = [];
  if (it.type === 'agent_message') {
    let text = it.text || '';
    // The structured outcome contract arrives as JSON inside the message text.
    const contract = /^[{[]/.test(text.trim()) ? (function () { try { return JSON.parse(text); } catch { return null; } })() : null;
    if (contract && (contract.outcome || contract.summary)) {
      return `<div class="term-msg term-done"><span class="stream-badge stream-complete">COMPLETED</span> <span style="color: var(--success); font-weight: 600;">${escapeHtml(String(contract.outcome || 'done'))}</span><br>${clipEscaped(contract.summary, 600)}</div>`;
    }
    return `<div class="term-msg">${clipEscaped(text, 4000)}</div>`;
  }
  if (it.type === 'command_execution') {
    out.push(`<div class="term-exec">${streamBadge('EXEC')} <span style="color: var(--badge-opencode); font-weight: 600;">bash</span> ${dimText(clipEscaped(it.command || '', 220))}` +
      (it.exit_code != null ? dimText(` (exit ${it.exit_code})`) : '') + '</div>');
    if (it.aggregated_output) out.push(`<div class="term-out">${clipEscaped(it.aggregated_output, 500)}</div>`);
    return out.join('\n');
  }
  if (it.type === 'mcp_tool_call') {
    out.push(`<div class="term-exec">${streamBadge('EXEC')} <span style="color: var(--badge-opencode); font-weight: 600;">${escapeHtml(it.server || 'mcp')}</span>▸${escapeHtml(it.tool || '')} ${dimText(clipEscaped(it.arguments ? JSON.stringify(it.arguments) : '{}', 200))}</div>`);
    const resultText = (it.result?.content || []).filter(c => c.type === 'text' || c.text).map(c => c.text).join('\n') || it.result?.text || '';
    if (resultText) out.push(`<div class="term-out">${clipEscaped(resultText, 500)}</div>`);
    if (it.error) out.push(`<div class="term-out" style="color: #f87171;">${clipEscaped(it.error, 200)}</div>`);
    return out.join('\n');
  }
  if (it.type === 'reasoning') {
    const text = it.text || (it.summary || []).map(s => s.text).join(' ');
    return text ? `<div class="term-exec term-thought">${streamBadge('THOUGHT')} ${clipEscaped(text, 400)}</div>` : '';
  }
  if (it.type === 'file_change') {
    const files = Object.entries(it.changes || {}).map(([file, change]) => `${escapeHtml(file)}${change?.kind ? dimText(` (${escapeHtml(change.kind)})`) : ''}`).join(', ');
    return `<div class="term-exec">${streamBadge('TOOL')} <span style="color: var(--badge-claude); font-weight: 600;">files</span> ${files || dimText('(no files)')}</div>`;
  }
  if (it.type === 'web_search') return `<div class="term-exec">${streamBadge('EXEC')} <span style="color: var(--badge-opencode); font-weight: 600;">web</span> ${dimText(clipEscaped(it.query || '', 120))}</div>`;
  return null;
}

function formatClaudeBlocks(blocks) {
  return (blocks || []).map(block => {
    if (block.type === 'text') return block.text ? `<div class="term-msg">${clipEscaped(block.text, 4000)}</div>` : '';
    if (block.type === 'thinking') return block.thinking ? `<div class="term-exec term-thought">${streamBadge('THOUGHT')} ${clipEscaped(block.thinking, 400)}</div>` : '';
    if (block.type === 'tool_use') {
      return `<div class="term-exec">${streamBadge('TOOL')} <span style="color: var(--badge-claude); font-weight: 600;">${escapeHtml(block.name || '')}</span> ${dimText(clipEscaped(block.input ? JSON.stringify(block.input) : '', 160))}</div>`;
    }
    return '';
  }).filter(Boolean).join('\n');
}

function formatLogLine(rawLine) {
  const trimmed = rawLine.trim();
  if (!trimmed) return '';
  // Wrapper/runtime chrome: highlight banners, hide internal markers.
  if (/^agent-output-(start|end):/.test(trimmed)) return '';
  if (/^agent: provider=/.test(trimmed)) return `<div class="term-banner">${ansiToHtml(escapeHtml(trimmed))}</div>`;
  if (trimmed === '---') return `<span class="term-sep">─────────────────────</span>`;
  if (/^(agent-unit:|Reading additional input|codex-agent:|claude-agent:|opencode-agent:|antigravity-agent:)/.test(trimmed)) {
    return `<span class="term-chrome">${ansiToHtml(escapeHtml(trimmed))}</span>`;
  }
  // OpenCode logfmt harness lines: INFO event noise is hidden; WARN+ stays visible.
  if (trimmed.startsWith('timestamp=')) {
    if (!/ level=(WARN|ERROR|FATAL)\b/.test(trimmed)) return '';
    return `<span class="term-out" style="color: #fbbf24;">${escapeHtml(trimmed.slice(0, 400))}</span>`;
  }
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const obj = JSON.parse(trimmed);
      if (obj.event === 'init') {
        return `<span class="stream-badge stream-init">INIT</span> <span class="term-dim">${escapeHtml(obj.conversation_id || '')}</span> (Model: <span style="color: var(--accent);">${escapeHtml(obj.model || 'default')}</span>)`;
      }
      if (obj.event === 'step_update') {
        const su = obj.step_update || obj.step || {};
        if (su.step_type === 'tool') {
          const toolName = su.tool_name || su.tool_info?.name || su.name || 'tool';
          const params = su.tool_info?.parameters || su.args || {};
          const duration = su.duration_seconds ? ` (${su.duration_seconds.toFixed(2)}s)` : '';
          const output = su.tool_info?.output ? `\n<span style="color: var(--text-dim); font-size: 0.8rem;">${escapeHtml(su.tool_info.output.slice(0, 300))}</span>` : '';
          return `<div style="color: var(--badge-opencode); font-weight: 600; margin-top: 4px;"><span class="stream-badge stream-tool">EXEC</span> ${escapeHtml(toolName)}${duration} <span style="color: var(--text-dim); font-weight: 400;">${escapeHtml(JSON.stringify(params).slice(0, 120))}</span></div>${output}`;
        }
        if (su.step_type === 'agent_response') {
          if (su.text_delta) {
            return clipEscaped(su.text_delta, 4000);
          }
          if (su.usage) {
            return `<span class="term-usage">[Step ${su.step_index || ''} Usage: ${su.usage.total_tokens || 0} tokens]</span>`;
          }
        }
        if (su.thought || su.thinking) {
          return `<div style="color: var(--text-dim); padding: 2px 0 2px 8px; border-left: 2px solid rgba(255,255,255,0.15); margin: 3px 0;"><span class="stream-badge stream-thought">THOUGHT</span> ${clipEscaped(su.thought || su.thinking, 600)}</div>`;
        }
        if (su.tool_calls && Array.isArray(su.tool_calls)) {
          return su.tool_calls.map(tc => `<div style="color: var(--badge-opencode); font-weight: 600;"><span class="stream-badge stream-tool">TOOL</span> ${escapeHtml(tc.name || 'tool')}(${escapeHtml(JSON.stringify(tc.args || {}).slice(0, 100))})</div>`).join('\n');
        }
      }
      if (obj.event === 'result') {
        const resObj = typeof obj.result === 'object' && obj.result !== null ? obj.result : obj;
        const respText = resObj.response || resObj.content || resObj.summary || resObj.output || (typeof obj.result === 'string' ? obj.result : '');
        const duration = resObj.duration_seconds ? ` (${Math.round(resObj.duration_seconds)}s)` : '';
        const tokens = resObj.usage?.total_tokens ? ` · ${formatNumber(resObj.usage.total_tokens)} tokens` : '';
        return `\n<div style="padding: 8px 12px; background: rgba(34, 197, 94, 0.1); border-left: 3px solid var(--success); margin: 8px 0; border-radius: 4px;"><span class="stream-badge stream-complete">COMPLETED</span> <span style="color: var(--success); font-weight: 600;">Task Completed${duration}${tokens}</span>\n${clipEscaped(respText, 4000)}</div>`;
      }
      // --- Codex stream-json ({"type": ...}) ---
      if (obj.type === 'thread.started') {
        return `<span class="stream-badge stream-init">THREAD</span> <span class="term-dim">${escapeHtml(String(obj.thread_id || ''))}</span>`;
      }
      if (obj.type === 'turn.started' || obj.type === 'turn.completed') {
        const usage = obj.usage?.total_tokens || obj.usage?.input_tokens || '';
        return usage ? `<span class="term-usage">${escapeHtml(obj.type)}${obj.type === 'turn.completed' && (obj.usage?.input_tokens || obj.usage?.cached_input_tokens) ? ` · in ${formatNumber(obj.usage.input_tokens || 0)} / cached ${formatNumber(obj.usage.cached_input_tokens || 0)} / out ${formatNumber(obj.usage.output_tokens || 0)} tokens` : ''}</span>` : '';
      }
      if (obj.type === 'turn.failed') {
        return `<div style="color: #f87171; margin: 4px 0;"><span class="stream-badge stream-complete" style="background: rgba(239,68,68,0.12); color: #f87171; border-color: rgba(239,68,68,0.4);">TURN FAILED</span> ${escapeHtml(obj.error?.message || '')}</div>`;
      }
      if (obj.type === 'item.started' || obj.type === 'item.updated' || obj.type === 'stream_event' || obj.type === 'token_count') {
        return ''; // progress noise; the completed counter-event carries the payload
      }
      if (obj.type === 'item.completed') {
        return formatCodexItem(obj.item) ?? '';
      }
      // --- Claude Code stream-json ---
      if (obj.type === 'system') {
        return `<span class="stream-badge stream-init">INIT</span> <span class="term-dim">${escapeHtml(obj.subtype || 'system')}${obj.model ? ' · model ' + escapeHtml(obj.model) : ''}${obj.cwd ? ' · cwd ' + escapeHtml(obj.cwd) : ''}</span>`;
      }
      if (obj.type === 'assistant') {
        return formatClaudeBlocks(obj.message?.content || obj.content) || '';
      }
      if (obj.type === 'user') {
        const results = (obj.message?.content || obj.content || []).filter(b => b.type === 'tool_result');
        if (!results.length) return '';
        return results.map(r => {
          const text = (typeof r.content === 'string' ? r.content : (r.content || []).map(c => c.text || '').join('\n'));
          return `<div class="term-out">${clipEscaped(text, 300)}</div>` + (r.is_error ? `<div class="term-out" style="color: #f87171;">[tool error]</div>` : '');
        }).join('\n');
      }
      if (obj.type === 'tool_use' && !obj.part) {
        return `<span class="stream-badge stream-tool">TOOL</span> <span style="color: var(--badge-claude); font-weight: 600;">${escapeHtml(obj.name || '')}</span> <span class="term-dim">${escapeHtml(JSON.stringify(obj.input || {}).slice(0, 120))}</span>`;
      }
      // --- OpenCode JSONL: {"type": ..., part: {...}} ---
      if (obj.type === 'step_start') return '';
      if (obj.type === 'step_finish') {
        const tokens = obj.part?.tokens;
        return tokens ? `<span class="term-usage">step · in ${formatNumber(tokens.input || 0)} / cached ${formatNumber(tokens.cache?.read || 0)} / out ${formatNumber(tokens.output || 0)} tokens</span>` : '';
      }
      if (obj.type === 'tool_use' && obj.part) {
        const part = obj.part;
        const state = part.state || {};
        const pending = state.status === 'pending';
        const lines = [`<div class="term-exec">${streamBadge('EXEC')} <span style="color: var(--badge-opencode); font-weight: 600;">${escapeHtml(part.tool || 'tool')}</span>${pending ? dimText(' (running)') : state.status === 'error' ? dimText(' (error)') : ''} ${state.input ? dimText(clipEscaped(JSON.stringify(state.input), 200)) : ''}</div>`];
        const output = typeof state.output === 'string' ? state.output : state.output != null ? JSON.stringify(state.output) : '';
        if (state.status === 'error') lines.push(`<div class="term-out" style="color: #f87171;">${clipEscaped(state.error || output, 300)}</div>`);
        else if (output) lines.push(`<div class="term-out">${clipEscaped(output, 500)}</div>`);
        return lines.join('\n');
      }
      if (obj.type === 'text') {
        const text = obj.part?.text ?? obj.text ?? '';
        return text ? `<div class="term-msg">${clipEscaped(text, 4000)}</div>` : '';
      }
      // Unknown structured event: show its type plus a short payload snippet
      // instead of a wall of raw JSON.
      const typeLabel = obj.type || obj.event || obj.kind || 'json';
      return `<span class="term-usage">[compact ${escapeHtml(String(typeLabel))}]</span> <span class="term-dim">${clipEscaped(trimmed, 240)}</span>`;
    } catch {}
  }
  const safeRaw = rawLine.length > 2000
    ? `${rawLine.slice(0, 2000)} … (+${(rawLine.length - 2000).toLocaleString()} chars)`
    : rawLine;
  return ansiToHtml(escapeHtml(safeRaw));
}

// ponytail: coalesce terminal innerHTML rebuilds to ~4 renders/sec and skip hidden tabs
let terminalRenderTimer = null;
function scheduleTerminalRender() {
  if (typeof document !== 'undefined' && document.hidden) {
    state.pendingVisibilityRefresh = true;
    return;
  }
  if (terminalRenderTimer) return;
  terminalRenderTimer = setTimeout(() => {
    terminalRenderTimer = null;
    if (state.selectedRun) renderTerminalLines();
  }, 250);
}

function renderTerminalLines() {
  const query = state.filterLogQuery.toLowerCase();
  const rawLines = state.rawLogLines;
  const formattedLines = state.formattedLogLines;
  let renderedHtmlParts = [];
  let visibleCount = 0;

  if (query) {
    for (let i = 0; i < rawLines.length; i++) {
      if (rawLines[i].toLowerCase().includes(query)) {
        visibleCount++;
        if (formattedLines[i]) renderedHtmlParts.push(formattedLines[i]);
      }
    }
    if (state.logPartialLine && state.logPartialLine.toLowerCase().includes(query)) {
      const partialHtml = formatLogLine(state.logPartialLine);
      if (partialHtml) {
        visibleCount++;
        renderedHtmlParts.push(partialHtml);
      }
    }
  } else {
    visibleCount = formattedLines.length;
    renderedHtmlParts = formattedLines;
    if (state.logPartialLine) {
      const partialHtml = formatLogLine(state.logPartialLine);
      if (partialHtml) {
        renderedHtmlParts = [...formattedLines, partialHtml];
        visibleCount++;
      }
    }
  }

  const hiddenText = state.logTruncatedLines > 0 ? ` · ${formatNumber(state.logTruncatedLines)} older hidden` : '';
  el.logLinesCount.textContent = `${visibleCount} lines${hiddenText}`;
  el.btnLoadOlderLog.disabled = state.logViewMode !== 'live' || !state.selectedRun || state.logStartOffset <= 0;
  el.modalTerminalContent.innerHTML = renderedHtmlParts.length > 0
    ? renderedHtmlParts.join('\n')
    : '<span style="color: var(--text-dim);">No output lines recorded.</span>';

  if (state.autoscroll) {
    el.modalTerminalBox.scrollTop = el.modalTerminalBox.scrollHeight;
  }
}

function getRenderedLogLines() {
  return state.logPartialLine
    ? [...state.rawLogLines, state.logPartialLine]
    : state.rawLogLines;
}

function capRawLogLine(line) {
  return line.length > MAX_RAW_LINE_CHARS
    ? `${line.slice(0, MAX_RAW_LINE_CHARS)} … (+${(line.length - MAX_RAW_LINE_CHARS).toLocaleString()} chars)`
    : line;
}

function appendLogChunk(chunk, reset = false, dropFirstPartial = false) {
  if (state.logViewMode !== 'live') return;
  if (reset) {
    state.rawLogLines = [];
    state.formattedLogLines = [];
    state.logPartialLine = '';
  }

  const parts = (state.logPartialLine + chunk).split('\n');
  state.logPartialLine = parts.pop() || '';
  if (dropFirstPartial && parts.length > 0) {
    const dropped = parts.shift();
    state.logStartOffset += new TextEncoder().encode(dropped + '\n').length;
  }

  for (const line of parts) {
    const html = formatLogLine(line);
    if (!html) continue;
    state.rawLogLines.push(capRawLogLine(line));
    state.formattedLogLines.push(html);
  }

  if (state.rawLogLines.length > MAX_TERMINAL_LINES) {
    const removeCount = state.rawLogLines.length - MAX_TERMINAL_LINES;
    state.rawLogLines.splice(0, removeCount);
    state.formattedLogLines.splice(0, removeCount);
    state.logTruncatedLines += removeCount;
  }
}

function prependLogChunk(chunk, nextOffset) {
  const lines = chunk.split('\n');
  let actualOffset = nextOffset;
  if (nextOffset > 0 && lines.length > 0) {
    const dropped = lines.shift();
    const candidateOffset = nextOffset + new TextEncoder().encode(dropped + '\n').length;
    if (candidateOffset < state.logStartOffset) {
      actualOffset = candidateOffset;
    }
  }
  const newRaw = [];
  const newHtml = [];
  for (const line of lines) {
    if (!line) continue;
    const html = formatLogLine(line);
    if (!html) continue;
    newRaw.push(capRawLogLine(line));
    newHtml.push(html);
  }
  state.rawLogLines.unshift(...newRaw);
  state.formattedLogLines.unshift(...newHtml);
  state.logStartOffset = actualOffset;

  if (state.rawLogLines.length > MAX_TERMINAL_LINES) {
    const removeCount = state.rawLogLines.length - MAX_TERMINAL_LINES;
    state.rawLogLines.splice(-removeCount, removeCount);
    state.formattedLogLines.splice(-removeCount, removeCount);
    state.logTruncatedLines += removeCount;
  }
}

async function loadOlderLogWindow() {
  if (!state.selectedRun || state.logStartOffset <= 0) return;
  const nextOffset = Math.max(0, state.logStartOffset - INITIAL_LOG_TAIL_BYTES);
  const limit = state.logStartOffset - nextOffset;
  const previousLabel = el.btnLoadOlderLog.textContent;
  el.btnLoadOlderLog.disabled = true;
  el.btnLoadOlderLog.textContent = 'Loading...';

  try {
    const res = await fetch(`/api/logs/${encodeURIComponent(state.selectedRun)}?offset=${nextOffset}&limit=${limit}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    prependLogChunk(await res.text(), nextOffset);
    renderTerminalLines();
  } catch (err) {
    showToast(`Failed to load older log: ${err.message}`);
  } finally {
    el.btnLoadOlderLog.disabled = state.logStartOffset <= 0;
    el.btnLoadOlderLog.textContent = previousLabel;
  }
}

async function searchFullLog() {
  if (state.logViewMode === 'search') {
    state.logViewMode = 'live';
    el.btnSearchFullLog.textContent = 'Search Full Log';
    if (state.selectedRun) startLogStream(state.selectedRun);
    return;
  }

  const q = state.filterLogQuery || el.logSearchInput.value.trim();
  if (!state.selectedRun || !q) return;

  const previousLabel = el.btnSearchFullLog.textContent;
  el.btnSearchFullLog.disabled = true;
  el.btnSearchFullLog.textContent = 'Searching...';

  try {
    const res = await fetch(`/api/logs/${encodeURIComponent(state.selectedRun)}/search?q=${encodeURIComponent(q)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    const lines = (data.matches || []).map(m => `line ${m.line}: ${m.text}`);
    state.logViewMode = 'search';
    state.rawLogLines = lines.length > 0 ? lines.map(capRawLogLine) : [`No full-log matches for "${q}".`];
    state.formattedLogLines = state.rawLogLines.map(l => formatLogLine(l)).filter(Boolean);
    state.logPartialLine = '';
    state.logTruncatedLines = 0;
    el.btnSearchFullLog.textContent = 'Back to Live';
    renderTerminalLines();
  } catch (err) {
    showToast(`Full-log search failed: ${err.message}`);
  } finally {
    el.btnSearchFullLog.disabled = false;
    if (state.logViewMode !== 'search') el.btnSearchFullLog.textContent = previousLabel;
  }
}

function looksLikeRawLog(text) {
  const sample = String(text || '').slice(0, 2000);
  return (
    sample.startsWith('agent: provider=') ||
    sample.startsWith('subagent: provider=') ||
    /timestamp=\S+\s+level=(?:INFO|WARN|ERROR)\s+run=/.test(sample)
  );
}

// --- Process Management ---

async function killProcess(pid, filename) {
  if (!confirm(`Are you sure you want to terminate agent process PID ${pid}?`)) return;
  try {
    const res = await fetch(`/api/runs/${encodeURIComponent(filename)}/kill`, { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      alert(`Process tree for PID ${pid} terminated.`);
      fetchStats();
      fetchRuns();
      if (state.selectedRun === filename) openWorkspaceModal(filename);
    } else {
      alert(`Could not terminate process: ${data.error || 'Unknown error'}`);
    }
  } catch (err) {
    alert(`Kill request failed: ${err.message}`);
  }
}

async function killAllDangling() {
  if (!confirm(`Terminate all ${state.danglingProcesses.length} dangling agent processes on the system?`)) return;
  try {
    const res = await fetch('/api/dangling/kill-all', { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      alert(`Terminated ${data.killedCount ?? data.terminatedCount ?? 0} dangling agent processes.`);
      closeDanglingModal();
      fetchStats();
    }
  } catch (err) {
    alert(`Failed to terminate dangling processes: ${err.message}`);
  }
}

function openDanglingModal() {
  el.danglingListContainer.innerHTML = '';
  if (state.danglingProcesses.length === 0) {
    el.danglingListContainer.innerHTML = '<div style="color: var(--text-dim);">No dangling agent processes detected.</div>';
  } else {
    for (const proc of state.danglingProcesses) {
      const item = document.createElement('div');
      item.className = 'dangling-item';
      item.innerHTML = `
        <div style="display: flex; flex-direction: column;">
          <span class="dangling-pid">PID: ${proc.pid}</span>
          <span class="dangling-cmd">${escapeHtml(proc.cmd || '')}</span>
        </div>
        <button class="btn btn-sm btn-danger btn-kill-single">Kill</button>
      `;
      item.querySelector('.btn-kill-single').addEventListener('click', async () => {
        await fetch(`/api/dangling/${proc.pid}/kill`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ started: proc.started }),
        });
        fetchStats();
        openDanglingModal();
      });
      el.danglingListContainer.appendChild(item);
    }
  }

  el.danglingModalOverlay.classList.add('open');
  el.danglingModal.classList.add('open');
  updateModalBodyLock();
}

function closeDanglingModal() {
  el.danglingModalOverlay.classList.remove('open');
  el.danglingModal.classList.remove('open');
  updateModalBodyLock();
}

// --- Prune Logs ---
const prune = { seq: 0, previewed: null, deleting: false, returnFocus: null };

async function requestPrune(olderThan, confirmDelete) {
  const res = await fetch('/api/logs/prune', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ olderThan, confirm: confirmDelete }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function describePrune({ removed, bytes }) {
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = bytes > 0 ? Math.min(units.length - 1, Math.floor(Math.log2(bytes) / 10)) : 0;
  return `${removed} ${removed === 1 ? 'log' : 'logs'}, ${Math.round(bytes / 1024 ** i * 10) / 10} ${units[i]}`;
}

async function previewPrune() {
  if (prune.deleting) return;
  const seq = ++prune.seq;
  const olderThan = el.pruneOlderThan.value;
  prune.previewed = null;
  el.btnConfirmPrune.disabled = true;
  el.pruneResult.textContent = 'Checking…';
  try {
    const data = await requestPrune(olderThan, false);
    if (seq !== prune.seq) return;
    const summary = data.removed ? `${describePrune(data)}. Run history is kept.` : 'No logs are that old.';
    el.pruneResult.textContent = data.writable ? summary
      : `${summary} Deleting is disabled: the logs directory is read-only (drop ":ro" from the Docker logs mount).`;
    if (data.writable && data.removed) {
      prune.previewed = olderThan;
      el.btnConfirmPrune.disabled = false;
    }
  } catch (err) {
    if (seq === prune.seq) el.pruneResult.textContent = `Could not preview: ${err.message}`;
  }
}

async function confirmPrune() {
  const olderThan = prune.previewed;
  if (prune.deleting || !olderThan || olderThan !== el.pruneOlderThan.value) return;
  prune.deleting = true;
  prune.previewed = null;
  el.btnConfirmPrune.disabled = true;
  el.pruneOlderThan.disabled = true;
  el.pruneResult.textContent = 'Deleting…';
  try {
    const data = await requestPrune(olderThan, true);
    closePruneModal();
    showToast(`Deleted ${describePrune(data)}`);
  } catch (err) {
    el.pruneResult.textContent = `Could not delete: ${err.message}`;
  } finally {
    prune.deleting = false;
    el.pruneOlderThan.disabled = false;
    // A failed delete may still have removed some files.
    fetchStats();
    fetchAnalytics();
    fetchWorkspaces();
    fetchRuns();
  }
}

function openPruneModal() {
  prune.returnFocus = document.activeElement;
  el.pruneModalOverlay.classList.add('open');
  el.pruneModal.classList.add('open');
  updateModalBodyLock();
  if (!prune.deleting) el.pruneOlderThan.value = '30d';
  (prune.deleting ? el.btnCancelPrune : el.pruneOlderThan).focus();
  previewPrune();
}

function closePruneModal() {
  if (!el.pruneModal.classList.contains('open')) return;
  prune.seq++;
  el.pruneModalOverlay.classList.remove('open');
  el.pruneModal.classList.remove('open');
  updateModalBodyLock();
  prune.returnFocus?.focus();
}

function openShortcutsModal() {
  el.shortcutsModalOverlay.classList.add('open');
  el.shortcutsModal.classList.add('open');
  updateModalBodyLock();
}

function closeShortcutsModal() {
  el.shortcutsModalOverlay.classList.remove('open');
  el.shortcutsModal.classList.remove('open');
  updateModalBodyLock();
}

// --- Formatters & Parsers ---

function formatTableTime(isoOrStr) {
  if (!isoOrStr) return { date: '-', time: '' };
  try {
    const d = new Date(isoOrStr);
    if (isNaN(d.getTime())) {
      if (isoOrStr.includes(', ')) {
        const [dPart, tPart] = isoOrStr.split(', ');
        return { date: dPart, time: tPart };
      }
      return { date: isoOrStr, time: '' };
    }
    const date = d.toLocaleDateString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short'
    });
    const time = d.toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true
    });
    return { date, time };
  } catch {
    return { date: isoOrStr, time: '' };
  }
}

function formatISTTime(isoOrStr) {
  if (!isoOrStr) return '-';
  if (isoOrStr.includes(' ')) return isoOrStr;
  try {
    const d = new Date(isoOrStr);
    if (isNaN(d.getTime())) return isoOrStr;
    return d.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true
    });
  } catch {
    return isoOrStr;
  }
}

function formatNumber(num) {
  if (num >= 1000000) return (num / 1000000).toFixed(1) + 'M';
  if (num >= 1000) return (num / 1000).toFixed(1) + 'k';
  return String(num);
}

function formatBytes(bytes) {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// SGR color map: basic + bright foregrounds. Other CSI sequences (cursor
// moves, erases) are dropped — they only matter inside real terminal cells.
const ANSI_FG = {
  30: '#64748b', 31: '#f87171', 32: '#4ade80', 33: '#fbbf24',
  34: '#60a5fa', 35: '#c084fc', 36: '#38bdf8', 37: '#e2e8f0',
  90: '#64748b', 91: '#f87171', 92: '#4ade80', 93: '#fbbf24',
  94: '#60a5fa', 95: '#c084fc', 96: '#38bdf8', 97: '#f8fafc',
};

function ansiToHtml(str) {
  const CSI = /\x1B\[([0-9;]*)([a-zA-Z])/g;
  let out = '', at = 0, color = null, bold = false, dim = false, open = false, m;
  const flush = () => { if (open) { out += '</span>'; open = false; } };
  const style = () => {
    const parts = [];
    if (color) parts.push(`color: ${color}`);
    if (bold) parts.push('font-weight: bold');
    if (dim) parts.push('opacity: 0.55');
    return parts.join('; ') || null;
  };
  const openSpan = () => { flush(); const s = style(); if (s) { out += `<span style="${s}">`; open = true; } };
  while ((m = CSI.exec(str))) {
    out += str.slice(at, m.index);
    at = CSI.lastIndex;
    if (m[2] !== 'm') continue; // non-color sequences (cursor/erase): drop
    const params = m[1].split(';').filter(Boolean);
    if (!params.length) params.push('0');
    let changed = false;
    for (let i = 0; i < params.length; i++) {
      if (params[i] === '38' || params[i] === '48') { i += 2; continue; } // extended/256-color: skip
      const n = Number(params[i]);
      if (n === 0) { color = null; bold = false; dim = false; changed = true; }
      else if (n === 1) { bold = true; changed = true; }
      else if (n === 2) { dim = true; changed = true; }
      else if (n === 22) { bold = false; dim = false; changed = true; }
      else if (ANSI_FG[n]) { color = ANSI_FG[n]; changed = true; }
      else if (n === 39) { color = null; changed = true; }
    }
    if (changed) openSpan();
  }
  out += str.slice(at);
  flush();
  return out;
}


function renderDiffToHtml(diffText) {
  if (!diffText) return '<div class="diff-empty">No diff captured.</div>';
  let truncatedNotice = '';
  let working = diffText;
  if (working.length > MAX_RENDERED_DIFF_CHARS) {
    working = working.slice(0, MAX_RENDERED_DIFF_CHARS);
    truncatedNotice = `\n<span class="diff-line-header">… diff truncated in viewer (exceeded ${formatBytes(MAX_RENDERED_DIFF_CHARS)}; inspect Raw Log for full output) …</span>`;
  }
  const allLines = working.split('\n');
  const lines = allLines.length > MAX_RENDERED_DIFF_LINES ? allLines.slice(0, MAX_RENDERED_DIFF_LINES) : allLines;
  if (allLines.length > MAX_RENDERED_DIFF_LINES && !truncatedNotice) {
    truncatedNotice = `\n<span class="diff-line-header">… diff truncated in viewer (${allLines.length - MAX_RENDERED_DIFF_LINES} more lines) …</span>`;
  }
  return lines.map(line => {
    const escaped = escapeHtml(line);
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff --git')) {
      return `<span class="diff-line-header">${escaped}</span>`;
    } else if (line.startsWith('+')) {
      return `<span class="diff-line-add">${escaped}</span>`;
    } else if (line.startsWith('-')) {
      return `<span class="diff-line-del">${escaped}</span>`;
    } else if (line.startsWith('@@')) {
      return `<span class="diff-line-header">${escaped}</span>`;
    }
    return `<span class="diff-line-context">${escaped}</span>`;
  }).join('\n') + truncatedNotice;
}

function renderDiffsTab(meta) {
  const files = meta.filesModified || [];
  const diffText = meta.diffs || null;

  if (files.length === 0 && !diffText) {
    el.modalDiffContainer.innerHTML = '<div class="diff-empty">No changed files or git diff captured for this run.</div>';
    return;
  }

  let html = '';

  // Render Modified Files Section
  if (files.length > 0) {
    html += `
      <div class="diff-files-summary">
        <div class="diff-files-header">
          ${ICONS.folder}
          <strong>Modified Files (${files.length})</strong>
          <span style="font-size: 0.75rem; color: var(--text-dim); margin-left: auto; display: flex; align-items: center; gap: 4px;">${meta.isAlive ? `${ICONS.bolt} Active Execution` : 'Completed Session'}</span>
        </div>
        <div class="diff-files-list">
          ${files.map(f => `
            <div class="diff-file-row">
              <span class="diff-file-icon" style="display: flex; align-items: center;">${ICONS.edit}</span>
              <span class="diff-file-path">${escapeHtml(f)}</span>
              <button class="tool-btn-copy" data-copy-path="${escapeHtml(f)}" title="Copy file path">${ICONS.copy}</button>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  // Render Diff Output Section if available
  if (diffText) {
    html += `
      <div class="diff-content-block">
        <div class="diff-content-header">
          ${ICONS.file}
          <strong>Unified Git Diff</strong>
        </div>
        <pre class="diff-code">${renderDiffToHtml(diffText)}</pre>
      </div>
    `;
  } else if (meta.isAlive) {
    html += `
      <div class="diff-live-notice">
        ${ICONS.info}
        <span>Unified git diff is generated when the session finalizes. You can inspect the live modified files above or watch the real-time terminal output.</span>
      </div>
    `;
  }

  el.modalDiffContainer.innerHTML = html;
}

function renderMarkdownToHtml(md) {
  if (!md) return '';
  let html = escapeHtml(md);

  // Fenced Code blocks
  html = html.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (match, lang, code) => {
    return `<pre><code class="language-${lang}">${code}</code></pre>`;
  });

  // Inline code
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');

  // Headings
  html = html.replace(/^### (.*$)/gim, '<h3>$1</h3>');
  html = html.replace(/^## (.*$)/gim, '<h2>$1</h2>');
  html = html.replace(/^# (.*$)/gim, '<h1>$1</h1>');

  // Bold & Italic
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');

  // Unordered Lists
  html = html.replace(/^\s*-\s+(.*$)/gim, '<li>$1</li>');
  html = html.replace(/(<li>.*<\/li>)/s, '<ul>$1</ul>');

  // Paragraphs
  html = html.replace(/\n\n+/g, '</p><p>');
  html = `<p>${html}</p>`;

  return html;
}

function flashButtonCopied(btn, text = 'Copied!') {
  if (!btn) return;
  const originalHtml = btn.dataset.origHtml || btn.innerHTML;
  btn.dataset.origHtml = originalHtml;
  btn.classList.add('btn-copied-flash');
  if (btn.querySelector('.ui-icon') && !btn.textContent.trim()) {
    btn.innerHTML = ICONS.check;
  } else {
    btn.textContent = text;
  }
  setTimeout(() => {
    btn.innerHTML = originalHtml;
    btn.classList.remove('btn-copied-flash');
    delete btn.dataset.origHtml;
  }, 1500);
}

async function copyToClipboard(text, successMsg = 'Copied to clipboard!') {
  if (!text) return false;
  let copied = false;

  // 1. Modern Async Clipboard API (Secure Context)
  if (navigator?.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch (err) {
      // Focus or permissions failure; fall through to execCommand
    }
  }

  // 2. Universal execCommand fallback (works on non-localhost HTTP, LAN, iframes, older browsers)
  if (!copied && typeof document !== 'undefined') {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.contain = 'strict';
      textarea.style.position = 'fixed';
      textarea.style.top = '0';
      textarea.style.left = '-9999px';
      textarea.style.opacity = '0';
      textarea.style.pointerEvents = 'none';
      document.body.appendChild(textarea);
      textarea.select();
      textarea.setSelectionRange(0, textarea.value.length);
      copied = document.execCommand('copy');
      document.body.removeChild(textarea);
    } catch (err) {
      copied = false;
    }
  }

  // 3. Fallback to prompt as last resort
  if (!copied) {
    try {
      window.prompt('Copy to clipboard: Ctrl+C, Enter', text);
      copied = true;
    } catch (err) {
      copied = false;
    }
  }

  if (copied && successMsg) {
    showToast(successMsg);
  }
  return copied;
}

function formatProviderName(p) {
  const map = {
    codex: 'Codex',
    claude: 'Claude Code',
    opencode: 'OpenCode',
    antigravity: 'Antigravity',
    agy: 'Antigravity',
  };
  return map[String(p).toLowerCase()] || p;
}

function showToast(msg) {
  const toast = document.createElement('div');
  toast.textContent = msg;
  toast.style.position = 'fixed';
  toast.style.bottom = '2rem';
  toast.style.right = '2rem';
  toast.style.padding = '0.6rem 1.2rem';
  toast.style.backgroundColor = 'var(--accent)';
  toast.style.color = '#000000';
  toast.style.fontWeight = '700';
  toast.style.fontSize = '0.85rem';
  toast.style.borderRadius = '8px';
  toast.style.boxShadow = '0 10px 25px rgba(0,0,0,0.5)';
  toast.style.zIndex = '9999';
  toast.style.transition = 'opacity 0.3s ease';
  document.body.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    setTimeout(() => toast.remove(), 300);
  }, 2200);
}

// --- Global Event Listeners & Shortcuts ---

function initEventListeners() {
  // Theme Selector
  if (el.themeSelector) {
    el.themeSelector.value = state.theme;
    el.themeSelector.addEventListener('change', (e) => applyTheme(e.target.value));
  }
  applyTheme(state.theme);

  // Density Controls
  el.btnDensityComfortable.addEventListener('click', () => applyDensity('comfortable'));
  el.btnDensityCompact.addEventListener('click', () => applyDensity('compact'));
  applyDensity(state.density);

  // Notification Toggle
  el.btnToggleNotif.addEventListener('click', () => {
    state.notificationsEnabled = !state.notificationsEnabled;
    localStorage.setItem('agent_relay_notif', state.notificationsEnabled);
    updateNotifButton();
    if (state.notificationsEnabled) {
      if ('Notification' in window && Notification.permission !== 'granted') {
        Notification.requestPermission();
      }
      playChime('success');
      showToast('Sound & Notifications enabled');
    } else {
      showToast('Sound & Notifications disabled');
    }
  });
  updateNotifButton();

  // Search filter with debounce
  let searchTimer = null;
  el.filterSearch.addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.filterSearch = e.target.value.trim();
      state.pageOffset = 0;
      fetchRuns();
    }, 250);
  });

  // Provider Filter Buttons
  el.providerFilters.querySelectorAll('.seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      el.providerFilters.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.filterProvider = btn.dataset.provider;
      state.pageOffset = 0;
      fetchRuns();
    });
  });

  // Status Filter Buttons
  el.statusFilters.querySelectorAll('.seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      el.statusFilters.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.filterStatus = btn.dataset.status;
      state.pageOffset = 0;
      fetchRuns();
    });
  });

  // Outcome Filter Buttons
  el.outcomeFilters.querySelectorAll('.seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      el.outcomeFilters.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.filterOutcome = btn.dataset.outcome;
      state.pageOffset = 0;
      fetchRuns();
    });
  });

  // Attention Filter Button
  el.attentionFilters.querySelectorAll('.seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const next = state.filterAttention === '1' ? '0' : '1';
      state.filterAttention = next;
      btn.dataset.attention = next;
      btn.classList.toggle('active', next === '1');
      state.pageOffset = 0;
      fetchRuns();
    });
  });

  // Pagination
  el.btnPrevPage.addEventListener('click', () => {
    if (state.pageOffset > 0) {
      state.pageOffset = Math.max(0, state.pageOffset - state.pageLimit);
      fetchRuns();
    }
  });

  el.btnNextPage.addEventListener('click', () => {
    if (state.pageOffset + state.pageLimit < state.totalRuns) {
      state.pageOffset += state.pageLimit;
      fetchRuns();
    }
  });

  // Refresh button
  el.btnRefresh.addEventListener('click', () => {
    fetchStats();
    fetchAnalytics();
    fetchWorkspaces();
    fetchRuns();
    showToast('Refreshed monitor data');
  });

  // Fullscreen Modal Controls & Tabs
  el.btnCloseWorkspaceModal.addEventListener('click', closeWorkspaceModal);
  el.workspaceModalOverlay.addEventListener('click', closeWorkspaceModal);
  el.btnToggleFullscreen.addEventListener('click', toggleFullscreenModal);
  el.btnModalCopyLog.addEventListener('click', () => {
    const logText = getRenderedLogLines().join('\n');
    if (logText && logText.trim()) {
      copyToClipboard(logText, 'Visible log window copied to clipboard!').then(ok => {
        if (ok) flashButtonCopied(el.btnModalCopyLog);
      });
    } else {
      showToast('No log content available to copy');
    }
  });

  // Mobile Details / Sidebar Toggle
  const modalSidebar = document.getElementById('modal-sidebar');
  const btnSidebarMobileToggle = document.getElementById('btn-sidebar-mobile-toggle');
  const btnModalMobileDetails = document.getElementById('btn-modal-mobile-details');

  const toggleSidebarMobile = () => {
    if (modalSidebar) {
      modalSidebar.classList.toggle('mobile-expanded');
      const isExpanded = modalSidebar.classList.contains('mobile-expanded');
      const hint = modalSidebar.querySelector('.fs-toggle-hint');
      if (hint) hint.textContent = isExpanded ? 'tap to collapse' : 'tap to view';
      if (btnModalMobileDetails) {
        btnModalMobileDetails.classList.toggle('active', isExpanded);
      }
    }
  };

  if (btnSidebarMobileToggle) {
    btnSidebarMobileToggle.addEventListener('click', toggleSidebarMobile);
  }
  if (btnModalMobileDetails) {
    btnModalMobileDetails.addEventListener('click', toggleSidebarMobile);
  }

  el.fsTabs.forEach(tab => {
    tab.addEventListener('click', () => switchModalTab(tab.dataset.tab));
  });

  // Terminal Controls
  el.chkAutoscroll.addEventListener('change', (e) => state.autoscroll = e.target.checked);
  el.chkWrap.addEventListener('change', (e) => {
    state.wordWrap = e.target.checked;
    el.modalTerminalContent.style.whiteSpace = state.wordWrap ? 'pre-wrap' : 'pre';
  });

  el.logSearchInput.addEventListener('input', (e) => {
    state.filterLogQuery = e.target.value.trim();
    renderTerminalLines();
  });
  el.btnLoadOlderLog.addEventListener('click', loadOlderLogWindow);
  el.btnSearchFullLog.addEventListener('click', searchFullLog);

  // Tools & Commands Tab Controls
  if (el.toolsFilterPills) {
    el.toolsFilterPills.querySelectorAll('.tool-pill').forEach(pill => {
      pill.addEventListener('click', () => {
        el.toolsFilterPills.querySelectorAll('.tool-pill').forEach(p => p.classList.remove('active'));
        pill.classList.add('active');
        state.toolFilterType = pill.dataset.toolType;
        renderToolsTab();
      });
    });
  }

  if (el.toolSearchInput) {
    el.toolSearchInput.addEventListener('input', (e) => {
      state.toolFilterQuery = e.target.value.trim();
      renderToolsTab();
    });
  }

  // Delegated copy listeners for modal tools & diffs (avoid per-card listener allocations)
  if (el.modalToolsContainer) {
    el.modalToolsContainer.addEventListener('click', (e) => {
      const btn = e.target.closest('.tool-btn-copy');
      if (!btn) return;
      const idx = parseInt(btn.dataset.copyIdx, 10);
      const item = state.filteredToolCalls?.[idx];
      if (item && item.detail) {
        copyToClipboard(item.detail, 'Copied tool command!').then(ok => {
          if (ok) {
            btn.innerHTML = ICONS.check;
            setTimeout(() => { btn.innerHTML = ICONS.copy; }, 1500);
          }
        });
      }
    });
  }

  if (el.modalDiffContainer) {
    el.modalDiffContainer.addEventListener('click', (e) => {
      const btn = e.target.closest('.tool-btn-copy');
      if (!btn) return;
      e.stopPropagation();
      const p = btn.dataset.copyPath;
      if (p) {
        copyToClipboard(p, `Copied: ${p}`).then(ok => {
          if (ok) {
            btn.innerHTML = ICONS.check;
            setTimeout(() => { btn.innerHTML = ICONS.copy; }, 1500);
          }
        });
      }
    });
  }

  // Resume deferred refreshes when tab returns to foreground
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.pendingVisibilityRefresh) {
      state.pendingVisibilityRefresh = false;
      fetchStats();
      fetchAnalytics();
      fetchRuns();
      fetchWorkspaces();
      if (state.selectedRun) {
        renderTerminalLines();
        if (state.activeRunData?.isAlive) refreshOpenModalData(state.selectedRun);
      }
    }
  });

  // Dangling Modal
  el.danglingChip.addEventListener('click', openDanglingModal);
  el.btnKillAllDangling.addEventListener('click', (e) => {
    e.stopPropagation();
    killAllDangling();
  });
  el.btnCloseDanglingModal.addEventListener('click', closeDanglingModal);
  el.btnDismissDangling.addEventListener('click', closeDanglingModal);
  el.danglingModalOverlay.addEventListener('click', closeDanglingModal);
  el.btnModalKillAll.addEventListener('click', killAllDangling);

  // Prune Logs Modal
  el.btnPruneLogs.addEventListener('click', openPruneModal);
  el.btnClosePruneModal.addEventListener('click', closePruneModal);
  el.btnCancelPrune.addEventListener('click', closePruneModal);
  el.pruneModalOverlay.addEventListener('click', closePruneModal);
  el.pruneOlderThan.addEventListener('change', previewPrune);
  el.btnConfirmPrune.addEventListener('click', confirmPrune);

  // Shortcuts Modal
  el.btnShortcuts.addEventListener('click', openShortcutsModal);
  el.btnCloseShortcutsModal.addEventListener('click', closeShortcutsModal);
  el.btnDismissShortcuts.addEventListener('click', closeShortcutsModal);
  el.shortcutsModalOverlay.addEventListener('click', closeShortcutsModal);

  // Keyboard Shortcuts Handler
  document.addEventListener('keydown', (e) => {
    const isInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName);

    // Dashboard shortcuts must not act behind the prune dialog or swallow its Enter.
    if (el.pruneModal.classList.contains('open')) {
      if (e.key === 'Escape') closePruneModal();
      return;
    }

    if (e.key === 'Escape') {
      closeWorkspaceModal();
      closeDanglingModal();
      closeShortcutsModal();
      if (isInput) document.activeElement.blur();
      return;
    }

    if (isInput) return;

    if (e.key === '/') {
      e.preventDefault();
      el.filterSearch.focus();
    } else if (e.key === '?' || (e.shiftKey && e.key === '?')) {
      e.preventDefault();
      openShortcutsModal();
    } else if (e.key === 'f' || e.key === 'F') {
      if (el.workspaceModal.classList.contains('open')) {
        e.preventDefault();
        toggleFullscreenModal();
      }
    } else if (e.key === 'r' || e.key === 'R') {
      e.preventDefault();
      fetchStats();
      fetchRuns();
      showToast('Refreshed data');
    } else if (e.key === 't' || e.key === 'T') {
      e.preventDefault();
      const themes = ['midnight', 'light', 'latte', 'catppuccin', 'tokyo', 'oled'];
      const nextTheme = themes[(themes.indexOf(state.theme) + 1) % themes.length];
      applyTheme(nextTheme);
      showToast(`Switched to ${nextTheme} theme`);
    } else if (e.key === 'j' || e.key === 'ArrowDown') {
      e.preventDefault();
      if (state.historyRuns.length > 0) {
        state.selectedRowIndex = Math.min(state.historyRuns.length - 1, state.selectedRowIndex + 1);
        renderHistoryTable();
      }
    } else if (e.key === 'k' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (state.historyRuns.length > 0) {
        state.selectedRowIndex = Math.max(0, state.selectedRowIndex - 1);
        renderHistoryTable();
      }
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (state.selectedRowIndex >= 0 && state.selectedRowIndex < state.historyRuns.length) {
        e.preventDefault();
        openWorkspaceModal(state.historyRuns[state.selectedRowIndex].filename);
      }
    }
  });
}

function updateNotifButton() {
  if (state.notificationsEnabled) {
    el.iconNotifOff.style.display = 'none';
    el.iconNotifOn.style.display = 'block';
  } else {
    el.iconNotifOff.style.display = 'block';
    el.iconNotifOn.style.display = 'none';
  }
}

// --- Global SSE Connection ---
function initSSE() {
  const evtSource = new EventSource('/api/events');

  evtSource.onmessage = (e) => {
    try {
      const data = JSON.parse(e.data);
      if (data.type === 'stats_update') {
        el.activeCount.textContent = data.activeCount || 0;
        el.todayCount.textContent = data.todayCount || 0;
        el.totalCount.textContent = data.totalCount || 0;
        el.activeBadge.textContent = `${data.activeCount || 0} Running`;
        renderActiveCards(data.activeRuns || []);

        if (data.analytics) {
          if (el.kpiTokensVal) el.kpiTokensVal.textContent = formatNumber(data.analytics.totalTokens || 0);
          if (el.kpiDurationVal) el.kpiDurationVal.textContent = `${data.analytics.avgDurationSec || 0}s`;
          if (el.kpiSuccessVal) el.kpiSuccessVal.textContent = `${data.analytics.successRate || 100}%`;
          if (el.attentionCount) el.attentionCount.textContent = data.analytics.attentionCount || 0;
        }

        const statsSig = `${data.totalCount || 0}:${data.activeCount || 0}:${data.todayCount || 0}:${data.analytics?.attentionCount || 0}:${(data.activeRuns || []).map(r => `${r.filename}:${r.status}`).join(',')}`;
        const sigChanged = statsSig !== state.lastStatsSig;
        state.lastStatsSig = statsSig;

        if (sigChanged) {
          scheduleDashboardRefresh();
          scheduleWorkspaceRefresh();
        }
        if (state.selectedRun && (
          state.activeRunData?.isAlive ||
          (data.activeRuns || []).some(r => r.filename === state.selectedRun) ||
          sigChanged
        )) {
          scheduleModalMetadataRefresh();
        }
      }
    } catch {}
  };

  evtSource.onerror = () => {
    el.liveIndicator.innerHTML = '<span class="indicator-dot" style="background-color: var(--danger);"></span> Reconnecting...';
  };

  evtSource.onopen = () => {
    el.liveIndicator.innerHTML = '<span class="indicator-dot"></span> Live Sync';
    fetchStats();
    fetchAnalytics();
    fetchRuns();
    fetchWorkspaces();
    scheduleModalMetadataRefresh();
  };

  // Keep the dashboard current while EventSource retries a broken connection.
  setInterval(() => {
    if (evtSource.readyState === EventSource.OPEN) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    fetchStats();
    fetchAnalytics();
    fetchRuns();
    fetchWorkspaces();
    scheduleModalMetadataRefresh();
  }, 15000);
}

function scheduleDashboardRefresh() {
  if (typeof document !== 'undefined' && document.hidden) {
    state.pendingVisibilityRefresh = true;
    return;
  }
  if (state.dashboardRefreshTimer) return;
  state.dashboardRefreshTimer = setTimeout(() => {
    state.dashboardRefreshTimer = null;
    fetchRuns();
  }, 500);
}

function scheduleWorkspaceRefresh() {
  if (typeof document !== 'undefined' && document.hidden) {
    state.pendingVisibilityRefresh = true;
    return;
  }
  if (state.workspaceRefreshTimer) return;
  state.workspaceRefreshTimer = setTimeout(() => {
    state.workspaceRefreshTimer = null;
    fetchWorkspaces();
  }, 5000);
}

function scheduleModalMetadataRefresh() {
  if (!state.selectedRun) return;
  if (typeof document !== 'undefined' && document.hidden) {
    state.pendingVisibilityRefresh = true;
    return;
  }
  if (state.modalRefreshTimer) return;
  state.modalRefreshTimer = setTimeout(() => {
    const filename = state.selectedRun;
    state.modalRefreshTimer = null;
    if (filename) refreshOpenModalData(filename);
  }, 500);
}

// --- Dashboard Authentication Bootstrap ---
let dashboardBootstrapped = false;

function showAuthModal(errorMessage = '') {
  const overlay = document.getElementById('auth-modal-overlay');
  const modal = document.getElementById('auth-modal');
  const errEl = document.getElementById('auth-error-msg');
  const input = document.getElementById('auth-token-input');
  if (errEl) {
    errEl.textContent = errorMessage;
    errEl.style.display = errorMessage ? 'block' : 'none';
  }
  if (overlay) overlay.classList.add('open');
  if (modal) modal.classList.add('open');
  if (input) setTimeout(() => input.focus(), 50);
}

function hideAuthModal() {
  const overlay = document.getElementById('auth-modal-overlay');
  const modal = document.getElementById('auth-modal');
  const errEl = document.getElementById('auth-error-msg');
  if (errEl) {
    errEl.textContent = '';
    errEl.style.display = 'none';
  }
  if (overlay) overlay.classList.remove('open');
  if (modal) modal.classList.remove('open');
}

function extractHashToken() {
  const hash = (window.location.hash || '').replace(/^#/, '');
  if (!hash) return null;
  const params = new URLSearchParams(hash);
  const token = params.get('token');
  if (!token) return null;
  params.delete('token');
  const remaining = params.toString();
  const nextUrl = `${window.location.pathname}${window.location.search}${remaining ? `#${remaining}` : ''}`;
  try {
    window.history.replaceState(null, '', nextUrl);
  } catch {}
  return token.trim();
}

async function loginWithDashboardToken(token) {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });
  return res.ok;
}

function startAuthenticatedDashboard() {
  if (dashboardBootstrapped) {
    fetchStats();
    fetchAnalytics();
    fetchWorkspaces();
    fetchRuns();
    return;
  }
  dashboardBootstrapped = true;
  hideAuthModal();
  initSSE();
  fetchStats();
  fetchAnalytics();
  fetchWorkspaces();
  fetchRuns();
}

async function initAuthAndBootstrap() {
  const form = document.getElementById('auth-login-form');
  const input = document.getElementById('auth-token-input');
  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const token = (input?.value || '').trim();
      if (!token) return;
      try {
        const ok = await loginWithDashboardToken(token);
        if (ok) {
          if (input) input.value = '';
          startAuthenticatedDashboard();
        } else {
          showAuthModal('Invalid dashboard token. Check the server startup output or data/dashboard.token.');
        }
      } catch {
        showAuthModal('Failed to reach dashboard authentication endpoint.');
      }
    });
  }

  const hashToken = extractHashToken();
  if (hashToken) {
    try {
      const ok = await loginWithDashboardToken(hashToken);
      if (ok) {
        startAuthenticatedDashboard();
        return;
      }
      showAuthModal('The token in the URL was invalid or expired. Enter the current per-start token.');
      return;
    } catch {
      showAuthModal('Could not authenticate with the dashboard server.');
      return;
    }
  }

  try {
    const res = await fetch('/api/auth/status');
    const data = await res.json();
    if (res.ok && data.authenticated) {
      startAuthenticatedDashboard();
      return;
    }
  } catch {}
  showAuthModal();
}

// --- App Initialization ---
document.addEventListener('DOMContentLoaded', () => {
  initEventListeners();
  initAuthAndBootstrap();

  // Tick duration timers every second
  setInterval(() => {
    if (document.hidden) return;
    document.querySelectorAll('.active-clock').forEach(clockEl => {
      const startTimeIso = clockEl.dataset.start;
      if (startTimeIso) {
        const startMs = new Date(startTimeIso).getTime();
        const diffSec = Math.max(0, Math.round((Date.now() - startMs) / 1000));
        const m = Math.floor(diffSec / 60);
        const s = diffSec % 60;
        const text = `${m}m ${s}s`;
        const span = clockEl.querySelector('span');
        if (span) {
          if (span.textContent !== text) span.textContent = text;
        } else {
          clockEl.innerHTML = `${ICONS.clock} <span>${text}</span>`;
        }
      }
    });
  }, 1000);
});
