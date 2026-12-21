/**
 * Typewriter Studio - Application Core
 * Forward-Only Micro-Drafting Engine with Firebase Auth & Firestore Sync
 * Firebase Project: typewriter-app-6e624
 */

// Firebase Configuration for Project: typewriter-app-6e624
const firebaseConfig = {
  apiKey: "AIzaSyB5UvSiArIv_YnmbWyjSG0so6MJc5S1A9E",
  authDomain: "typewriter-app-6e624.firebaseapp.com",
  databaseURL: "https://typewriter-app-6e624-default-rtdb.firebaseio.com/",
  projectId: "typewriter-app-6e624",
  storageBucket: "typewriter-app-6e624.firebasestorage.app",
  messagingSenderId: "1010879061490",
  appId: "1:1010879061490:web:83c43a410788f62d401f6b"
};

const STATION_ADMIN_UIDS = ['vW2BVmvIxQap7mYBhzUU1l7P0VH3', 'HQe2aRANHoOFFPofQyfPTUV4LXB2'];

let auth = null;
let db = null;
let rtdb = null;
let currentUser = null;
let activeStorageNamespace = 'signed-out';

// ─── FIREBASE REALTIME DATABASE (MODULAR API) ────────────────
const RTDB_URL = 'https://typewriter-app-6e624-default-rtdb.firebaseio.com/';

function getDatabase(app, url) {
  const targetUrl = url || RTDB_URL;
  if (typeof firebase !== 'undefined' && firebase.database) {
    return firebase.app ? firebase.app().database(targetUrl) : firebase.database(targetUrl);
  }
  return null;
}

function ref(database, path) {
  if (!database) return null;
  return path ? database.ref(path) : database.ref();
}

function set(refInstance, value) {
  if (!refInstance) return Promise.resolve();
  return refInstance.set(value);
}

function push(refInstance, value) {
  if (!refInstance) return Promise.resolve();
  return value !== undefined ? refInstance.push(value) : refInstance.push();
}

function onValue(refInstance, callback, cancelCallback) {
  if (!refInstance) return () => {};
  const handler = (snapshot) => {
    callback({
      val: () => snapshot.val(),
      exists: () => snapshot.exists(),
      forEach: (cb) => snapshot.forEach(cb),
      key: snapshot.key,
      ref: snapshot.ref
    });
  };
  refInstance.on('value', handler, cancelCallback);
  return () => refInstance.off('value', handler);
}

function onDisconnect(refInstance) {
  if (!refInstance) {
    return {
      remove: () => Promise.resolve(),
      set: () => Promise.resolve(),
      cancel: () => Promise.resolve()
    };
  }
  return refInstance.onDisconnect();
}

function serverTimestamp() {
  if (typeof firebase !== 'undefined' && firebase.database && firebase.database.ServerValue) {
    return firebase.database.ServerValue.TIMESTAMP;
  }
  return Date.now();
}

if (typeof window !== 'undefined') {
  window.getDatabase = getDatabase;
  window.ref = ref;
  window.set = set;
  window.push = push;
  window.onValue = onValue;
  window.onDisconnect = onDisconnect;
  window.serverTimestamp = serverTimestamp;
}

function getStorageKey(name) {
  return `${activeStorageNamespace}:${name}`;
}

function getUserStorageNamespace(user) {
  if (!user) return 'signed-out';
  return user.isAnonymous ? 'guest' : `user:${user.uid}`;
}

function getSafeSessionItem(key) {
  try {
    return (typeof window !== 'undefined' && window.sessionStorage) ? window.sessionStorage.getItem(key) : null;
  } catch (e) {
    return null;
  }
}

function setSafeSessionItem(key, val) {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      if (val === null || val === undefined) window.sessionStorage.removeItem(key);
      else window.sessionStorage.setItem(key, val);
    }
  } catch (e) {}
}

let googleAccessToken = getSafeSessionItem('google_drive_access_token') || null;
let lastRenderedPageId = null;

// Chunk Data Helpers for Timestamping
function getChunkText(chunk) {
  if (chunk === null || chunk === undefined) return '';
  if (typeof chunk === 'string') return chunk;
  return chunk.text || '';
}

function getChunkTimestamp(chunk) {
  if (chunk === null || chunk === undefined) return null;
  if (typeof chunk === 'string') return null;
  return chunk.timestamp || null;
}

function formatChunkTime(isoString) {
  if (!isoString) return '';
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return '';
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    const dateStr = `${month}/${day}/${year}`;
    const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    return `${dateStr} ${timeStr}`;
  } catch (e) {
    return '';
  }
}

// Global State
let state = {
  books: [],           // Array of { id, title, pages: [{ id, number, chunks: [], locked: boolean, createdAt }], createdAt }
  activeBookId: null,  // ID of currently open book
  currentPageId: null, // ID of currently open page
  buffer: '',
  settings: {
    maxChars: 200,
    wordsPerPage: 300,
    theme: 'cream',
    font: 'courier',
    commitKey: 'ctrl-enter', // 'ctrl-enter' | 'enter'
    volume: 50,
    soundEnabled: false,
    showTimestamps: false,
    prevPageGhost: false,
    showFinishProjection: false,
    showGhostRace: false,
    typewriterAnim: false,
    replaySpeed: 1, // 1 to 10 (whole number multiplier)
    autoAddSpace: false,
    offlineMode: false,
    settingsVersion: 2
  }
};

let overlayOpen = false;
let hintTimer = null;
let deferredInstallPrompt = null;
let isAppInstalled = false;

// Web Audio API Context & Pre-allocated Reusable Buffer for Typewriter Sound Effects
let audioCtx = null;
let keyClickNoiseBuffer = null;

function initAudio() {
  if (!audioCtx) {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) {
        audioCtx = new AudioContextClass();
      }
    } catch (e) {}
  }
  // Pre-generate reusable noise buffer once to avoid continuous allocations on every keystroke
  if (audioCtx && !keyClickNoiseBuffer) {
    try {
      const bufferSize = Math.floor(audioCtx.sampleRate * 0.025);
      keyClickNoiseBuffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
      const output = keyClickNoiseBuffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        output[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
      }
    } catch (e) {}
  }
}

function playKeyClickSound() {
  if (!state.settings.soundEnabled || state.settings.volume === 0) return;
  try {
    initAudio();
    if (!audioCtx) return;
    if (audioCtx.state === 'suspended') audioCtx.resume();
    if (!keyClickNoiseBuffer) return;

    const volume = (state.settings.volume / 100) * 0.35;
    const now = audioCtx.currentTime;

    const whiteNoise = audioCtx.createBufferSource();
    whiteNoise.buffer = keyClickNoiseBuffer;

    const filter = audioCtx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1400 + Math.random() * 300, now);
    filter.Q.setValueAtTime(3.5, now);

    const gainNode = audioCtx.createGain();
    gainNode.gain.setValueAtTime(volume, now);
    gainNode.gain.exponentialRampToValueAtTime(0.0008, now + 0.025);

    whiteNoise.connect(filter);
    filter.connect(gainNode);
    gainNode.connect(audioCtx.destination);

    whiteNoise.start(now);
    whiteNoise.stop(now + 0.026);
  } catch (e) {}
}

function playCarriageReturnBell() {
  if (!state.settings.soundEnabled || state.settings.volume === 0) return;
  try {
    initAudio();
    if (!audioCtx) return;
    if (audioCtx.state === 'suspended') audioCtx.resume();

    const volume = (state.settings.volume / 100) * 0.45;
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(2400, now);

    gainNode.gain.setValueAtTime(volume, now);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);

    osc.connect(gainNode);
    gainNode.connect(audioCtx.destination);

    osc.start(now);
    osc.stop(now + 0.55);
  } catch (e) {}
}

function playNewBestSound() {
  if (!state.settings.soundEnabled || state.settings.volume === 0) return;
  try {
    initAudio();
    if (!audioCtx) return;
    if (audioCtx.state === 'suspended') audioCtx.resume();

    const volume = (state.settings.volume / 100) * 0.3;
    const now = audioCtx.currentTime;
    [880, 1175, 1568].forEach((frequency, index) => {
      const osc = audioCtx.createOscillator();
      const gainNode = audioCtx.createGain();
      const start = now + index * 0.09;
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(frequency, start);
      gainNode.gain.setValueAtTime(0.0001, start);
      gainNode.gain.exponentialRampToValueAtTime(volume, start + 0.015);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, start + 0.24);
      osc.connect(gainNode);
      gainNode.connect(audioCtx.destination);
      osc.start(start);
      osc.stop(start + 0.25);
    });
  } catch (e) {}
}

// DOM Cache
let DOM = {};

function initDOM() {
  DOM = {
    stationRoot: document.getElementById('station-root'),
    stationContent: document.getElementById('station-content'),
    writingSurface: document.getElementById('writing-surface'),
    pageSheet: document.getElementById('page-sheet'),
    prevPageGhost: document.getElementById('prev-page-ghost'),
    pageHeaderInfo: document.getElementById('page-header-info'),
    pageWordCounter: document.getElementById('page-word-counter'),
    bookProgress: document.getElementById('book-progress'),
    bestWpm: document.getElementById('best-wpm'),
    inkStream: document.getElementById('ink-stream'),
    draftBox: document.getElementById('draft-box'),
    draftInput: document.getElementById('draft-input'),
    draftInputBackdrop: document.getElementById('draft-input-backdrop'),
    charCounter: document.getElementById('char-counter'),
    commitHint: document.getElementById('commit-hint'),
    btnNewline: document.getElementById('btn-newline'),
    btnCommit: document.getElementById('btn-commit'),

    escOverlay: document.getElementById('esc-overlay'),
    escHint: document.getElementById('esc-hint'),
    btnResume: document.getElementById('btn-resume'),
    lockedPageOverlay: document.getElementById('locked-page-overlay'),
    btnLockedEsc: document.getElementById('btn-locked-esc'),
    lockedStatusText: document.getElementById('locked-status-text'),

    selectBookSlot: document.getElementById('select-book-slot'),
    btnNewBook: document.getElementById('btn-new-book'),
    btnImportBookQuick: document.getElementById('btn-import-book-quick'),
    btnRenameBook: document.getElementById('btn-rename-book'),
    bookWordTarget: document.getElementById('book-word-target'),
    btnPublishStation: document.getElementById('btn-publish-station'),
    btnUpdateStation: document.getElementById('btn-update-station'),
    btnToggleLive: document.getElementById('btn-toggle-live'),
    stationName: document.getElementById('station-name'),
    stationPublishStatus: document.getElementById('station-publish-status'),
    stationUpdateReminder: document.getElementById('station-update-reminder'),
    stationShareModal: document.getElementById('station-share-modal'),
    stationShareUrl: document.getElementById('station-share-url'),
    stationShareOpen: document.getElementById('station-share-open'),
    btnCopyStationLink: document.getElementById('btn-copy-station-link'),
    btnCloseStationShare: document.getElementById('btn-close-station-share'),
    btnCloseStationShareSecondary: document.getElementById('btn-close-station-share-secondary'),
    inAppDialog: document.getElementById('inapp-dialog'),
    inAppDialogMessage: document.getElementById('inapp-dialog-message'),
    inAppDialogDetail: document.getElementById('inapp-dialog-detail'),
    inAppDialogInput: document.getElementById('inapp-dialog-input'),
    inAppDialogConfirm: document.getElementById('inapp-dialog-confirm'),
    inAppDialogCancel: document.getElementById('inapp-dialog-cancel'),
    inAppDialogMerge: document.getElementById('inapp-dialog-merge'),
    inAppDialogReplace: document.getElementById('inapp-dialog-replace'),
    btnDeleteBook: document.getElementById('btn-delete-book'),

    pagesList: document.getElementById('pages-list'),
    btnNewPage: document.getElementById('btn-new-page'),
    btnImportManuscript: document.getElementById('btn-import-manuscript'),
    fileInputImportManuscript: document.getElementById('file-input-import-manuscript'),
    btnBackupCloud: document.getElementById('btn-backup-cloud'),
    btnRestoreCloud: document.getElementById('btn-restore-cloud'),
    fileInputRestore: document.getElementById('file-input-restore'),
    btnSafetyArchive: document.getElementById('btn-safety-archive'),
    safetyArchiveBadge: document.getElementById('safety-archive-badge'),
    safetyArchiveModal: document.getElementById('safety-archive-modal'),
    btnCloseArchiveModal: document.getElementById('btn-close-archive-modal'),
    btnClearSafetyArchive: document.getElementById('btn-clear-safety-archive'),
    archiveStatusSummary: document.getElementById('archive-status-summary'),
    archiveEmptyMessage: document.getElementById('archive-empty-message'),
    archiveFilesList: document.getElementById('archive-files-list'),
    cloudArchiveFilesList: document.getElementById('cloud-archive-files-list'),
    cloudArchiveEmptyMessage: document.getElementById('cloud-archive-empty-message'),
    stationArchiveFilesList: document.getElementById('station-archive-files-list'),
    stationArchiveEmptyMessage: document.getElementById('station-archive-empty-message'),

    btnGoogleSignIn: document.getElementById('btn-google-signin'),
    btnGuestSignIn: document.getElementById('btn-guest-signin'),
    emailAuthForm: document.getElementById('email-auth-form'),
    authEmail: document.getElementById('auth-email'),
    authPassword: document.getElementById('auth-password'),
    authPasswordConfirm: document.getElementById('auth-password-confirm'),
    btnEmailSignIn: document.getElementById('btn-email-signin'),
    btnEmailSignUp: document.getElementById('btn-email-signup'),
    userProfile: document.getElementById('user-profile'),
    userName: document.getElementById('user-name'),
    syncStatus: document.getElementById('sync-status'),
    btnResendVerification: document.getElementById('btn-resend-verification'),
    btnCheckVerification: document.getElementById('btn-check-verification'),
    btnCreateAccount: document.getElementById('btn-create-account'),
    btnResetPassword: document.getElementById('btn-reset-password'),
    btnChangeEmail: document.getElementById('btn-change-email'),
    btnLogout: document.getElementById('btn-logout'),
    guestModeIndicator: document.getElementById('guest-mode-indicator'),
    stationLiveIndicator: document.getElementById('station-live-indicator'),
    btnClearAll: document.getElementById('btn-clear-all'),

    settingMaxChars: document.getElementById('setting-max-chars'),
    settingWordsPerPage: document.getElementById('setting-words-per-page'),
    settingTheme: document.getElementById('setting-theme'),
    settingFont: document.getElementById('setting-font'),
    settingCommitKey: document.getElementById('setting-commit-key'),
    settingVolume: document.getElementById('setting-volume'),
    btnSoundToggle: document.getElementById('btn-sound-toggle'),
    settingTypewriterAnim: document.getElementById('setting-typewriter-anim'),
    settingReplaySpeed: document.getElementById('setting-replay-speed'),
    settingReplaySpeedRow: document.getElementById('setting-replay-speed-row'),
    replaySpeedVal: document.getElementById('replay-speed-val'),
    settingAutoSpace: document.getElementById('setting-auto-space'),
    settingShowTimestamps: document.getElementById('setting-show-timestamps'),
    btnToggleTimestamps: document.getElementById('btn-toggle-timestamps'),
    settingPrevPageGhost: document.getElementById('setting-prev-page-ghost'),
    settingShowFinishProjection: document.getElementById('setting-show-finish-projection'),
    settingShowGhostRace: document.getElementById('setting-show-ghost-race'),
    settingOfflineMode: document.getElementById('setting-offline-mode'),
    settingFocusMode: document.getElementById('setting-focus-mode'),
    btnMenuSave: document.getElementById('btn-menu-save'),
    btnMenuLoad: document.getElementById('btn-menu-load'),
    offlineModeIndicator: document.getElementById('offline-mode-indicator'),

    statTotalWords: document.getElementById('stat-total-words'),
    statTotalPages: document.getElementById('stat-total-pages'),
    statTotalBooks: document.getElementById('stat-total-books'),

    exportModal: document.getElementById('export-modal'),
    btnExportModalToggle: document.getElementById('btn-export-modal-toggle'),
    btnCloseExportModal: document.getElementById('btn-close-export-modal'),
    btnExportTxt: document.getElementById('btn-export-txt'),
    btnExportMd: document.getElementById('btn-export-md'),
    btnExportPdf: document.getElementById('btn-export-pdf'),
    btnExportEpub: document.getElementById('btn-export-epub'),
    btnExportDocx: document.getElementById('btn-export-docx'),
    btnExportJson: document.getElementById('btn-export-json'),
    btnExportZip: document.getElementById('btn-export-zip'),
    btnCopyAll: document.getElementById('btn-copy-all'),
    btnCloudExportTxt: document.getElementById('btn-cloud-export-txt'),
    btnCloudExportMd: document.getElementById('btn-cloud-export-md'),
    btnCloudExportJson: document.getElementById('btn-cloud-export-json'),
    cloudExportResult: document.getElementById('cloud-export-result'),
    cloudExportLink: document.getElementById('cloud-export-link'),
    btnCopyCloudLink: document.getElementById('btn-copy-cloud-link'),
    myCloudExportsList: document.getElementById('my-cloud-exports-list'),
    btnExportDriveDoc: document.getElementById('btn-export-drive-doc'),
    btnExportDriveTxt: document.getElementById('btn-export-drive-txt'),

    // Async Export Progress Dialog
    exportProgressModal: document.getElementById('export-progress-modal'),
    exportProgressIcon: document.getElementById('export-progress-icon'),
    exportProgressTitle: document.getElementById('export-progress-title'),
    exportProgressStatus: document.getElementById('export-progress-status'),
    exportProgressBarFill: document.getElementById('export-progress-bar-fill'),
    exportProgressPercent: document.getElementById('export-progress-percent'),

    btnDriveBackup: document.getElementById('btn-drive-backup'),
    btnDriveImport: document.getElementById('btn-drive-import'),
    btnDriveManager: document.getElementById('btn-drive-manager'),
    btnDriveRestoreQuick: document.getElementById('btn-drive-restore-quick'),
    btnQuickExportDoc: document.getElementById('btn-quick-export-doc'),
    btnQuickCopyClip: document.getElementById('btn-quick-copy-clip'),
    btnToggleAllGroups: document.getElementById('btn-toggle-all-groups'),

    btnLoadFromDevice: document.getElementById('btn-load-from-device'),
    btnSaveToDevice: document.getElementById('btn-save-to-device'),
    fileInputLoadDevice: document.getElementById('file-input-load-device'),
    saveDeviceModal: document.getElementById('save-device-modal'),
    btnCloseSaveDeviceModal: document.getElementById('btn-close-save-device-modal'),
    saveDeviceBookTitle: document.getElementById('save-device-book-title'),
    btnDeviceSaveTxt: document.getElementById('btn-device-save-txt'),
    btnDeviceSaveMd: document.getElementById('btn-device-save-md'),
    btnDeviceSavePdf: document.getElementById('btn-device-save-pdf'),
    btnDeviceSaveEpub: document.getElementById('btn-device-save-epub'),
    btnDeviceSaveJson: document.getElementById('btn-device-save-json'),
    btnDeviceSaveZip: document.getElementById('btn-device-save-zip'),
    btnDeviceSaveSession: document.getElementById('btn-device-save-session'),

    btnInstallPwa: document.getElementById('btn-install-pwa'),
    btnPwaInstallLeft: document.getElementById('btn-pwa-install-left'),
    iosInstallModal: document.getElementById('ios-install-modal'),
    btnCloseIosModal: document.getElementById('btn-close-ios-modal'),
    btnCloseIosModalBtn: document.getElementById('btn-close-ios-modal-btn'),
    offlineBadge: document.getElementById('offline-badge'),

    driveModal: document.getElementById('drive-modal'),
    btnCloseDriveModal: document.getElementById('btn-close-drive-modal'),
    btnRefreshDrive: document.getElementById('btn-refresh-drive'),
    btnQuickBackupDrive: document.getElementById('btn-quick-backup-drive'),
    btnQuickExportDrive: document.getElementById('btn-quick-export-drive'),
    btnQuickImportDrive: document.getElementById('btn-quick-import-drive'),
    btnQuickRestoreDrive: document.getElementById('btn-quick-restore-drive'),
    driveLoadingIndicator: document.getElementById('drive-loading-indicator'),
    driveFilesList: document.getElementById('drive-files-list'),
    driveEmptyMessage: document.getElementById('drive-empty-message'),

    backupInspectModal: document.getElementById('backup-inspect-modal'),
    backupInspectTitle: document.getElementById('backup-inspect-title'),
    btnCloseBackupInspect: document.getElementById('btn-close-backup-inspect'),
    btnCancelBackupInspect: document.getElementById('btn-cancel-backup-inspect'),
    btnConfirmBackupRestore: document.getElementById('btn-confirm-backup-restore'),
    btnMergeBackupInspect: document.getElementById('btn-merge-backup-inspect'),
    backupInspectDate: document.getElementById('backup-inspect-date'),
    backupInspectBooks: document.getElementById('backup-inspect-books'),
    backupInspectPages: document.getElementById('backup-inspect-pages'),
    backupInspectWords: document.getElementById('backup-inspect-words'),
    backupInspectSource: document.getElementById('backup-inspect-source'),
    backupInspectBooksList: document.getElementById('backup-inspect-books-list'),

    // Import Manuscript Modal
    importManuscriptModal: document.getElementById('import-manuscript-modal'),
    importManuscriptTitle: document.getElementById('import-manuscript-title'),
    importManuscriptDesc: document.getElementById('import-manuscript-desc'),
    importManuscriptList: document.getElementById('import-manuscript-list'),
    btnCloseImportManuscript: document.getElementById('btn-close-import-manuscript'),
    btnCancelImportManuscript: document.getElementById('btn-cancel-import-manuscript'),
    btnImportAllToSession: document.getElementById('btn-import-all-to-session'),

    // Page Description Modal
    pageDescModal: document.getElementById('page-desc-modal'),
    pageDescModalTitle: document.getElementById('page-desc-modal-title'),
    pageDescModalSubtitle: document.getElementById('page-desc-modal-subtitle'),
    inputPageDesc: document.getElementById('input-page-desc'),
    btnClosePageDesc: document.getElementById('btn-close-page-desc'),
    btnCancelPageDesc: document.getElementById('btn-cancel-page-desc'),
    btnClearPageDesc: document.getElementById('btn-clear-page-desc'),
    btnSavePageDesc: document.getElementById('btn-save-page-desc'),

    // Manuscript Search
    inputBookSearch: document.getElementById('input-book-search'),
    btnClearBookSearch: document.getElementById('btn-clear-book-search'),
    searchResultsModal: document.getElementById('search-results-modal'),
    searchModalTitle: document.getElementById('search-modal-title'),
    inputModalSearch: document.getElementById('input-modal-search'),
    searchResultsCountBadge: document.getElementById('search-results-count-badge'),
    searchResultsContainer: document.querySelector('.search-results-container'),
    searchResultsList: document.getElementById('search-results-list'),
    searchEmptyState: document.getElementById('search-empty-state'),
    btnCloseSearchModal: document.getElementById('btn-close-search-modal'),
    btnDismissSearchModal: document.getElementById('btn-dismiss-search-modal'),

    // Manuscript Readability & Analysis Modal
    btnOpenAnalysis: document.getElementById('btn-open-analysis'),
    analysisModal: document.getElementById('analysis-modal'),
    analysisModalTitle: document.getElementById('analysis-modal-title'),
    analysisModalDesc: document.getElementById('analysis-modal-desc'),
    btnCloseAnalysisModal: document.getElementById('btn-close-analysis-modal'),
    btnDismissAnalysisModal: document.getElementById('btn-dismiss-analysis-modal'),
    analysisFleschScore: document.getElementById('analysis-flesch-score'),
    analysisFleschLabel: document.getElementById('analysis-flesch-label'),
    analysisGradeLevel: document.getElementById('analysis-grade-level'),
    analysisStatWords: document.getElementById('analysis-stat-words'),
    analysisStatChars: document.getElementById('analysis-stat-chars'),
    analysisStatSentences: document.getElementById('analysis-stat-sentences'),
    analysisStatParagraphs: document.getElementById('analysis-stat-paragraphs'),
    analysisStatReadTime: document.getElementById('analysis-stat-read-time'),
    analysisStatSpeakTime: document.getElementById('analysis-stat-speak-time'),
    analysisStatUniqueWords: document.getElementById('analysis-stat-unique-words'),
    analysisStatWordsSentence: document.getElementById('analysis-stat-words-sentence'),
    analysisPagesCountBadge: document.getElementById('analysis-pages-count-badge'),
    analysisPagesBreakdownList: document.getElementById('analysis-pages-breakdown-list'),

    toast: document.getElementById('toast'),
    syncToast: document.getElementById('sync-toast'),
    syncToastMsg: document.getElementById('sync-toast-msg'),

    // Service Worker Update Prompt Banner
    swUpdateBanner: document.getElementById('sw-update-banner'),
    btnSwReload: document.getElementById('btn-sw-reload'),
    btnSwDismiss: document.getElementById('btn-sw-dismiss')
  };
}

// ─── PWA & SERVICE WORKER LIFECYCLE ─────────────────────────

let waitingServiceWorker = null;
let swUpdateRefreshing = false;

function showSWUpdateBanner(worker) {
  waitingServiceWorker = worker;
  if (DOM.swUpdateBanner) {
    DOM.swUpdateBanner.classList.remove('hidden');
  }
}

function hideSWUpdateBanner() {
  if (DOM.swUpdateBanner) {
    DOM.swUpdateBanner.classList.add('hidden');
  }
}

function handleSWReload() {
  if (waitingServiceWorker) {
    waitingServiceWorker.postMessage({ type: 'SKIP_WAITING' });
  }
  // Fallback if controllerchange does not fire immediately
  setTimeout(() => {
    if (!swUpdateRefreshing) {
      swUpdateRefreshing = true;
      window.location.reload();
    }
  }, 350);
}

function initServiceWorkerLifecycle() {
  if (!('serviceWorker' in navigator)) return;

  // Listen for controller changes to reload app seamlessly with fresh code
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (swUpdateRefreshing) return;
    swUpdateRefreshing = true;
    window.location.reload();
  });

  navigator.serviceWorker.register('./sw.js')
    .then((reg) => {
      console.log('PWA ServiceWorker registered with scope:', reg.scope);

      // 1. If an updated worker is already waiting to activate
      if (reg.waiting) {
        showSWUpdateBanner(reg.waiting);
      }

      // 2. If an updated worker is currently installing
      reg.addEventListener('updatefound', () => {
        const newWorker = reg.installing;
        if (!newWorker) return;

        newWorker.addEventListener('statechange', () => {
          if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
            // New version installed while previous version is active
            showSWUpdateBanner(newWorker);
          }
        });
      });

      // 3. Periodically check for updates and check on window focus
      window.addEventListener('focus', () => {
        reg.update().catch(() => {});
      });

      window.addEventListener('online', () => {
        reg.update().catch(() => {});
      });

      setInterval(() => {
        reg.update().catch(() => {});
      }, 60 * 60 * 1000); // Check hourly
    })
    .catch((err) => {
      console.warn('PWA ServiceWorker registration failed:', err);
    });

  // Setup click handlers for update banner
  if (DOM.btnSwReload) {
    DOM.btnSwReload.onclick = handleSWReload;
  }
  if (DOM.btnSwDismiss) {
    DOM.btnSwDismiss.onclick = hideSWUpdateBanner;
  }
}

// ─── PWA & OFFLINE CONTROLS ──────────────────────────────────

function checkPwaInstallState() {
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches ||
                       window.navigator.standalone === true;
  isAppInstalled = isStandalone;

  if (isAppInstalled) {
    if (DOM.btnInstallPwa) DOM.btnInstallPwa.classList.add('hidden');
    if (DOM.btnPwaInstallLeft) DOM.btnPwaInstallLeft.classList.add('hidden');
  }
}

async function handleInstallPrompt() {
  const isIOS = /iphone|ipad|ipod/.test(window.navigator.userAgent.toLowerCase());

  if (isAppInstalled) {
    showToast("Note to Self is already running as an installed standalone app!");
    return;
  }

  if (deferredInstallPrompt) {
    try {
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        showToast("Note to Self installation started!");
        deferredInstallPrompt = null;
        isAppInstalled = true;
        checkPwaInstallState();
      } else {
        showToast("Installation postponed.");
      }
    } catch (err) {
      console.error("PWA install error:", err);
    }
  } else if (isIOS) {
    if (DOM.iosInstallModal) DOM.iosInstallModal.classList.remove('hidden');
  } else {
    showToast("To install on Windows or Mac, click the Install App icon (⊞ or 📥) in your browser's address bar.");
  }
}

function updateNetworkStatus(online) {
  if (DOM.offlineBadge) {
    if (!online) {
      DOM.offlineBadge.classList.add('visible');
    } else {
      DOM.offlineBadge.classList.remove('visible');
    }
  }
}

// ─── OVERLAY SYSTEM (ESC) ───────────────────────────────────

function openOverlay() {
  overlayOpen = true;
  applySettingsUI();
  if (DOM.escOverlay) DOM.escOverlay.classList.add('open');
  if (DOM.writingSurface) DOM.writingSurface.classList.add('blurred');
  if (DOM.escHint) DOM.escHint.classList.add('active');
  if (DOM.lockedPageOverlay) DOM.lockedPageOverlay.classList.add('hidden');
}

function closeOverlay() {
  overlayOpen = false;
  if (DOM.escOverlay) DOM.escOverlay.classList.remove('open');
  if (DOM.writingSurface) DOM.writingSurface.classList.remove('blurred');
  if (DOM.exportModal) DOM.exportModal.classList.add('hidden');
  if (DOM.driveModal) DOM.driveModal.classList.add('hidden');
  if (DOM.safetyArchiveModal) DOM.safetyArchiveModal.classList.add('hidden');
  if (DOM.backupInspectModal) DOM.backupInspectModal.classList.add('hidden');
  if (DOM.pageDescModal) DOM.pageDescModal.classList.add('hidden');
  if (DOM.searchResultsModal) DOM.searchResultsModal.classList.add('hidden');

  const page = getCurrentPage();
  if (page && page.locked && DOM.lockedPageOverlay) {
    DOM.lockedPageOverlay.classList.remove('hidden');
  }

  setTimeout(() => {
    if (page && !page.locked && DOM.draftInput) {
      DOM.draftInput.focus();
    }
  }, 100);
  if (DOM.escHint) DOM.escHint.classList.remove('active');
}

function updateCommitHint() {
  const isTouch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  const isCtrl = state.settings.commitKey === 'ctrl-enter';
  const label = isTouch ? 'Enter to Commit' : (isCtrl ? 'Ctrl+Enter to Commit' : 'Enter to Commit');
  const fullTip = isTouch
    ? 'Enter to commit — use the line-break button for a new line'
    : (isCtrl
    ? 'Commit with Ctrl+Enter — or tap to commit'
    : 'Commit with Enter (Shift+Enter for line break) — or tap to commit');

  if (DOM.commitHint) {
    DOM.commitHint.textContent = label;
  }
  if (DOM.btnCommit) {
    DOM.btnCommit.title = fullTip;
  }
}

// ─── FIREBASE AUTH & FIRESTORE SYNC ─────────────────────────

let firestoreUnsubscribe = null;
let verificationNoticeShown = false;
let stationUnsubscribe = null;
let stationPushTimeout = null;
let stationDraftTimeout = null;
let stationRouteActive = false;
let stationReaderData = null;
let stationReaderBookId = null;
let stationAdminUnsubscribe = null;
let adminChatUnsubscribe = null;
let adminExportsUnsubscribe = null;
let adminStationDocs = [];
let adminChatDocs = [];
let adminExportsDocs = [];
let writerRouteInitialized = false;
let stationFloatingMenuCleanup = null;
let stationPageObserver = null;

function requiresEmailVerification(user = currentUser) {
  return isEmailPasswordUser(user) && !user.emailVerified;
}

function isEmailPasswordUser(user = currentUser) {
  return Boolean(user && user.providerData && user.providerData.some((provider) => provider.providerId === 'password'));
}

function isAnonymousUser(user = currentUser) {
  return Boolean(user && user.isAnonymous);
}

function showVerificationRequiredNotice() {
  if (DOM.syncStatus) DOM.syncStatus.textContent = "✉️ Verify email to enable Firestore";
  if (!verificationNoticeShown) {
    verificationNoticeShown = true;
    showToast("Please verify your email before syncing with Firestore.");
  }
}

function initFirebase() {
  if (typeof firebase !== 'undefined' && firebase.initializeApp) {
    try {
      if (!firebase.apps.length) {
        firebase.initializeApp(firebaseConfig);
      }
      auth = firebase.auth();
      db = firebase.firestore();
      if (firebase.database) {
        rtdb = getDatabase(firebase.app(), RTDB_URL);
      }

      auth.onAuthStateChanged((user) => {
        const previousUid = currentUser ? currentUser.uid : null;
        currentUser = user;
        if (previousUid !== (user ? user.uid : null)) {
          switchStorageNamespace(getUserStorageNamespace(user));
        }
        if (user) {
          if (!requiresEmailVerification(user)) verificationNoticeShown = false;
          renderUserUI();
          if (isAnonymousUser(user) || requiresEmailVerification(user)) {
            if (firestoreUnsubscribe) {
              firestoreUnsubscribe();
              firestoreUnsubscribe = null;
            }
          } else {
            subscribeToFirestore(user.uid);
          }
          retryStationWrites();
          if (getAdminRoute()) {
            subscribeToStationAdmin();
          }
          if (getChatRoute()) {
            subscribeToChatMessages();
            setupChatPresence();
            setupChatTypingListener();
          }
        } else {
          if (firestoreUnsubscribe) {
            firestoreUnsubscribe();
            firestoreUnsubscribe = null;
          }
          currentUser = null;
          renderUserUI();
          if (getAdminRoute()) renderStationAdmin();
          if (getChatRoute()) {
            clearChatPresence();
            clearChatTypingStatus();
            renderChatAuthState();
          }
        }
      });
    } catch (e) {
      console.warn("Firebase Init:", e);
    }
  }
}

function handleGoogleSignIn() {
  if (!auth) initFirebase();
  if (auth) {
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.addScope('https://www.googleapis.com/auth/drive.file');
    provider.setCustomParameters({ prompt: 'consent' });
    auth.signInWithPopup(provider).then((result) => {
      if (result.credential && result.credential.accessToken) {
        googleAccessToken = result.credential.accessToken;
        setSafeSessionItem('google_drive_access_token', googleAccessToken);
      }
      showToast(`Welcome, ${result.user.displayName || 'Author'}!`);
      renderUserUI();
    }).catch((error) => {
      console.error("Auth error:", error);
      showToast(`Sign in error: ${error.message}`);
    });
  } else {
    showToast("Firebase Auth initializing...");
  }
}

function handleGuestSignIn() {
  if (!auth) initFirebase();
  if (!auth) {
    showToast("Firebase Auth initializing...");
    return;
  }
  auth.signInAnonymously().then(() => {
    showToast("Guest mode — books saved on this device only.");
    renderUserUI();
  }).catch((error) => {
    console.error("Guest auth error:", error);
    showToast(`Guest sign-in error: ${error.message}`);
  });
}

function showGuestUpgradeForm() {
  if (!currentUser || !isAnonymousUser()) return;
  clearAuthForm();
  if (DOM.emailAuthForm) DOM.emailAuthForm.classList.remove('hidden');
  if (DOM.authPasswordConfirm) DOM.authPasswordConfirm.classList.remove('hidden');
  if (DOM.btnEmailSignUp) DOM.btnEmailSignUp.textContent = 'Create account';
  if (DOM.authEmail) DOM.authEmail.focus();
}

function handleEmailAuth(mode) {
  if (!auth) initFirebase();
  if (!auth) {
    showToast("Firebase Auth initializing...");
    return;
  }

  const email = DOM.authEmail ? DOM.authEmail.value.trim() : '';
  const password = DOM.authPassword ? DOM.authPassword.value : '';
  if (!email || !password) {
    showToast("Enter an email address and password.");
    return;
  }

  if (mode === 'signup') {
    if (DOM.authPasswordConfirm && DOM.authPasswordConfirm.classList.contains('hidden')) {
      DOM.authPasswordConfirm.classList.remove('hidden');
      DOM.authPasswordConfirm.focus();
      showToast("Please confirm your password.");
      return;
    }
    const confirmPassword = DOM.authPasswordConfirm ? DOM.authPasswordConfirm.value : '';
    if (!confirmPassword) {
      showToast("Please confirm your password.");
      return;
    }
    if (password !== confirmPassword) {
      showToast("Passwords do not match.");
      return;
    }
  } else {
    if (DOM.authPasswordConfirm) DOM.authPasswordConfirm.classList.add('hidden');
  }

  const authRequest = mode === 'signup' && isAnonymousUser()
    ? currentUser.linkWithCredential(firebase.auth.EmailAuthProvider.credential(email, password))
    : mode === 'signup'
    ? auth.createUserWithEmailAndPassword(email, password)
    : auth.signInWithEmailAndPassword(email, password);

  authRequest.then((result) => {
    const name = result.user.email ? result.user.email.split('@')[0] : 'Author';
    if (mode === 'signup' && !result.user.isAnonymous && currentUser && currentUser.uid === result.user.uid) {
      showToast(`Account created for ${result.user.email}. Your local books can now sync.`);
      renderUserUI();
      return;
    }
    if (mode === 'signup') {
      return result.user.sendEmailVerification().then(() => {
        showToast(`Verification email sent to ${result.user.email}. Verify it before syncing with Firestore.`);
        renderUserUI();
      });
    }
    if (result.user.providerData.some((provider) => provider.providerId === 'password') && !result.user.emailVerified) {
      showToast(`Please verify ${result.user.email} before syncing with Firestore.`);
    } else {
      showToast(`Welcome back, ${name}!`);
    }
    renderUserUI();
  }).catch((error) => {
    console.error("Email auth error:", error);
    const messages = {
      'auth/email-already-in-use': 'An account already exists for this email.',
      'auth/invalid-email': 'Enter a valid email address.',
      'auth/invalid-credential': 'Email or password is incorrect.',
      'auth/user-not-found': 'No account was found for this email.',
      'auth/wrong-password': 'Email or password is incorrect.',
      'auth/weak-password': 'Password must be at least 6 characters.'
    };
    showToast(messages[error.code] || `Sign in error: ${error.message}`);
  });
}

function clearAuthForm() {
  if (DOM.authEmail) DOM.authEmail.value = '';
  if (DOM.authPassword) DOM.authPassword.value = '';
  if (DOM.authPasswordConfirm) {
    DOM.authPasswordConfirm.value = '';
    DOM.authPasswordConfirm.classList.add('hidden');
  }
}

function resetPasswordForCurrentUser() {
  if (!currentUser || !isEmailPasswordUser() || isAnonymousUser()) return;
  auth.sendPasswordResetEmail(currentUser.email).then(() => {
    showToast(`Reset link sent to ${currentUser.email}.`);
  }).catch((error) => {
    const messages = {
      'auth/user-not-found': 'No account was found for that email.',
      'auth/too-many-requests': 'Too many requests. Please wait and try again.'
    };
    showToast(messages[error.code] || `Could not send reset link: ${error.message}`);
  });
}

async function changeEmailForCurrentUser() {
  if (!currentUser || !isEmailPasswordUser() || isAnonymousUser()) return;
  const newEmail = window.prompt('Enter your new email address:', currentUser.email || '');
  if (!newEmail || newEmail.trim() === currentUser.email) return;
  try {
    await currentUser.verifyBeforeUpdateEmail(newEmail.trim());
    showToast(`Verification link sent to ${newEmail.trim()}.`);
    await currentUser.reload();
    currentUser = auth.currentUser;
    renderUserUI();
  } catch (error) {
    if (error.code === 'auth/requires-recent-login') {
      const password = window.prompt('For security, enter your current password:');
      if (!password) return;
      try {
        const credential = firebase.auth.EmailAuthProvider.credential(currentUser.email, password);
        await currentUser.reauthenticateWithCredential(credential);
        await currentUser.verifyBeforeUpdateEmail(newEmail.trim());
        showToast(`Verification link sent to ${newEmail.trim()}.`);
      } catch (reauthError) {
        showToast(`Could not re-authenticate: ${reauthError.message}`);
      }
      return;
    }
    showToast(`Could not change email: ${error.message}`);
  }
}

function resendEmailVerification() {
  if (!currentUser || currentUser.emailVerified || !currentUser.sendEmailVerification) return;
  currentUser.sendEmailVerification()
    .then(() => showToast(`Verification email sent to ${currentUser.email}.`))
    .catch((error) => showToast(`Could not send verification email: ${error.message}`));
}

function checkEmailVerification() {
  if (!currentUser || !currentUser.reload) return;
  currentUser.reload().then(() => currentUser.getIdToken(true)).then(() => {
    currentUser = auth.currentUser;
    renderUserUI();
    if (currentUser && currentUser.emailVerified) {
      verificationNoticeShown = false;
      subscribeToFirestore(currentUser.uid);
      showToast("Email verified. Firestore sync is now active.");
    } else {
      showToast("Your email is not verified yet. Check your inbox and try again.");
    }
  }).catch((error) => showToast(`Could not check verification: ${error.message}`));
}

function handleSignOut() {
  if (state.books.some(book => book && (book.stationPublished || book.stationLive)) &&
      !confirm('You have books published on Station (one is live). Logging out will leave them up. End streams / unpublish first?')) {
    return;
  }
  googleAccessToken = null;
  setSafeSessionItem('google_drive_access_token', null);
  if (firestoreUnsubscribe) {
    firestoreUnsubscribe();
    firestoreUnsubscribe = null;
  }
  if (stationAdminUnsubscribe) {
    stationAdminUnsubscribe();
    stationAdminUnsubscribe = null;
  }
  if (adminChatUnsubscribe) {
    adminChatUnsubscribe();
    adminChatUnsubscribe = null;
  }
  if (auth) {
    if (isAnonymousUser() && !confirm('Guest identity will be discarded. Your local books will stay on this device. Continue?')) {
      return;
    }
    auth.signOut().then(() => {
      showToast("Signed out.");
      renderUserUI();
    });
  }
}

async function getGoogleDriveToken() {
  if (googleAccessToken) return googleAccessToken;

  if (!auth) initFirebase();
  const provider = new firebase.auth.GoogleAuthProvider();
  provider.addScope('https://www.googleapis.com/auth/drive.file');
  provider.setCustomParameters({ prompt: 'consent' });

  try {
    const result = await auth.signInWithPopup(provider);
    if (result.credential && result.credential.accessToken) {
      googleAccessToken = result.credential.accessToken;
      setSafeSessionItem('google_drive_access_token', googleAccessToken);
      renderUserUI();
      return googleAccessToken;
    }
    throw new Error("Google Drive access token was not provided by Google. Please check your project's OAuth configuration.");
  } catch (err) {
    console.error("Google Drive Auth error:", err);
    showToast(`Google Drive Auth: ${err.message || 'Authorization failed'}`);
    throw err;
  }
}

function renderUserUI() {
  if (currentUser) {
    if (DOM.btnGoogleSignIn) DOM.btnGoogleSignIn.classList.add('hidden');
    if (DOM.emailAuthForm) DOM.emailAuthForm.classList.add('hidden');
    if (DOM.userProfile) DOM.userProfile.classList.remove('hidden');
    if (DOM.userName) DOM.userName.textContent = isAnonymousUser() ? 'Guest' : (currentUser.displayName || (currentUser.email || 'Author').split('@')[0]);
    if (DOM.syncStatus) {
      if (isAnonymousUser()) {
        DOM.syncStatus.textContent = 'Guest mode — books saved on this device only.';
      } else if (currentUser.providerData.some((provider) => provider.providerId === 'password') && !currentUser.emailVerified) {
        DOM.syncStatus.textContent = "✉️ Verify email to enable Firestore";
      } else {
        DOM.syncStatus.textContent = syncStatusText;
      }
    }
    if (DOM.guestModeIndicator) DOM.guestModeIndicator.classList.toggle('hidden', !isAnonymousUser());
    const showVerificationControls = requiresEmailVerification(currentUser) && !isAnonymousUser(currentUser);
    if (DOM.btnResendVerification) DOM.btnResendVerification.classList.toggle('hidden', !showVerificationControls);
    if (DOM.btnCheckVerification) DOM.btnCheckVerification.classList.toggle('hidden', !showVerificationControls);
    if (DOM.btnGuestSignIn) DOM.btnGuestSignIn.classList.add('hidden');
    if (DOM.btnCreateAccount) DOM.btnCreateAccount.classList.toggle('hidden', !isAnonymousUser());
    if (DOM.btnResetPassword) DOM.btnResetPassword.classList.toggle('hidden', !isEmailPasswordUser() || isAnonymousUser());
    if (DOM.btnChangeEmail) DOM.btnChangeEmail.classList.toggle('hidden', !isEmailPasswordUser() || isAnonymousUser());
    const cloudControls = [
      DOM.btnDriveBackup, DOM.btnDriveImport, DOM.btnDriveManager, DOM.btnDriveRestoreQuick,
      DOM.btnExportDriveDoc, DOM.btnExportDriveTxt, DOM.btnQuickExportDoc,
      DOM.btnQuickBackupDrive, DOM.btnQuickExportDrive, DOM.btnQuickImportDrive, DOM.btnQuickRestoreDrive
    ];
    cloudControls.forEach((control) => {
      if (control) control.classList.toggle('hidden', isAnonymousUser());
    });
    const chatLinkRow = document.getElementById('panel-chat-link-row');
    if (chatLinkRow) chatLinkRow.classList.toggle('hidden', isAnonymousUser());
  } else {
    clearAuthForm();
    if (DOM.btnGoogleSignIn) DOM.btnGoogleSignIn.classList.remove('hidden');
    if (DOM.emailAuthForm) DOM.emailAuthForm.classList.remove('hidden');
    if (DOM.userProfile) DOM.userProfile.classList.add('hidden');
    if (DOM.btnGuestSignIn) DOM.btnGuestSignIn.classList.remove('hidden');
    if (DOM.guestModeIndicator) DOM.guestModeIndicator.classList.add('hidden');
    const chatLinkRow = document.getElementById('panel-chat-link-row');
    if (chatLinkRow) chatLinkRow.classList.add('hidden');
  }
}

let firestoreSession = null;
let firestoreSyncTimeout = null;
let storageHydration = Promise.resolve();
let syncStatusText = '☁️ Checking Firestore…';

function setSyncStatus(message) {
  syncStatusText = message;
  if (DOM.syncStatus) DOM.syncStatus.textContent = message;
}

function isLocalEmptyOrDefault(books = state.books) {
  if (!books?.length) return true;
  const book = books[0];
  return books.length === 1 && (!book.title || ['first note', 'My First Book'].includes(book.title)) &&
    !book.pages?.some(p => p.description?.trim() || p.chunks?.some(c => getChunkText(c).trim()));
}

function sanitizeBooksForCloudSync(books) {
  return books.map(book => ({
    id: book.id,
    title: book.title || 'Untitled',
    wordTarget: book.wordTarget || 80000,
    bestWpm: book.bestWpm || 0,
    createdAt: book.createdAt || 0,
    updatedAt: book.updatedAt || 0,
    lastStationUpdate: book.lastStationUpdate || 0,
    pages: (book.pages || []).map((page, i) => ({
      id: page.id,
      number: page.number ?? i + 1,
      description: page.description || '',
      tags: Array.isArray(page.tags) ? page.tags : [],
      locked: Boolean(page.locked),
      targetWordCount: page.targetWordCount || 300,
      createdAt: page.createdAt || 0,
      updatedAt: page.updatedAt || 0,
      chunks: (page.chunks || []).map((chunk, index) => ({
        id: chunk?.id || 'chk_' + index,
        text: getChunkText(chunk),
        timestamp: chunk?.timestamp ?? null
      }))
    }))
  }));
}

// The older local schema normalizer generates timestamps (even for ISO strings).
// Restore stored values before comparing with a cloud copy or computing hashes.
function libraryBook(raw, index) {
  const book = migrateSingleBook(raw, index);
  // Keep an explicit zero-page book empty despite the legacy placeholder.
  if (Array.isArray(raw.pages) && !raw.pages.length) book.pages = [];
  book.createdAt = raw.createdAt || 0;
  book.updatedAt = raw.updatedAt || 0;
  book.pages.forEach((page, i) => {
    const source = raw.pages?.[i];
    page.createdAt = source?.createdAt || 0;
    page.updatedAt = source?.updatedAt || 0;
    page.chunks.forEach((chunk, j) => {
      const original = source?.chunks?.[j];
      chunk.timestamp = original?.timestamp ?? null;
      if (!original?.id) chunk.id = 'chk_' + j;
    });
  });
  return book;
}

function cloudPointers() {
  return {
    settings: { ...state.settings, settingsVersion: CURRENT_SETTINGS_VERSION, schemaVersion: CURRENT_SCHEMA_VERSION },
    activeBookId: state.activeBookId, currentPageId: state.currentPageId,
    stationReadPositions: getStationReadPositions()
  };
}

function applyRemoteSettings(data) {
  if (data.settings) {
    state.settings = migrateSettingsSchema({ ...state.settings, ...data.settings, offlineMode: state.settings.offlineMode });
  }
  if (data.stationReadPositions) {
    const positions = getStationReadPositions();
    for (const [id, pos] of Object.entries(data.stationReadPositions)) {
      if (pos && (pos.updatedAt || 0) >= (positions[id]?.updatedAt || 0)) positions[id] = pos;
    }
    SafeStorage.setItem(STATION_READ_STORAGE_KEY, positions);
  }
}

function selectCloudPage(data) {
  if (state.books.some(b => b.id === data.activeBookId)) state.activeBookId = data.activeBookId;
  const active = getActiveBook();
  state.activeBookId = active?.id || null;
  const wanted = data.currentPageId || state.currentPageId;
  state.currentPageId = active?.pages.find(p => p.id === wanted)?.id || active?.pages.at(-1)?.id || null;
}

function syncError(session, error) {
  if (session !== firestoreSession) return;
  console.warn('[Firestore] Sync paused', error);
  setSyncStatus('⚠️ Sync paused — ' + (error.message || error.code || error));
}

function cloudJob(session, job) {
  // Pulls, listener notifications and writes share one queue per account. A
  // late result from the previous login must never update the new namespace.
  session.queue = session.queue.then(async () => {
    if (session !== firestoreSession) return;
    await job();
  }).catch(error => syncError(session, error));
  return session.queue;
}

function checkCloud(session) {
  if (session !== firestoreSession || session.uid !== currentUser?.uid) throw new Error('Account changed');
  if (session.future) throw new Error('Please reload to update');
  if (state.settings.offlineMode || !navigator.onLine) throw new Error('Offline. Saved locally.');
}

async function waitForReplay(session) {
  while (activeTypewriterTimer !== null && session === firestoreSession) {
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  checkCloud(session);
}

// Store the confirmed baseline and local manuscripts in a single transaction.
// Losing either side independently could turn an interrupted pull into deletes.
async function checkpoint(session) {
  await idbTransaction('readwrite', store => {
    checkCloud(session);
    for (const [name, value] of [['typewriter_books', state.books], ['firestore_baseline', session.base]]) {
      store.put({ key: getStorageKey(name), value, schemaVersion: CURRENT_SCHEMA_VERSION, updatedAt: Date.now() });
    }
  });
}

function protectEmptyLibrary(session, library) {
  if (!isLocalEmptyOrDefault(library)) return false;
  // Even a default note with the same ID as a real cloud book is not proof
  // of a deletion. Only finish recorded deletes, or preserve an unchanged
  // default that was already part of the last confirmed library.
  if (session.base.size && [...session.base.values()].every(base => base.deleting)) return false;
  const note = library[0];
  return !note || CloudStore.changed(note, session.base.get(note.id));
}

async function deleteCloudBooks(session, local) {
  const books = session.ref.collection('books');
  const removed = [...session.base].filter(([id]) => !local.has(id));
  if (!removed.length) return;

  if (removed.some(([, base]) => !base.deleting)) {
    const snapshot = await books.get(CloudStore.server);
    const saved = await Promise.all(snapshot.docs
      .filter(doc => !session.base.get(doc.id)?.deleting)
      .map(doc => CloudStore.readBook(doc, !session.base.get(doc.id)?.pending)));
    checkCloud(session);
    if (saved.length) {
      const stash = { books: saved, settings: state.settings, timestamp: Date.now() };
      if (!SafeStorage.setItem('typewriter_safety_cloud_backup', stash)) {
        if (!await idbSet('typewriter_safety_cloud_backup', stash)) throw new Error('Local safety backup failed');
      }
      await writeCloudBackup(session.ref, saved, 'full_reset', 'Cloud Pre-Overwrite Safety Backup');
    }
    removed.forEach(([, base]) => { base.deleting = true; });
    await checkpoint(session);
  }
  for (const [id] of removed) {
    checkCloud(session);
    if (state.books.some(b => b.id === id)) throw new Error('Deletion cancelled. Retrying sync.');
    await CloudStore.deleteTree(db, books.doc(id), () => checkCloud(session));
    session.base.delete(id);
    await checkpoint(session);
  }
}

async function pushLibrary(session, reset = false) {
  checkCloud(session);
  if (!session.ready) return;
  const root = (await session.ref.get(CloudStore.server)).data() || {};
  checkCloud(session);
  CloudStore.checkVersion(root);
  if (root.schemaVersion !== 2 && Array.isArray(root.books)) {
    // A fresh device may read the legacy document, but never use the default
    // note as migration input. Only migrate once we have real local work.
    if (isLocalEmptyOrDefault() && !reset) return setSyncStatus('☁️ Local only');
    return pullLibrary(session, true);
  }

  const generation = session.generation;
  const library = sanitizeBooksForCloudSync(state.books);
  const local = CloudStore.byId(library);
  if (!reset && protectEmptyLibrary(session, library)) {
    if (session.base.size) return pullLibrary(session);
    return setSyncStatus('☁️ Local only');
  }
  setSyncStatus('🔄 Syncing…');
  const groups = [];
  const confirmed = new Map();
  for (const book of library) {
    const old = session.base.get(book.id);
    if (!CloudStore.changed(book, old)) continue;
    // Even same-size edits need a new metadata revision for inactive readers.
    if (old && old.hash === CloudStore.hash(CloudStore.metadata(book))) {
      book.updatedAt = Date.now();
      state.books.find(b => b.id === book.id).updatedAt = book.updatedAt;
    }
    groups.push(...CloudStore.bookOps(session.ref.collection('books').doc(book.id), book, old));
    confirmed.set(book.id, CloudStore.baseline(book));
  }
  const pointers = cloudPointers();
  const pointerHash = CloudStore.hash(pointers);
  const writeRoot = root.schemaVersion !== 2 || pointerHash !== session.pointers;
  if (writeRoot) {
    session.lastWriteId = db.collection('users').doc().id;
    groups.push([{ ref: session.ref, merge: true, data: {
      ...pointers, schemaVersion: 2, lastWriteId: session.lastWriteId, lastSynced: CloudStore.timestamp()
    } }]);
  }
  const deleting = [...session.base.keys()].some(id => !local.has(id));
  if (deleting) await deleteCloudBooks(session, local);
  await CloudStore.commit(db, groups, () => checkCloud(session), async () => {
    // A split write may leave an old pageCount over a partially updated
    // collection. Only the originating device may repair it from its complete
    // cached copy. Never treat these tentative page IDs as confirmed hashes.
    for (const [id, next] of confirmed) {
      const prior = session.base.get(id) || { pages: new Map() };
      prior.pending = true;
      for (const [pageId, page] of next.pages) {
        if (!prior.pages.has(pageId)) prior.pages.set(pageId, { hash: null, partCount: page.partCount });
      }
      session.base.set(id, prior);
    }
    await checkpoint(session);
  });
  checkCloud(session);
  for (const [id, entry] of confirmed) session.base.set(id, entry);
  session.pointers = pointerHash;
  await checkpoint(session);
  checkCloud(session);
  listenForPages(session);
  if (session.generation !== generation) return;
  if (!groups.length && !deleting) return setSyncStatus('☁️ Up to date');
  setSyncStatus(reset ? '☁️ Studio Reset Synced' : '☁️ Firestore Synced');
  if (!reset) {
    showTopSyncNotification('☁️ Synced with Firestore');
    checkAndPerformDailyCloudBackup();
  }
}

function syncToFirestore(userIntentReset = false) {
  if (!db || !currentUser || isAnonymousUser()) return;
  if (requiresEmailVerification()) return showVerificationRequiredNotice();
  const session = firestoreSession;
  if (!session || session.future) return;
  session.generation++;
  clearTimeout(firestoreSyncTimeout);
  if (state.settings.offlineMode || !navigator.onLine) {
    session.ready = false;
    return setSyncStatus('☁️ Offline — saved locally');
  }
  setSyncStatus('☁️ Sync pending');
  if (userIntentReset) return executeFirestoreSync(true);
  firestoreSyncTimeout = setTimeout(() => {
    firestoreSyncTimeout = null;
    executeFirestoreSync();
  }, 1200);
}

function executeFirestoreSync(reset = false) {
  const session = firestoreSession;
  if (!session || session.future || !currentUser || isAnonymousUser() || requiresEmailVerification()) return Promise.resolve();
  clearTimeout(firestoreSyncTimeout);
  firestoreSyncTimeout = null;
  return cloudJob(session, async () => {
    checkCloud(session);
    if (!session.ready) await pullLibrary(session);
    await pushLibrary(session, reset);
    retryStationWrites();
  });
}

function bindRemoteBook(remote, local, base) {
  const merged = CloudStore.mergeBook(local && sanitizeBooksForCloudSync([local])[0], remote, base);
  return libraryBook({ ...local, ...merged });
}

async function pullLibrary(session, migrateNow = false, forceId = null) {
  checkCloud(session);
  const first = !session.ready;
  session.ready = false;
  const generation = session.generation;
  let data = (await session.ref.get(CloudStore.server)).data() || {};
  checkCloud(session);
  CloudStore.checkVersion(data);
  const legacy = data.schemaVersion !== 2 && Array.isArray(data.books);
  const empty = protectEmptyLibrary(session, sanitizeBooksForCloudSync(state.books));
  if (legacy && (migrateNow || !isLocalEmptyOrDefault())) {
    setSyncStatus('🔄 Verifying cloud migration…');
    session.lastWriteId = db.collection('users').doc().id;
    session.promoting = true;
    try {
      data = await CloudStore.migrate(db, session.ref, empty ? [] : sanitizeBooksForCloudSync(state.books),
        { ...cloudPointers(), lastWriteId: session.lastWriteId }, sanitizeBooksForCloudSync, () => checkCloud(session));
    } finally {
      session.promoting = false;
    }
    CloudStore.checkVersion(data);
    if (data?.schemaVersion !== 2) throw new Error('Migration incomplete');
  }
  await waitForReplay(session);
  if (data.schemaVersion !== 2 && Array.isArray(data.books)) {
    // Read-only legacy restore. The first edit will use the verified migration.
    if (isLocalEmptyOrDefault() && data.books.length) {
      state.books = data.books.map(libraryBook);
      const legacyBooks = sanitizeBooksForCloudSync(state.books);
      session.base = new Map(legacyBooks.map(b => [b.id, CloudStore.baseline(b)]));
      await checkpoint(session);
      checkCloud(session);
    }
    applyRemoteSettings(data);
    selectCloudPage(data);
    session.ready = true;
    saveStorage(false);
    renderAll();
    setSyncStatus('☁️ Restored from cloud');
    reconcileStationPublishState();
    return;
  }

  // Subscribe before scanning so a concurrent repair or final batch can
  // wake a fresh device even when its first read sees a partial collection.
  listenForBooks(session);
  const docs = (await session.ref.collection('books').get(CloudStore.server)).docs;
  await waitForReplay(session);
  const activeId = data.activeBookId || state.activeBookId;
  docs.sort((a, b) => Number(b.id === activeId) - Number(a.id === activeId));
  const ids = new Set(docs.map(d => d.id));
  const incoming = new Map();
  const restore = empty && docs.length && isLocalEmptyOrDefault() && generation === session.generation;
  if (restore) session.base.clear();
  // Fetch the active book first. Only complete, count-checked books are ever
  // exposed to the editor. Load the rest in the background before allowing
  // any cloud write, including a replacement Station push.
  for (const [i, doc] of docs.entries()) {
    const base = session.base.get(doc.id);
    if (base && !state.books.some(b => b.id === doc.id)) continue;
    if (first || doc.id === forceId || !base || base.pending || base.hash !== CloudStore.hash(doc.data())) {
      const book = await CloudStore.readBook(doc, !base?.pending);
      await waitForReplay(session);
      incoming.set(doc.id, { book, hash: CloudStore.hash(doc.data()) });
      if (i === 0 && restore && generation === session.generation) {
        state.books = [libraryBook(book)];
        session.base.set(book.id, CloudStore.baseline(book));
        await checkpoint(session);
        await waitForReplay(session);
        applyRemoteSettings(data);
        selectCloudPage(data);
        renderAll();
      }
    }
  }

  await waitForReplay(session);
  const existing = CloudStore.byId(state.books);
  for (const [id, base] of session.base) {
    if (ids.has(id) || base.deleting || base.pending) continue;
    const local = existing.get(id);
    if (local && !CloudStore.changed(sanitizeBooksForCloudSync([local])[0], base)) existing.delete(id);
    session.base.delete(id);
  }
  for (const [id, { book, hash }] of incoming) {
    const base = session.base.get(id);
    const local = existing.get(id);
    if (base && !local) continue;
    existing.set(id, bindRemoteBook(book, local, base));
    session.base.set(id, { ...CloudStore.baseline(book), hash });
  }
  state.books = [...existing.values()];
  if (session.generation === generation && !firestoreSyncTimeout) {
    applyRemoteSettings(data);
    selectCloudPage(data);
    session.pointers = CloudStore.hash(cloudPointers());
  } else selectCloudPage({});
  PageWordCountCache.invalidate();
  await checkpoint(session);
  checkCloud(session);
  session.ready = true;
  saveStorage(false);
  renderAll();
  listenForPages(session);
  if (first || incoming.size) reconcileStationPublishState();
  const local = sanitizeBooksForCloudSync(state.books);
  const dirty = local.some(book => CloudStore.changed(book, session.base.get(book.id))) ||
    [...session.base.keys()].some(id => !existing.has(id));
  if (dirty && (!isLocalEmptyOrDefault() || session.base.size)) syncToFirestore();
  else if (!firestoreSyncTimeout) setSyncStatus(legacy ? '☁️ Cloud migration verified' : '☁️ Up to date');
  if (legacy && !dirty) checkAndPerformDailyCloudBackup();
}

function listenForBooks(session) {
  if (session.stopBooks) return;
  session.stopBooks = session.ref.collection('books').onSnapshot({ includeMetadataChanges: true }, snapshot => {
    if (snapshot.metadata.hasPendingWrites || snapshot.metadata.fromCache) return;
    cloudJob(session, () => {
      if (snapshot.size !== session.base.size ||
          snapshot.docs.some(doc => session.base.get(doc.id)?.hash !== CloudStore.hash(doc.data()))) {
        return pullLibrary(session);
      }
    });
  }, error => syncError(session, error));
}

function listenForPages(session) {
  const id = state.activeBookId;
  if (session.active === id) return;
  session.stopPages?.();
  session.active = id;
  if (!id) return;
  session.stopPages = session.ref.collection('books').doc(id).collection('pages').orderBy('number')
    .onSnapshot({ includeMetadataChanges: true }, snapshot => {
      if (snapshot.metadata.hasPendingWrites || snapshot.metadata.fromCache) return;
      cloudJob(session, () => {
        const base = session.base.get(id);
        if (session.active !== id || !base || base.deleting) return;
        if (snapshot.size !== base.pages.size ||
            snapshot.docs.some(doc => base.pages.get(doc.id)?.wireHash !== CloudStore.hash(doc.data()))) {
          return pullLibrary(session, false, id);
        }
      });
    }, error => syncError(session, error));
}

function subscribeToFirestore(uid) {
  if (!db || isAnonymousUser() || requiresEmailVerification()) return;
  firestoreUnsubscribe?.();
  const session = firestoreSession = {
    uid, ref: db.collection('users').doc(uid), generation: 0, ready: false,
    queue: Promise.resolve(), base: new Map()
  };
  const baselineKey = getStorageKey('firestore_baseline');
  setSyncStatus('☁️ Checking Firestore…');
  firestoreUnsubscribe = () => {
    session.stopRoot?.();
    session.stopBooks?.();
    session.stopPages?.();
    clearTimeout(firestoreSyncTimeout);
    if (firestoreSession === session) firestoreSession = null;
  };
  cloudJob(session, async () => {
    await storageHydration;
    session.base = await idbGet(baselineKey, new Map());
    if (session !== firestoreSession) return;
    if (!navigator.onLine || state.settings.offlineMode) setSyncStatus('☁️ Offline — saved locally');
    session.stopRoot = session.ref.onSnapshot({ includeMetadataChanges: true }, snapshot => {
      if (snapshot.metadata.hasPendingWrites || snapshot.metadata.fromCache || session !== firestoreSession) return;
      const data = snapshot.data();
      if (Number(data?.schemaVersion) > 2) {
        session.future = true;
        setSyncStatus('⚠️ Please reload to update');
        return;
      }
      if (data?.lastWriteId && data.lastWriteId === session.lastWriteId && (session.ready || session.promoting)) return;
      cloudJob(session, () => pullLibrary(session));
    }, error => syncError(session, error));
  });
}

function reconcileStationPublishState() {
  if (!db || !currentUser || isAnonymousUser() || !Array.isArray(state.books)) return Promise.resolve();
  const uid = currentUser.uid;
  return db.collection('station').where('ownerUid', '==', uid).get().then(snapshot => {
    if (uid !== currentUser?.uid) return;
    if (snapshot.metadata.fromCache) return;
    const stationDocs = new Map(snapshot.docs.map(doc => [doc.id, doc.data()]));
    const stopping = SafeStorage.getJSON(stationStopKey(uid), {});
    let changed = false;
    state.books.forEach(book => {
      const stationData = !stationDeletionPending(book.id) && stationDocs.get(book.id);
      const nextPublished = Boolean(stationData);
      // A concurrent read can still see the old live flag during reconnect.
      const nextLive = Boolean(stationData?.isLive && !Object.hasOwn(stopping, book.id));
      const nextName = stationData && typeof stationData.stationName === 'string' ? stationData.stationName : '';
      if (Boolean(book.stationPublished) !== nextPublished || Boolean(book.stationLive) !== nextLive || (book.stationName || '') !== nextName) {
        book.stationPublished = nextPublished;
        book.stationLive = nextLive;
        book.stationName = nextName;
        changed = true;
      }
    });
    if (changed) {
      saveStorage(false);
      updateStationControls();
    }
  }).catch(error => {
    console.warn('[Station] Could not reconcile publish state:', error);
  });
}

// ─── PUBLIC STATION ─────────────────────────────────────────

function getStationRoute() {
  const hash = window.location.hash || '';
  const match = hash.match(/^#\/station\/?(.*)$/);
  if (!match) return null;
  const raw = match[1] ? match[1].trim() : '';
  if (!raw) return { bookId: null, page: null, jumpToUnread: false };

  let bookId = raw;
  let page = null;
  let jumpToUnread = false;

  if (bookId.includes('?')) {
    const parts = bookId.split('?');
    bookId = parts[0];
    const params = new URLSearchParams(parts[1]);
    page = params.get('page');
    if (params.has('unread')) jumpToUnread = true;
  }
  if (bookId.includes('/')) {
    const parts = bookId.split('/').filter(Boolean);
    bookId = parts[0];
    if (parts[1]) {
      if (parts[1].toLowerCase() === 'unread') {
        jumpToUnread = true;
      } else if (!page) {
        page = parts[1].replace(/^page-?/i, '');
      }
    }
  }
  return {
    bookId: bookId ? decodeURIComponent(bookId) : null,
    page: page ? decodeURIComponent(page) : null,
    jumpToUnread
  };
}

function formatStationPageDate(page, bookData) {
  let timeVal = page && (page.firstChunkAt || page.createdAt);
  if (!timeVal && page && Array.isArray(page.chunks)) {
    for (const chunk of page.chunks) {
      if (chunk && chunk.timestamp) {
        timeVal = chunk.timestamp;
        break;
      }
    }
  }
  if (!timeVal && bookData) {
    timeVal = bookData.createdAt || bookData.updatedAt;
  }
  if (!timeVal) return '—';
  const date = timeVal.toDate ? timeVal.toDate() : new Date(timeVal);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
}

function getAdminRoute() {
  return window.location.hash === '#/admin' || window.location.hash === '#/admin/';
}

function getChatRoute() {
  return window.location.hash === '#/chat' || window.location.hash === '#/chat/';
}

function stationPagesForBook(sanitizedBook) {
  return sanitizedBook.pages.map(page => ({
    pageId: page.id, number: page.number, wordCount: CloudStore.words(page),
    firstChunkAt: page.chunks.find(c => c.timestamp)?.timestamp || null,
    chunks: page.chunks.map(({ text, timestamp }) => ({ text, timestamp }))
  }));
}

function getStationDisplaySettings() {
  return {
    theme: state.settings.theme || 'cream',
    font: state.settings.font || 'courier',
    showTimestamps: Boolean(state.settings.showTimestamps),
    fontSize: Math.min(36, Math.max(12, parseInt(state.settings.fontSize, 10) || 18)),
    lineHeight: Math.min(3, Math.max(1, parseFloat(state.settings.lineHeight) || 1.8)),
    letterSpacing: typeof state.settings.letterSpacing === 'string' ? state.settings.letterSpacing : '0.02em'
  };
}

function getStationDisplaySettingsOrDefaults(display) {
  return {
    theme: typeof display?.theme === 'string' ? display.theme : 'cream',
    font: typeof display?.font === 'string' ? display.font : 'courier',
    showTimestamps: Boolean(display?.showTimestamps),
    fontSize: Math.min(36, Math.max(12, parseInt(display?.fontSize, 10) || 18)),
    lineHeight: Math.min(3, Math.max(1, parseFloat(display?.lineHeight) || 1.8)),
    letterSpacing: typeof display?.letterSpacing === 'string' ? display.letterSpacing : '0.02em'
  };
}

const STATION_READER_OVERRIDES_KEY = 'station_reader_display_overrides';

function getStationReaderOverrides(bookId) {
  const allOverrides = SafeStorage.getJSON(STATION_READER_OVERRIDES_KEY, {});
  return allOverrides && allOverrides[bookId] && typeof allOverrides[bookId] === 'object' ? allOverrides[bookId] : {};
}

function saveStationReaderOverrides(bookId, overrides) {
  const savedOverrides = SafeStorage.getJSON(STATION_READER_OVERRIDES_KEY, {});
  const allOverrides = savedOverrides && typeof savedOverrides === 'object' ? savedOverrides : {};
  if (Object.keys(overrides).length === 0) {
    delete allOverrides[bookId];
  } else {
    allOverrides[bookId] = overrides;
  }
  SafeStorage.setItem(STATION_READER_OVERRIDES_KEY, allOverrides);
}

function getStationReaderDisplaySettings(display, bookId) {
  const authorSettings = getStationDisplaySettingsOrDefaults(display);
  const overrides = getStationReaderOverrides(bookId);
  return {
    ...authorSettings,
    ...overrides,
    fontSize: Math.min(36, Math.max(12, parseInt(overrides.fontSize ?? authorSettings.fontSize, 10) || authorSettings.fontSize)),
    lineHeight: Math.min(3, Math.max(1, parseFloat(overrides.lineHeight ?? authorSettings.lineHeight) || authorSettings.lineHeight)),
    showTimestamps: typeof overrides.showTimestamps === 'boolean' ? overrides.showTimestamps : authorSettings.showTimestamps
  };
}

function updateStationReaderOverride(name, value) {
  if (!stationReaderBookId) return;
  const overrides = getStationReaderOverrides(stationReaderBookId);
  if (value === null) delete overrides[name];
  else overrides[name] = value;
  saveStationReaderOverrides(stationReaderBookId, overrides);
  renderStationDocument(stationReaderData, stationReaderBookId);
}

function resetStationReaderView() {
  if (!stationReaderBookId) return;
  saveStationReaderOverrides(stationReaderBookId, {});
  renderStationDocument(stationReaderData, stationReaderBookId);
}

// ─── STATION UNREAD TRACKING ────────────────────────────────
const STATION_READ_STORAGE_KEY = 'station_read_positions';

function getStationReadPositions() {
  return SafeStorage.getJSON(STATION_READ_STORAGE_KEY, {}) || {};
}

function saveStationReadPositions(positions) {
  SafeStorage.setItem(STATION_READ_STORAGE_KEY, positions);
  const session = firestoreSession;
  if (!session || session.future || state.settings.offlineMode || !navigator.onLine) return;
  cloudJob(session, async () => {
    checkCloud(session);
    // Reading a Station must not start migration or upload a default note.
    const user = (await session.ref.get(CloudStore.server)).data();
    CloudStore.checkVersion(user);
    checkCloud(session);
    session.lastWriteId = db.collection('users').doc().id;
    await session.ref.set({ stationReadPositions: positions, lastWriteId: session.lastWriteId }, { merge: true });
  });
}

function getStationUnreadInfo(bookId, bookData) {
  const pages = stationIndex(bookData);
  const totalPages = pages.length;
  if (!bookId || totalPages === 0) {
    return {
      unreadCount: 0,
      firstUnreadPageIndex: -1,
      hasReadBefore: false,
      lastSeenPageIndex: -1,
      isPageUnread: () => false
    };
  }

  const positions = getStationReadPositions();
  const pos = positions[bookId];
  const hasStoredPosition = Boolean(pos && typeof pos.lastSeenPageIndex === 'number');

  if (!hasStoredPosition) {
    // A first-time reader (no stored position) sees all pages as unread
    return {
      unreadCount: totalPages,
      firstUnreadPageIndex: 0,
      hasReadBefore: false,
      lastSeenPageIndex: -1,
      isPageUnread: (pageIndex) => typeof pageIndex === 'number' && pageIndex >= 0 && pageIndex < totalPages
    };
  }

  // Stored position exists. Clamp the stored index if pages were deleted:
  let lastSeenPageIndex = pos.lastSeenPageIndex;
  if (lastSeenPageIndex >= totalPages) {
    lastSeenPageIndex = totalPages - 1;
    positions[bookId] = {
      ...pos,
      lastSeenPageIndex,
      updatedAt: Date.now()
    };
    saveStationReadPositions(positions);
  }
  if (lastSeenPageIndex < -1) {
    lastSeenPageIndex = -1;
  }

  // Unread = pages in the published Station document with index greater than lastSeenPageIndex
  const firstUnreadPageIndex = lastSeenPageIndex + 1;
  const unreadCount = firstUnreadPageIndex < totalPages ? (totalPages - firstUnreadPageIndex) : 0;

  return {
    unreadCount,
    firstUnreadPageIndex: unreadCount > 0 ? firstUnreadPageIndex : -1,
    hasReadBefore: true,
    lastSeenPageIndex,
    isPageUnread: (pageIndex) => typeof pageIndex === 'number' && pageIndex > lastSeenPageIndex && pageIndex < totalPages
  };
}

function recordStationPageSeen(bookId, pageIndex, totalPages = null) {
  if (!bookId || typeof pageIndex !== 'number' || pageIndex < 0) return;
  const positions = getStationReadPositions();
  const existing = positions[bookId];
  let currentHighest = (existing && typeof existing.lastSeenPageIndex === 'number')
    ? existing.lastSeenPageIndex
    : -1;
  if (typeof totalPages === 'number' && totalPages > 0 && currentHighest >= totalPages) {
    currentHighest = totalPages - 1;
  }
  const targetIndex = (typeof totalPages === 'number' && totalPages > 0)
    ? Math.min(pageIndex, totalPages - 1)
    : pageIndex;
  if (targetIndex > currentHighest) {
    positions[bookId] = {
      lastSeenPageIndex: targetIndex,
      updatedAt: Date.now()
    };
    saveStationReadPositions(positions);
  }
}

const stationJobs = new Map();
// Only the actual pages array that published a revision can prove a later
// local removal. Reloads, restores and private pulls replace that array.
const stationBaselines = new WeakMap();
const pendingStationDeletes = new Set();

function stationJob(id, work) {
  const previous = stationJobs.get(id) || Promise.resolve();
  const next = previous.then(work).catch(error => {
    console.warn('[Station] Write failed', error);
    lastStationError = error;
    return false;
  }).finally(() => {
    if (stationJobs.get(id) === next) stationJobs.delete(id);
  });
  stationJobs.set(id, next);
  return next;
}

function stationIndex(data) {
  return data?.pageIndex || data?.pages || [];
}

// Station omits private chunk IDs. Match committed text in order on this page
// so repeated passages, even on the same page, survive recovery.
function missingStationChunks(local, published) {
  let matched = 0;
  for (const chunk of local.chunks) {
    if (matched === published.chunks.length) break;
    if (getChunkText(chunk) === getChunkText(published.chunks[matched])) matched++;
  }
  return published.chunks.slice(matched);
}

function stationBehindError() {
  return new Error('Station has pages or text missing here. Use Safety Archive → Restore from Station → Restore → merge.');
}

// A private sync can be complete and still predate the publication. Account
// for both the public index and any bodies left by an interrupted push.
async function readStationBaseline(publication, pages, uid) {
  const previous = publication.data();
  const byId = new Map(pages.map(page => [page.pageId, page]));
  const byNumber = new Map(pages.map(page => [page.number, page]));
  // Admin curation permits editing another author's text on existing IDs.
  const protectText = !previous || previous.ownerUid === uid;
  for (const entry of stationIndex(previous)) {
    // Pre-migration inline pages have numbers and chunks but no IDs.
    const local = previous.pageIndex ? byId.get(entry.pageId) : byNumber.get(entry.number);
    if (!local || (protectText && !previous.pageIndex && missingStationChunks(local, entry).length)) {
      throw stationBehindError();
    }
  }
  const known = new Map();
  const snapshot = await publication.ref.collection('pages').get(CloudStore.server);
  for (const doc of snapshot.docs) {
    const data = doc.data();
    const local = byId.get(doc.id);
    if (!local || (protectText && missingStationChunks(local, await CloudStore.readPage(doc)).length)) {
      throw stationBehindError();
    }
    known.set(doc.id, { hash: CloudStore.hash(data), partCount: data.partCount || 0 });
  }
  return known;
}

function stationPayloadForBook(book, pages, owner, previous, overrides) {
  const pageIndex = pages.map(({ pageId, number, wordCount, firstChunkAt }) =>
    ({ pageId, number, wordCount, firstChunkAt }));
  return {
    ...owner,
    title: book.title || 'Untitled',
    stationName: (book.stationName || '').trim().slice(0, 40),
    isLive: overrides.isLive ?? Boolean(book.stationLive),
    liveDraft: overrides.liveDraft || '',
    pageCount: pages.length,
    wordCount: pages.reduce((sum, page) => sum + page.wordCount, 0),
    pageIndex,
    display: getStationDisplaySettings(),
    updatedAt: CloudStore.timestamp(),
    lastWrite: CloudStore.timestamp(),
    lastUpdateAddedPages: overrides.lastUpdateAddedPages ?? previous?.lastUpdateAddedPages ?? 0
  };
}

function pushStationSnapshot(book, overrides = {}) {
  if (!db || !currentUser || !book || (!book.stationPublished && !overrides.publish) ||
      (requiresEmailVerification() && !isAnonymousUser())) return Promise.resolve(false);
  const uid = currentUser.uid;
  const id = book.id;
  return stationJob(id, async () => {
    const source = state.books.find(b => b.id === id)?.pages;
    const check = () => {
      if (uid !== currentUser?.uid || stationDeletionPending(id) || !navigator.onLine ||
          state.books.find(b => b.id === id)?.pages !== source ||
          (!isAnonymousUser() && (!firestoreSession?.ready || firestoreSession.future || state.settings.offlineMode))) {
        throw new Error('waiting for the complete library to sync');
      }
    };
    check();
    const ref = db.collection('station').doc(id);
    if (overrides.updatedAt === null) {
      // Streaming draft changes must never republish the editor or resurrect
      // a book unpublished on another device.
      if (!book.stationLive) return false;
      await ref.update({ liveDraft: overrides.liveDraft, lastWrite: CloudStore.timestamp() });
      return true;
    }
    const publication = await ref.get(CloudStore.server);
    const previous = publication.data();
    check();
    if (!previous && !overrides.publish) throw new Error('this book is no longer published');
    if (previous && previous.ownerUid !== uid && !STATION_ADMIN_UIDS.includes(uid)) {
      throw new Error('this Station belongs to another writer');
    }
    const owner = previous ? { ownerUid: previous.ownerUid, isGuest: !!previous.isGuest }
      : { ownerUid: uid, isGuest: isAnonymousUser() };
    const collection = ref.collection('pages');
    const current = state.books.find(b => b.id === id);
    if (!Array.isArray(source)) throw new Error('the editor copy is unavailable');
    const [privateBook] = sanitizeBooksForCloudSync([current]);
    const pages = stationPagesForBook(privateBook);
    const cache = stationBaselines.get(source);
    const samePublication = cache && previous?.pageIndex && previous.updatedAt?.isEqual?.(cache.updatedAt) &&
      cache.indexHash === CloudStore.hash(previous.pageIndex);
    const known = samePublication ? new Map(cache.pages) : await readStationBaseline(publication, pages, uid);
    check();
    const header = stationPayloadForBook(current, pages, owner, previous, overrides);
    if (CloudStore.estimatePayloadByteSize(header) > 1000 * 1024) throw new Error('Station contents index too large');
    const next = new Map();
    const groups = [];
    for (const [index, { pageId, ...fields }] of pages.entries()) {
      if (next.has(pageId)) throw new Error('Duplicate Station page ID');
      const old = known.get(pageId);
      const ops = CloudStore.pageOps(collection.doc(pageId), { ...owner, ...fields }, old?.partCount);
      const body = ops.at(-1).data;
      const hash = CloudStore.hash(body);
      if (old?.hash !== hash) groups.push(ops);
      // Station can acknowledge a live edit before private sync. An older
      // private checkpoint for the same ID cannot authorize deleting it.
      const privateHash = CloudStore.hash(privateBook.pages[index]);
      next.set(pageId, { hash, privateHash, partCount: body.partCount || 0 });
      known.delete(pageId);
    }
    // Only a replacement of our own unchanged revision can remove pages.
    // Publishing again or starting/streaming live cannot authorize a deletion.
    for (const [pageId, old] of known) {
      const privatePage = firestoreSession?.base.get(id)?.pages.get(pageId);
      if (!samePublication || overrides.publish || overrides.isLive !== false ||
          (!isAnonymousUser() && privatePage?.hash !== old.privateHash)) throw stationBehindError();
      groups.push(CloudStore.pageOps(collection.doc(pageId), null, old.partCount));
    }
    groups.push([{ ref, data: header }]);
    stationBaselines.delete(source);
    await CloudStore.publish(db, publication, groups, known, check);
    const saved = (await ref.get(CloudStore.server)).data();
    if (!saved || CloudStore.hash(saved.pageIndex) !== CloudStore.hash(header.pageIndex)) {
      throw new Error('the Station changed during publication');
    }
    stationBaselines.set(source, { updatedAt: saved.updatedAt, indexHash: CloudStore.hash(saved.pageIndex), pages: next });
    lastStationError = null;
    return true;
  });
}

// Only explicit unpublish actions enter this queue. Keep retries scoped to
// the actual auth uid, including anonymous streams.
function stationDeleteKey(uid) {
  return 'station_deletes:' + uid;
}

function stationDeletionPending(id) {
  return currentUser && pendingStationDeletes.has(stationDeleteKey(currentUser.uid) + '/' + id);
}

function saveStationDeletes(uid) {
  const key = stationDeleteKey(uid);
  const ids = [...pendingStationDeletes].filter(v => v.startsWith(key + '/')).map(v => v.slice(key.length + 1));
  const mirrored = SafeStorage.setItem(key, ids);
  return idbSet(key, ids).then(saved => {
    if (!saved && !mirrored) throw new Error('Could not record pending unpublish');
  });
}

async function retryStationWrites() {
  if (!db || !currentUser || requiresEmailVerification() || !navigator.onLine) return;
  const uid = currentUser.uid;
  const key = stationDeleteKey(uid);
  const saved = await idbGet(key, []);
  if (uid !== currentUser?.uid) return;
  const ids = new Set([...saved, ...SafeStorage.getJSON(key, [])]);
  ids.forEach(id => pendingStationDeletes.add(key + '/' + id));
  const jobs = [...ids].map(id => stationJobs.get(id) || deleteStationSnapshot({ id, stationPublished: true }));
  const stops = SafeStorage.getJSON(stationStopKey(uid), {});
  for (const [id, revision] of Object.entries(stops)) {
    if (!ids.has(id) && !stationJobs.has(id)) jobs.push(queueStationStop(uid, id, revision, true));
  }
  await Promise.all(jobs);
}

function deleteStationSnapshot(book) {
  if (!db || !currentUser || !book?.stationPublished || requiresEmailVerification()) return Promise.resolve(false);
  const { id } = book;
  const uid = currentUser.uid;
  const key = stationDeleteKey(uid) + '/' + id;
  pendingStationDeletes.add(key);
  const saved = saveStationDeletes(uid);
  stationBaselines.delete(book.pages);
  return stationJob(id, async () => {
    await saved;
    const check = () => {
      if (currentUser?.uid !== uid || !navigator.onLine) throw new Error('Unpublish pending');
    };
    check();
    await CloudStore.deleteTree(db, db.collection('station').doc(id), check);
    pendingStationDeletes.delete(key);
    await saveStationDeletes(uid);
    return true;
  });
}

let lastStationError = null;

function stationWriteErrorMessage() {
  const code = lastStationError && lastStationError.code;
  if (code === 'permission-denied') return 'rejected by the Station security rules';
  if (code === 'unauthenticated') return 'you are not signed in';
  if (code === 'unavailable' || code === 'deadline-exceeded') return 'could not reach the Station — check your connection and try again';
  if (code === 'resource-exhausted') return 'the Station quota was exceeded';
  if (code) return `failed (${code})`;
  return lastStationError?.message || 'failed for an unknown reason';
}

function scheduleStationPush(book, overrides = {}, delay = 1200) {
  if (stationPushTimeout) clearTimeout(stationPushTimeout);
  stationPushTimeout = setTimeout(() => {
    stationPushTimeout = null;
    if (book.stationLive) pushStationSnapshot(book, overrides);
  }, delay);
}

function scheduleStationDraftPush() {
  const book = getActiveBook();
  if (!book || !book.stationPublished || !book.stationLive) return;
  if (stationDraftTimeout) clearTimeout(stationDraftTimeout);
  stationDraftTimeout = setTimeout(() => {
    stationDraftTimeout = null;
    if (book.stationLive) pushStationSnapshot(book, { liveDraft: DOM.draftInput ? DOM.draftInput.value : '', updatedAt: null });
  }, 500);
}

function updateStationControls() {
  const book = getActiveBook();
  const published = Boolean(book && book.stationPublished);
  const live = Boolean(book && book.stationLive);
  if (DOM.stationName) DOM.stationName.value = book && typeof book.stationName === 'string' ? book.stationName : '';
  if (DOM.btnPublishStation) {
    DOM.btnPublishStation.textContent = published ? '📡 Unpublish from Station' : '📡 Publish to Station';
    DOM.btnPublishStation.classList.toggle('published', published);
  }
  const unpushedCount = published ? getUnpushedCommitCount(book) : 0;
  if (DOM.btnUpdateStation) DOM.btnUpdateStation.classList.toggle('hidden', !published);
  if (DOM.stationUpdateReminder) {
    DOM.stationUpdateReminder.classList.toggle('hidden', !published || unpushedCount === 0);
    DOM.stationUpdateReminder.textContent = unpushedCount === 1
      ? '1 commit not on the Station yet'
      : `${unpushedCount} commits not on the Station yet`;
  }
  if (DOM.btnToggleLive) {
    DOM.btnToggleLive.classList.toggle('hidden', !published);
    DOM.btnToggleLive.textContent = book && book.stationLive ? '■ End Stream' : '● Go Live';
    DOM.btnToggleLive.classList.toggle('live', Boolean(book && book.stationLive));
  }
  if (DOM.stationPublishStatus) {
    DOM.stationPublishStatus.textContent = published ? (live ? 'ON AIR' : 'Published') : '';
  }
  if (DOM.stationLiveIndicator) {
    DOM.stationLiveIndicator.classList.toggle('hidden', !live);
    if (book) DOM.stationLiveIndicator.href = `#/station/${encodeURIComponent(book.id)}`;
  }
}

function createStationReaderMenu(settings) {
  const menu = document.createElement('div');
  menu.className = 'station-reader-display-controls';

  const addField = (labelText, control) => {
    const field = document.createElement('label');
    field.className = 'station-reader-field';
    const label = document.createElement('span');
    label.textContent = labelText;
    field.append(label, control);
    menu.appendChild(field);
  };

  const paper = document.createElement('select');
  [
    ['cream', 'Warm Cream'],
    ['white', 'Clean White'],
    ['sepia', 'Vintage Sepia'],
    ['dark', 'Midnight Ink (Dark)'],
    ['matrix', 'The Matrix (CRT Green)']
  ].forEach(([value, text]) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    paper.appendChild(option);
  });
  paper.value = ['cream', 'white', 'sepia', 'dark', 'matrix'].includes(settings.theme) ? settings.theme : 'cream';
  paper.onchange = () => updateStationReaderOverride('theme', paper.value);
  addField('Paper tone', paper);

  const font = document.createElement('select');
  [['courier', 'Courier Prime'], ['special', 'Special Elite'], ['mono', 'Monospace']].forEach(([value, text]) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    font.appendChild(option);
  });
  font.value = ['courier', 'special', 'mono'].includes(settings.font) ? settings.font : 'courier';
  font.onchange = () => updateStationReaderOverride('font', font.value);
  addField('Font', font);

  const size = document.createElement('input');
  size.type = 'range';
  size.min = '12';
  size.max = '36';
  size.step = '1';
  size.value = settings.fontSize;
  const sizeValue = document.createElement('output');
  sizeValue.textContent = `${settings.fontSize}px`;
  size.oninput = () => {
    sizeValue.textContent = `${size.value}px`;
    updateStationReaderOverride('fontSize', parseInt(size.value, 10));
  };
  const sizeField = document.createElement('label');
  sizeField.className = 'station-reader-field station-reader-range';
  const sizeLabel = document.createElement('span');
  sizeLabel.textContent = 'Font size';
  sizeField.append(sizeLabel, size, sizeValue);
  menu.appendChild(sizeField);

  const spacing = document.createElement('select');
  [['1.45', 'Compact'], ['1.8', 'Comfortable'], ['2.2', 'Relaxed']].forEach(([value, text]) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    spacing.appendChild(option);
  });
  spacing.value = settings.lineHeight <= 1.6 ? '1.45' : settings.lineHeight >= 2 ? '2.2' : '1.8';
  spacing.onchange = () => updateStationReaderOverride('lineHeight', parseFloat(spacing.value));
  addField('Line spacing', spacing);

  const timestamps = document.createElement('input');
  timestamps.type = 'checkbox';
  timestamps.checked = settings.showTimestamps;
  timestamps.onchange = () => updateStationReaderOverride('showTimestamps', timestamps.checked);
  addField('Timestamps', timestamps);

  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'station-reader-reset';
  reset.textContent = "Reset to author's view";
  reset.onclick = resetStationReaderView;
  menu.appendChild(reset);
  return menu;
}

function setupStationFloatingMenu(data, displaySettings, unreadInfo, loadRange) {
  if (!DOM.stationRoot || !DOM.stationContent) return;

  const wasOpen = Boolean(document.getElementById('station-floating-panel') && !document.getElementById('station-floating-panel').classList.contains('hidden'));

  if (stationFloatingMenuCleanup) stationFloatingMenuCleanup();
  if (stationPageObserver) stationPageObserver.disconnect();

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'station-floating-toggle';
  toggle.textContent = '☰';
  toggle.title = 'Open Station navigation and display options';
  toggle.setAttribute('aria-label', 'Open Station navigation and display options');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', 'station-floating-panel');

  const panel = document.createElement('aside');
  panel.id = 'station-floating-panel';
  panel.className = 'station-floating-panel hidden';
  panel.setAttribute('aria-label', 'Station navigation and display options');

  const scrim = document.createElement('div');
  scrim.className = 'station-floating-scrim';
  scrim.setAttribute('aria-hidden', 'true');

  const panelHeader = document.createElement('div');
  panelHeader.className = 'station-floating-panel-header';
  const panelTitle = document.createElement('h2');
  panelTitle.textContent = 'Station menu';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'station-floating-close';
  close.textContent = '×';
  close.title = 'Close Station menu';
  close.setAttribute('aria-label', 'Close Station menu');
  panelHeader.append(panelTitle, close);
  panel.appendChild(panelHeader);

  const navigation = document.createElement('section');
  navigation.className = 'station-floating-section';
  const navigationTitle = document.createElement('h3');
  navigationTitle.textContent = 'Navigation';
  navigation.appendChild(navigationTitle);

  const visitInfo = document.createElement('div');
  visitInfo.className = 'station-visit-info';
  const totalPageCount = stationIndex(data).length;
  const newPageCount = unreadInfo ? unreadInfo.unreadCount : 0;
  visitInfo.textContent = `${totalPageCount} page${totalPageCount === 1 ? '' : 's'} · ${newPageCount} new since your last visit`;
  navigation.appendChild(visitInfo);

  if (unreadInfo && unreadInfo.unreadCount > 0 && unreadInfo.firstUnreadPageIndex >= 0) {
    const jumpUnreadBtn = document.createElement('button');
    jumpUnreadBtn.type = 'button';
    jumpUnreadBtn.className = 'station-floating-action station-floating-unread-action';
    const unreadPillText = unreadInfo.unreadCount === 1 ? '1 unread' : `${unreadInfo.unreadCount} unread`;
    jumpUnreadBtn.innerHTML = `Jump to first unread <span class="station-unread-pill">${unreadPillText}</span>`;
    jumpUnreadBtn.onclick = () => {
      const targetPage = stationIndex(data)[unreadInfo.firstUnreadPageIndex];
      const pageNum = (targetPage && targetPage.number != null) ? targetPage.number : (unreadInfo.firstUnreadPageIndex + 1);
      const unreadEl = document.getElementById('station-first-unread') || document.getElementById(`station-page-${pageNum}`);
      if (unreadEl) {
        unreadEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      closePanel();
    };
    navigation.appendChild(jumpUnreadBtn);
  }

  const backToTop = document.createElement('button');
  backToTop.type = 'button';
  backToTop.className = 'station-floating-action';
  backToTop.textContent = 'Back to top';
  backToTop.onclick = () => {
    DOM.stationRoot.scrollTo({ top: 0, behavior: 'smooth' });
    closePanel();
  };
  navigation.appendChild(backToTop);

  const stationSelect = document.createElement('button');
  stationSelect.type = 'button';
  stationSelect.className = 'station-floating-action';
  stationSelect.textContent = 'Station select';
  stationSelect.onclick = () => {
    window.location.hash = '#/station/';
  };
  navigation.appendChild(stationSelect);

  const writerBtn = document.createElement('button');
  writerBtn.type = 'button';
  writerBtn.className = 'station-floating-action';
  writerBtn.textContent = 'Writer';
  writerBtn.onclick = () => {
    window.location.hash = '#/';
  };
  navigation.appendChild(writerBtn);

  const pageList = document.createElement('div');
  pageList.className = 'station-page-jump-list';
  pageList.setAttribute('role', 'listbox');
  pageList.setAttribute('aria-label', 'Jump to page');
  const pageButtons = [];
  const pageSections = Array.from(DOM.stationContent.querySelectorAll('.station-page'));
  stationIndex(data).forEach((page, index) => {
    const pageButton = document.createElement('button');
    pageButton.type = 'button';
    pageButton.className = 'station-page-jump';
    pageButton.setAttribute('role', 'option');
    pageButton.dataset.pageIndex = String(index);
    const pageName = typeof page.description === 'string' ? page.description.trim() : '';
    const pageLabel = `Page ${page.number}`;
    if (pageName && pageName.toLowerCase() !== pageLabel.toLowerCase()) {
      pageButton.classList.add('has-title');
      pageButton.innerHTML = `<span class="station-page-jump-title">${escapeHtml(pageName)}</span><span class="station-page-jump-sub">${escapeHtml(pageLabel)}</span>`;
    } else {
      pageButton.textContent = pageName || pageLabel;
    }
    if (unreadInfo && unreadInfo.isPageUnread(index)) {
      const pill = document.createElement('span');
      pill.className = 'station-page-unread-pill';
      pill.textContent = 'unread';
      pageButton.appendChild(pill);
    }
    pageButton.onclick = () => {
      const target = pageSections[index];
      if (!target) return;
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      closePanel();
    };
    pageList.appendChild(pageButton);
    pageButtons.push(pageButton);
  });
  navigation.appendChild(pageList);
  panel.appendChild(navigation);

  const displaySection = document.createElement('section');
  displaySection.className = 'station-floating-section station-floating-display is-collapsed';
  const displayTitle = document.createElement('button');
  displayTitle.type = 'button';
  displayTitle.className = 'station-display-toggle';
  displayTitle.setAttribute('aria-expanded', 'false');
  displayTitle.innerHTML = '<span>Display options</span><span class="station-display-chevron" aria-hidden="true">▸</span>';
  const displayBody = document.createElement('div');
  displayBody.className = 'station-display-body';
  displayBody.appendChild(createStationReaderMenu(displaySettings));
  displayTitle.onclick = () => {
    const collapsed = displaySection.classList.toggle('is-collapsed');
    displayTitle.setAttribute('aria-expanded', String(!collapsed));
  };
  displaySection.append(displayTitle, displayBody);
  panel.appendChild(displaySection);

  const setPanelOpen = (open) => {
    panel.classList.toggle('hidden', !open);
    scrim.classList.toggle('visible', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close Station navigation and display options' : 'Open Station navigation and display options');
    if (open) close.focus();
  };
  const closePanel = () => setPanelOpen(false);
  toggle.onclick = () => setPanelOpen(panel.classList.contains('hidden'));
  close.onclick = closePanel;
  scrim.onclick = closePanel;

  const onDocumentClick = (event) => {
    if (!panel.classList.contains('hidden') && !panel.contains(event.target) && event.target !== toggle) closePanel();
  };
  const onKeydown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (panel.classList.contains('hidden')) {
        setPanelOpen(true);
      } else {
        closePanel();
        toggle.focus();
      }
    }
  };
  document.addEventListener('click', onDocumentClick);
  document.addEventListener('keydown', onKeydown);

  DOM.stationRoot.append(scrim, toggle, panel);

  const totalPagesInDoc = stationIndex(data).length;
  const updateVisiblePages = () => {
    if (!stationReaderBookId || !DOM.stationRoot || pageSections.length === 0) return;
    const rootRect = DOM.stationRoot.getBoundingClientRect();
    let maxVisibleIdx = -1;
    pageSections.forEach((sec, idx) => {
      const rect = sec.getBoundingClientRect();
      if (!sec.dataset.loading && rect.bottom > rootRect.top && rect.top < rootRect.bottom) {
        if (idx > maxVisibleIdx) maxVisibleIdx = idx;
      }
    });
    if (maxVisibleIdx >= 0) {
      recordStationPageSeen(stationReaderBookId, maxVisibleIdx, totalPagesInDoc);
    }
  };

  stationPageObserver = new IntersectionObserver((entries) => {
    let maxDisplayedIdx = -1;
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      const index = pageSections.indexOf(entry.target);
      if (index >= 0) {
        if (entry.target.dataset.loading) loadRange(index, updateVisiblePages);
        else if (index > maxDisplayedIdx) maxDisplayedIdx = index;
        pageButtons.forEach((button, buttonIndex) => {
          const active = buttonIndex === index;
          button.classList.toggle('active', active);
          button.setAttribute('aria-selected', String(active));
        });
      }
    });
    if (maxDisplayedIdx >= 0 && stationReaderBookId) {
      recordStationPageSeen(stationReaderBookId, maxDisplayedIdx, totalPagesInDoc);
    }
  }, { root: DOM.stationRoot, threshold: 0.05 });
  pageSections.forEach((section) => stationPageObserver.observe(section));

  DOM.stationRoot.addEventListener('scroll', updateVisiblePages, { passive: true });
  updateVisiblePages();

  if (wasOpen) {
    setPanelOpen(true);
  }

  stationFloatingMenuCleanup = () => {
    document.removeEventListener('click', onDocumentClick);
    document.removeEventListener('keydown', onKeydown);
    if (DOM.stationRoot) DOM.stationRoot.removeEventListener('scroll', updateVisiblePages);
    toggle.remove();
    panel.remove();
    scrim.remove();
  };
}

async function publishActiveBook() {
  const book = getActiveBook();
  if (!book) return;
  if (!currentUser || (requiresEmailVerification() && !isAnonymousUser())) {
    showToast('Sign in with a verified account or continue as a guest to publish a Station.');
    return;
  }
  const previousStationUpdate = Number(book.lastStationUpdate) || 0;
  const addedPages = getStationPagesAddedSince(book, previousStationUpdate);
  const success = await pushStationSnapshot(book, { isLive: false, liveDraft: '', lastUpdateAddedPages: addedPages, publish: true });
  if (!success) {
    showToast(`Couldn't publish — ${stationWriteErrorMessage()}`);
    return;
  }
  book.stationPublished = true;
  book.stationLive = false;
  book.lastStationUpdate = Date.now();
  saveStorage();
  updateStationControls();
  showStationShareConfirmation(book);
}

function getUnpushedCommitCount(book) {
  if (!book || !Array.isArray(book.pages)) return 0;
  const lastUpdate = Number(book.lastStationUpdate) || 0;
  return book.pages.reduce((count, page) => count + (page.chunks || []).filter(chunk => {
    const timestamp = getChunkTimestamp(chunk);
    const timestampValue = typeof timestamp === 'number' ? timestamp : Date.parse(timestamp || '');
    return timestampValue > lastUpdate;
  }).length, 0);
}

function getStationPagesAddedSince(book, sinceTimestamp) {
  if (!book || !Array.isArray(book.pages)) return 0;
  const since = Number(sinceTimestamp) || 0;
  return book.pages.filter(page => (page.chunks || []).some(chunk => {
    const timestamp = getChunkTimestamp(chunk);
    const timestampValue = typeof timestamp === 'number' ? timestamp : Date.parse(timestamp || '');
    return timestampValue > since;
  })).length;
}

async function updateStationSnapshot() {
  const book = getActiveBook();
  if (!book || !book.stationPublished || book.stationLive) return;
  const commitCount = getUnpushedCommitCount(book);
  const addedPages = getStationPagesAddedSince(book, book.lastStationUpdate);
  if (!await showInAppConfirm(`Push ${commitCount} new commit${commitCount === 1 ? '' : 's'} to the public Station?`)) return;
  pushStationSnapshot(book, { isLive: false, liveDraft: '', lastUpdateAddedPages: addedPages }).then(success => {
    if (!success) {
      showToast(`Couldn't update Station — ${stationWriteErrorMessage()}`);
      return;
    }
    book.lastStationUpdate = Date.now();
    saveStorage();
    updateStationControls();
    showToast('Station draft updated.');
  });
}

function getStationUrl(book) {
  return `${window.location.origin}${window.location.pathname}#/station/${encodeURIComponent(book.id)}`;
}

function showStationShareConfirmation(book) {
  if (!DOM.stationShareModal || !DOM.stationShareUrl) {
    showToast(`Published "${book.title}" to the Station.`);
    return;
  }
  DOM.stationShareUrl.value = getStationUrl(book);
  if (DOM.stationShareOpen) DOM.stationShareOpen.href = DOM.stationShareUrl.value;
  DOM.stationShareModal.classList.remove('hidden');
  DOM.stationShareUrl.select();
}

function closeStationShareConfirmation() {
  if (DOM.stationShareModal) DOM.stationShareModal.classList.add('hidden');
}

// ─── IN-APP DIALOG ──────────────────────────────────────────────
// Promise-based replacement for the native prompt()/confirm() calls that
// browser automation cannot see (a native dialog is invisible to it and
// auto-dismisses as Cancel). One shared dialog instance serves every
// caller: a request made while a dialog is already open resolves
// immediately as Cancel (null for prompt/restore, false for confirm)
// instead of stacking a second dialog. Cancel, Escape and clicking the
// backdrop all resolve as Cancel and change no state, exactly like
// dismissing the native dialog.
let inAppDialogSession = null;

function inAppDialogCancelValue(mode) {
  return mode === 'confirm' ? false : null;
}

function inAppDialogFocusable() {
  return [DOM.inAppDialogInput, DOM.inAppDialogMerge, DOM.inAppDialogReplace,
    DOM.inAppDialogConfirm, DOM.inAppDialogCancel]
    .filter(el => el && !el.classList.contains('hidden'));
}

function closeInAppDialog(result) {
  const session = inAppDialogSession;
  if (!session) return;
  inAppDialogSession = null;
  if (DOM.inAppDialog) DOM.inAppDialog.classList.add('hidden');
  document.removeEventListener('keydown', session.onCaptureKeydown, true);
  const opener = session.opener;
  if (opener && opener !== document.body && document.contains(opener) && typeof opener.focus === 'function') {
    opener.focus();
  }
  session.resolve(result);
}

function onInAppDialogKeydown(event) {
  const session = inAppDialogSession;
  if (!session) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    closeInAppDialog(inAppDialogCancelValue(session.mode));
    return;
  }
  if (event.key === 'Tab') {
    // Keep Tab cycling inside the dialog while it is open.
    event.stopPropagation();
    const focusable = inAppDialogFocusable();
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
    return;
  }
  if (event.key === 'Enter') {
    // Enter on a focused button activates that button natively — that is
    // what makes a deliberate Tab-to-Replace + Enter work, and it can never
    // be a reflexive Enter. Only intercept Enter from the input / card,
    // where it means the dialog's default action.
    if (event.target.closest('button')) return;
    event.preventDefault();
    event.stopPropagation();
    if (session.mode === 'restore') closeInAppDialog('merge');
    else if (session.mode === 'prompt') closeInAppDialog(DOM.inAppDialogInput.value);
    else closeInAppDialog(true);
  }
}

function openInAppDialog({ message, detail = '', inputValue = null, mode = 'confirm' }) {
  return new Promise(resolve => {
    if (!DOM.inAppDialog || inAppDialogSession) {
      resolve(inAppDialogCancelValue(mode));
      return;
    }
    const session = { resolve, mode, opener: document.activeElement, onCaptureKeydown: null };
    inAppDialogSession = session;

    DOM.inAppDialogMessage.textContent = message;
    DOM.inAppDialogDetail.textContent = detail;
    DOM.inAppDialogDetail.classList.toggle('hidden', !detail);

    const hasInput = inputValue !== null;
    DOM.inAppDialogInput.classList.toggle('hidden', !hasInput);
    if (hasInput) DOM.inAppDialogInput.value = inputValue;

    const isRestore = mode === 'restore';
    DOM.inAppDialogMerge.classList.toggle('hidden', !isRestore);
    DOM.inAppDialogReplace.classList.toggle('hidden', !isRestore);
    DOM.inAppDialogConfirm.classList.toggle('hidden', isRestore);

    // Escape must cancel the dialog even if focus somehow sits outside it,
    // and must never reach the app's global Escape handlers (the ESC menu
    // toggle and friends). Capture phase runs before any of them.
    session.onCaptureKeydown = (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeInAppDialog(inAppDialogCancelValue(mode));
    };
    document.addEventListener('keydown', session.onCaptureKeydown, true);

    DOM.inAppDialog.classList.remove('hidden');

    // Focus the input when there is one (native prompt behaviour), Merge
    // for Restore (the safe default), otherwise Confirm.
    const initialFocus = hasInput ? DOM.inAppDialogInput
      : (isRestore ? DOM.inAppDialogMerge : DOM.inAppDialogConfirm);
    initialFocus.focus();
    if (hasInput) DOM.inAppDialogInput.select();
  });
}

// Resolves true on Confirm, false on Cancel / Escape / backdrop click.
function showInAppConfirm(message) {
  return openInAppDialog({ message, mode: 'confirm' });
}

// Resolves the entered text on Confirm, null on Cancel / Escape / backdrop.
function showInAppPrompt(message, defaultValue) {
  return openInAppDialog({ message, inputValue: defaultValue ?? '', mode: 'prompt' });
}

// Resolves 'merge', 'replace', or null on Cancel / Escape / backdrop.
// Merge is focused on open and is the Enter default; Replace only ever
// resolves from an explicit click on its own button.
function showInAppRestoreChoice(title) {
  return openInAppDialog({
    message: `A book with title "${title}" already exists locally.`,
    detail: 'Merge appends the pages and commits that are missing from the local book. ' +
      'Replace overwrites the local book with the Station copy. ' +
      'Cancel leaves the local book unchanged.',
    mode: 'restore'
  });
}

async function copyStationLink() {
  if (!DOM.stationShareUrl) return;
  const url = DOM.stationShareUrl.value;
  try {
    await navigator.clipboard.writeText(url);
  } catch (error) {
    DOM.stationShareUrl.select();
    document.execCommand('copy');
  }
  showToast('Station link copied.');
}

async function unpublishActiveBook() {
  const book = getActiveBook();
  if (!book || !book.stationPublished) return;
  if (!confirm(`Unpublish "${book.title}" from the Station? Your local book will remain untouched.`)) return;
  const deletion = deleteStationSnapshot(book);
  book.stationPublished = false;
  book.stationLive = false;
  saveStorage();
  updateStationControls();
  if (await deletion) showToast(`Unpublished "${book.title}". Your local book is safe.`);
  else showToast('Station unpublish pending. Will retry on reconnect.');
}

function toggleStationLive() {
  const book = getActiveBook();
  if (!book || !book.stationPublished) return;
  if (!currentUser || (requiresEmailVerification() && !isAnonymousUser())) {
    showToast('Sign in with a verified account or continue as a guest to use Station live features.');
    return;
  }
  const targetLive = !book.stationLive;
  book.stationLive = targetLive;
  if (!targetLive) {
    const previousStationUpdate = Number(book.lastStationUpdate) || 0;
    const addedPages = getStationPagesAddedSince(book, previousStationUpdate);
    book.lastStationUpdate = Date.now();
    pushStationSnapshot(book, { isLive: false, liveDraft: '', lastUpdateAddedPages: addedPages });
  }
  pushStationSnapshot(book, { isLive: book.stationLive, liveDraft: book.stationLive && DOM.draftInput ? DOM.draftInput.value : '' }).then(success => {
    if (!success) {
      if (targetLive) book.stationLive = false;
      updateStationControls();
      showToast(`Couldn't update live status — ${stationWriteErrorMessage()}`);
      return;
    }
    saveStorage();
    updateStationControls();
    showToast(book.stationLive ? 'Station is ON AIR.' : 'Stream ended. Your open draft stays public.');
  });
}

// A tab can disappear before Firestore acknowledges pagehide. Record only
// a metadata update here, entirely separate from manual unpublish requests.
function stationStopKey(uid) {
  return 'station_stream_stops:' + uid;
}

function queueStationStop(uid, id, revision, retry = false) {
  return stationJob(id, async () => {
    if (uid !== currentUser?.uid || stationDeletionPending(id)) return;
    const ref = db.collection('station').doc(id);
    const offAir = { isLive: false, liveDraft: '', lastWrite: CloudStore.timestamp() };
    if (retry) {
      // Do not recreate an unpublished book or stop a newer broadcast.
      await db.runTransaction(async tx => {
        const current = (await tx.get(ref)).data();
        if (current?.isLive && (current.updatedAt?.toMillis?.() ?? 0) <= revision) {
          tx.update(ref, offAir);
        }
      });
    } else {
      await ref.update(offAir);
    }
    const key = stationStopKey(uid);
    const stops = SafeStorage.getJSON(key, {});
    if (stops[id] === revision) {
      delete stops[id];
      if (Object.keys(stops).length) SafeStorage.setItem(key, stops);
      else SafeStorage.removeItem(key);
    }
    return true;
  });
}

function endStationStreams(books) {
  const live = books.filter(book => book.stationPublished && book.stationLive);
  if (!live.length || !db || !currentUser || requiresEmailVerification()) return;
  const uid = currentUser.uid;
  const key = stationStopKey(uid);
  const stops = SafeStorage.getJSON(key, {});
  for (const book of live) {
    book.stationLive = false;
    stops[book.id] = stationBaselines.get(book.pages)?.updatedAt?.toMillis?.() ?? Date.now();
  }
  SafeStorage.setItem(key, stops);
  if (navigator.onLine) {
    for (const { id } of live) queueStationStop(uid, id, stops[id]);
  }
  updateStationControls();
}

function formatStationDate(value) {
  if (!value) return '';
  const date = value.toDate ? value.toDate() : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const datePart = date.toLocaleDateString('en-US', {
    month: '2-digit',
    day: '2-digit',
    year: 'numeric'
  });
  const timePart = date.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit'
  });
  return `${datePart} ${timePart}`;
}

function applyStationDisplaySettings(display) {
  const settings = getStationDisplaySettingsOrDefaults(display);
  const validThemes = ['cream', 'white', 'sepia', 'dark', 'matrix'];
  const validFonts = ['courier', 'special', 'mono'];
  const theme = validThemes.includes(settings.theme) ? settings.theme : 'cream';
  const font = validFonts.includes(settings.font) ? settings.font : 'courier';
  const stationRoot = DOM.stationRoot || document.documentElement;
  stationRoot.classList.remove('station-home-view');
  stationRoot.classList.add('station-reading-view');
  stationRoot.style.setProperty('--station-font-size', `${settings.fontSize}px`);
  stationRoot.style.setProperty('--station-line-height', String(settings.lineHeight));
  stationRoot.style.setProperty('--station-letter-spacing', settings.letterSpacing);
  document.body.className = document.body.className
    .replace(/\btheme-\S+/g, '')
    .replace(/\bfont-\S+/g, '')
    .replace(/\bstation-timestamps-\S+/g, '');
  document.body.classList.add(`theme-${theme}`, `font-${font}`, `station-timestamps-${settings.showTimestamps ? 'on' : 'off'}`);
}

const STATION_HOME_DISPLAY_KEY = 'station_home_display_settings';

function getStationHomeDisplaySettings() {
  const saved = SafeStorage.getJSON(STATION_HOME_DISPLAY_KEY, {});
  const writerTheme = state.settings.theme || 'cream';
  const defaultTheme = ['cream', 'white', 'sepia', 'dark', 'matrix'].includes(writerTheme) ? writerTheme : 'cream';
  const writerFont = state.settings.font || 'courier';
  const defaultFont = ['courier', 'special', 'mono'].includes(writerFont) ? writerFont : 'courier';
  return {
    theme: ['cream', 'white', 'sepia', 'dark', 'matrix'].includes(saved?.theme) ? saved.theme : defaultTheme,
    font: ['courier', 'special', 'mono'].includes(saved?.font) ? saved.font : defaultFont,
    fontSize: Math.min(36, Math.max(12, parseInt(saved?.fontSize, 10) || 18)),
    lineHeight: Math.min(3, Math.max(1, parseFloat(saved?.lineHeight) || 1.8)),
    letterSpacing: typeof saved?.letterSpacing === 'string' ? saved.letterSpacing : '0.02em'
  };
}

function saveStationHomeDisplaySettings(settings) {
  SafeStorage.setItem(STATION_HOME_DISPLAY_KEY, settings);
}

function updateStationHomeDisplaySetting(name, value) {
  const current = getStationHomeDisplaySettings();
  if (value === null) delete current[name];
  else current[name] = value;
  saveStationHomeDisplaySettings(current);
  applyStationHomeDisplaySettings(current);
}

function resetStationHomeDisplaySettings() {
  SafeStorage.removeItem(STATION_HOME_DISPLAY_KEY);
  const defaults = getStationHomeDisplaySettings();
  applyStationHomeDisplaySettings(defaults);
}

function applyStationHomeDisplaySettings(display) {
  const settings = display || getStationHomeDisplaySettings();
  const validThemes = ['cream', 'white', 'sepia', 'dark', 'matrix'];
  const validFonts = ['courier', 'special', 'mono'];
  const theme = validThemes.includes(settings.theme) ? settings.theme : 'cream';
  const font = validFonts.includes(settings.font) ? settings.font : 'courier';
  const stationRoot = DOM.stationRoot || document.documentElement;
  stationRoot.classList.remove('station-reading-view');
  stationRoot.classList.add('station-home-view');
  stationRoot.style.setProperty('--station-font-size', `${settings.fontSize}px`);
  stationRoot.style.setProperty('--station-line-height', String(settings.lineHeight));
  stationRoot.style.setProperty('--station-letter-spacing', settings.letterSpacing || '0.02em');
  document.body.className = document.body.className
    .replace(/\btheme-\S+/g, '')
    .replace(/\bfont-\S+/g, '')
    .replace(/\bstation-timestamps-\S+/g, '');
  document.body.classList.add(`theme-${theme}`, `font-${font}`);
}

function applyStationHomeTheme() {
  applyStationHomeDisplaySettings();
}

function createStationHomeMenu(settings) {
  const menu = document.createElement('div');
  menu.className = 'station-reader-display-controls';

  const addField = (labelText, control) => {
    const field = document.createElement('label');
    field.className = 'station-reader-field';
    const label = document.createElement('span');
    label.textContent = labelText;
    field.append(label, control);
    menu.appendChild(field);
  };

  const paper = document.createElement('select');
  [
    ['cream', 'Warm Cream'],
    ['white', 'Clean White'],
    ['sepia', 'Vintage Sepia'],
    ['dark', 'Midnight Ink (Dark)'],
    ['matrix', 'The Matrix (CRT Green)']
  ].forEach(([value, text]) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    paper.appendChild(option);
  });
  paper.value = ['cream', 'white', 'sepia', 'dark', 'matrix'].includes(settings.theme) ? settings.theme : 'cream';
  paper.onchange = () => updateStationHomeDisplaySetting('theme', paper.value);
  addField('Paper tone', paper);

  const font = document.createElement('select');
  [['courier', 'Courier Prime'], ['special', 'Special Elite'], ['mono', 'Monospace']].forEach(([value, text]) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    font.appendChild(option);
  });
  font.value = ['courier', 'special', 'mono'].includes(settings.font) ? settings.font : 'courier';
  font.onchange = () => updateStationHomeDisplaySetting('font', font.value);
  addField('Font', font);

  const size = document.createElement('input');
  size.type = 'range';
  size.min = '12';
  size.max = '36';
  size.step = '1';
  size.value = settings.fontSize;
  const sizeValue = document.createElement('output');
  sizeValue.textContent = `${settings.fontSize}px`;
  size.oninput = () => {
    sizeValue.textContent = `${size.value}px`;
    updateStationHomeDisplaySetting('fontSize', parseInt(size.value, 10));
  };
  const sizeField = document.createElement('label');
  sizeField.className = 'station-reader-field station-reader-range';
  const sizeLabel = document.createElement('span');
  sizeLabel.textContent = 'Font size';
  sizeField.append(sizeLabel, size, sizeValue);
  menu.appendChild(sizeField);

  const spacing = document.createElement('select');
  [['1.45', 'Compact'], ['1.8', 'Comfortable'], ['2.2', 'Relaxed']].forEach(([value, text]) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    spacing.appendChild(option);
  });
  spacing.value = settings.lineHeight <= 1.6 ? '1.45' : settings.lineHeight >= 2 ? '2.2' : '1.8';
  spacing.onchange = () => updateStationHomeDisplaySetting('lineHeight', parseFloat(spacing.value));
  addField('Line spacing', spacing);

  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'station-reader-reset';
  reset.textContent = 'Reset to default view';
  reset.onclick = () => {
    resetStationHomeDisplaySettings();
    const updated = getStationHomeDisplaySettings();
    paper.value = updated.theme;
    font.value = updated.font;
    size.value = updated.fontSize;
    sizeValue.textContent = `${updated.fontSize}px`;
    spacing.value = updated.lineHeight <= 1.6 ? '1.45' : updated.lineHeight >= 2 ? '2.2' : '1.8';
  };
  menu.appendChild(reset);
  return menu;
}

function setupStationHomeFloatingMenu(docs, displaySettings) {
  if (!DOM.stationRoot || !DOM.stationContent) return;

  const wasOpen = Boolean(document.getElementById('station-floating-panel') && !document.getElementById('station-floating-panel').classList.contains('hidden'));

  if (stationFloatingMenuCleanup) stationFloatingMenuCleanup();
  if (stationPageObserver) stationPageObserver.disconnect();

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'station-floating-toggle';
  toggle.textContent = '☰';
  toggle.title = 'Open Station navigation and display options';
  toggle.setAttribute('aria-label', 'Open Station navigation and display options');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', 'station-floating-panel');

  const panel = document.createElement('aside');
  panel.id = 'station-floating-panel';
  panel.className = 'station-floating-panel hidden';
  panel.setAttribute('aria-label', 'Station navigation and display options');

  const panelHeader = document.createElement('div');
  panelHeader.className = 'station-floating-panel-header';
  const panelTitle = document.createElement('h2');
  panelTitle.textContent = 'Station menu';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'station-floating-close';
  close.textContent = '×';
  close.title = 'Close Station menu';
  close.setAttribute('aria-label', 'Close Station menu');
  panelHeader.append(panelTitle, close);
  panel.appendChild(panelHeader);

  const navigation = document.createElement('section');
  navigation.className = 'station-floating-section';
  const navigationTitle = document.createElement('h3');
  navigationTitle.textContent = 'Navigation';
  navigation.appendChild(navigationTitle);

  const backToTop = document.createElement('button');
  backToTop.type = 'button';
  backToTop.className = 'station-floating-action';
  backToTop.textContent = 'Back to top';
  backToTop.onclick = () => {
    DOM.stationRoot.scrollTo({ top: 0, behavior: 'smooth' });
    closePanel();
  };
  navigation.appendChild(backToTop);

  const stationSelect = document.createElement('button');
  stationSelect.type = 'button';
  stationSelect.className = 'station-floating-action';
  stationSelect.textContent = 'Station select';
  stationSelect.onclick = () => {
    window.location.hash = '#/station/';
  };
  navigation.appendChild(stationSelect);

  const writerBtn = document.createElement('button');
  writerBtn.type = 'button';
  writerBtn.className = 'station-floating-action';
  writerBtn.textContent = 'Writer';
  writerBtn.onclick = () => {
    window.location.hash = '#/';
  };
  navigation.appendChild(writerBtn);

  const cards = Array.from(DOM.stationContent.querySelectorAll('.station-card'));
  const stationButtons = [];
  if (cards.length > 0 && docs && docs.length > 0) {
    const shelfTitle = document.createElement('div');
    shelfTitle.className = 'station-jump-subheading';
    shelfTitle.textContent = 'Jump to station';
    navigation.appendChild(shelfTitle);

    const stationList = document.createElement('div');
    stationList.className = 'station-page-jump-list';
    stationList.setAttribute('role', 'listbox');
    stationList.setAttribute('aria-label', 'Jump to station');

    docs.forEach((doc, index) => {
      const data = doc.data();
      const stationButton = document.createElement('button');
      stationButton.type = 'button';
      stationButton.className = 'station-page-jump';
      stationButton.setAttribute('role', 'option');
      const stationName = typeof data.stationName === 'string' ? data.stationName.trim() : '';
      const displayTitle = stationName ? `${stationName} — ${data.title || 'Untitled'}` : (data.title || 'Untitled');
      stationButton.textContent = (data.isLive ? '● ' : '') + displayTitle;
      const unreadInfo = getStationUnreadInfo(doc.id, data);
      if (unreadInfo && unreadInfo.unreadCount > 0) {
        const unreadPill = document.createElement('span');
        unreadPill.className = 'station-jump-unread';
        unreadPill.textContent = `${unreadInfo.unreadCount} unread`;
        stationButton.appendChild(unreadPill);
      }
      stationButton.onclick = () => {
        const target = cards[index];
        if (!target) return;
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        closePanel();
      };
      stationList.appendChild(stationButton);
      stationButtons.push(stationButton);
    });
    navigation.appendChild(stationList);
  }
  panel.appendChild(navigation);

  const displaySection = document.createElement('section');
  displaySection.className = 'station-floating-section station-floating-display';
  const displayTitle = document.createElement('h3');
  displayTitle.textContent = 'Display options';
  displaySection.append(displayTitle, createStationHomeMenu(displaySettings));
  panel.appendChild(displaySection);

  const setPanelOpen = (open) => {
    panel.classList.toggle('hidden', !open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close Station navigation and display options' : 'Open Station navigation and display options');
    if (open) close.focus();
  };
  const closePanel = () => setPanelOpen(false);
  toggle.onclick = () => setPanelOpen(panel.classList.contains('hidden'));
  close.onclick = closePanel;

  const onDocumentClick = (event) => {
    if (!panel.classList.contains('hidden') && !panel.contains(event.target) && event.target !== toggle) closePanel();
  };
  const onKeydown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (panel.classList.contains('hidden')) {
        setPanelOpen(true);
      } else {
        closePanel();
        toggle.focus();
      }
    }
  };
  document.addEventListener('click', onDocumentClick);
  document.addEventListener('keydown', onKeydown);

  DOM.stationRoot.append(toggle, panel);

  if (cards.length > 0) {
    stationPageObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const index = cards.indexOf(entry.target);
        stationButtons.forEach((button, buttonIndex) => {
          const active = buttonIndex === index;
          button.classList.toggle('active', active);
          button.setAttribute('aria-selected', String(active));
        });
      });
    }, { root: DOM.stationRoot, threshold: 0.25 });
    cards.forEach((card) => stationPageObserver.observe(card));
  }

  if (wasOpen) {
    setPanelOpen(true);
  }

  stationFloatingMenuCleanup = () => {
    document.removeEventListener('click', onDocumentClick);
    document.removeEventListener('keydown', onKeydown);
    toggle.remove();
    panel.remove();
  };
}

const STATION_RANGE = 20;
let stationRangeCache = null;

async function readStationRange(bookId, data, start) {
  const index = stationIndex(data).slice(start, start + STATION_RANGE);
  if (!data.pageIndex || !index.length) return index;
  const snapshot = await db.collection('station').doc(bookId).collection('pages')
    .where(firebase.firestore.FieldPath.documentId(), 'in', index.map(entry => entry.pageId))
    .get(CloudStore.server);
  const docs = new Map(snapshot.docs.map(doc => [doc.id, doc]));
  return Promise.all(index.map(async entry => {
    const doc = docs.get(entry.pageId);
    if (!doc || doc.data().ownerUid !== data.ownerUid || doc.data().isGuest !== data.isGuest ||
        doc.data().number !== entry.number) throw new Error('Station pages changed. Reload to retry.');
    return { ...entry, ...await CloudStore.readPage(doc) };
  }));
}

// A range is requested only when one of its sections enters the reader.
// Reuse the result across display changes and draft-only metadata snapshots.
function stationLoader(bookId, data, displaySettings, manuscript) {
  if (stationRangeCache?.bookId !== bookId || !data.updatedAt?.isEqual?.(stationRangeCache?.updatedAt)) {
    stationRangeCache = { bookId, updatedAt: data.updatedAt, ranges: new Map() };
  }
  const { ranges } = stationRangeCache;
  const sections = manuscript.querySelectorAll('.station-page');
  const pending = new Set();
  return async (index, onLoad) => {
    const start = Math.floor(index / STATION_RANGE) * STATION_RANGE;
    if (pending.has(start)) return;
    pending.add(start);
    try {
      if (!ranges.has(start)) ranges.set(start, readStationRange(bookId, data, start));
      const pages = await ranges.get(start);
      if (!manuscript.isConnected) return;
      const anchor = sections[index];
      const top = anchor.getBoundingClientRect().top;
      pages.forEach((page, offset) => {
        const section = sections[start + offset];
        const ink = section.querySelector('.station-ink');
        const ghost = ink.querySelector('.station-live-draft');
        ink.replaceChildren();
        renderStationInk(ink, page, displaySettings);
        if (ghost) ink.appendChild(ghost);
        section.style.minHeight = '';
        delete section.dataset.loading;
      });
      DOM.stationRoot.scrollTop += anchor.getBoundingClientRect().top - top;
      onLoad();
    } catch (error) {
      pending.delete(start);
      ranges.delete(start);
      sections[index].querySelector('.station-ink').textContent = 'Could not load page. Reload to retry.';
      console.warn('[Station] Page load failed', error);
    }
  };
}

function renderStationInk(ink, page, displaySettings) {
  const chunks = page.chunks || [];
  chunks.forEach(chunk => {
    const timestamp = chunk.timestamp;
    if (displaySettings.showTimestamps) {
      const row = document.createElement('div');
      row.className = 'ink-chunk-row';

      const timestampSpan = document.createElement('span');
      const timeStr = formatChunkTime(timestamp);
      timestampSpan.className = timeStr ? 'commit-timestamp' : 'commit-timestamp muted';
      timestampSpan.textContent = timeStr || '—';
      if (timestamp) timestampSpan.title = `Committed at ${new Date(timestamp).toLocaleString()}`;
      row.appendChild(timestampSpan);

      const textSpan = document.createElement('span');
      textSpan.className = 'ink-chunk';
      textSpan.textContent = chunk.text || '';
      row.appendChild(textSpan);
      ink.appendChild(row);
      return;
    }
    const span = document.createElement('span');
    span.className = 'ink-chunk';
    span.textContent = chunk.text || '';
    ink.appendChild(span);
  });
}

function renderStationDocument(data, bookId = null) {
  if (!DOM.stationContent) return;
  if (stationFloatingMenuCleanup) stationFloatingMenuCleanup();
  if (stationPageObserver) stationPageObserver.disconnect();
  stationReaderData = data;
  stationReaderBookId = bookId;

  const unreadInfo = getStationUnreadInfo(bookId, data);

  const shouldFollowStation = Boolean(data && data.isLive && isStationNearBottom());
  const displaySettings = data ? getStationReaderDisplaySettings(data.display, bookId) : null;
  applyStationDisplaySettings(displaySettings);
  DOM.stationContent.innerHTML = '';
  if (!data) {
    const empty = document.createElement('section');
    empty.className = 'station-off-air';
    empty.innerHTML = '<div class="station-kicker">NOTE TO SELF</div><h1>This station is off air.</h1><p>The book may be unpublished or the channel may not exist.</p><a href="#/station/">Return to the station home</a>';
    DOM.stationContent.appendChild(empty);
    return;
  }

  const header = document.createElement('header');
  header.className = 'station-header';
  const back = document.createElement('a');
  back.href = '#/station/';
  back.className = 'station-back';
  back.textContent = '← Station';
  header.appendChild(back);
  const headerMain = document.createElement('div');
  headerMain.className = 'station-header-main';
  const title = document.createElement('h1');
  const stationName = typeof data.stationName === 'string' ? data.stationName.trim().slice(0, 40) : '';
  title.textContent = stationName ? `${stationName} — ${data.title || 'Untitled'}` : (data.title || 'Untitled');
  headerMain.appendChild(title);
  header.appendChild(headerMain);
  if (data.isLive) {
    const live = document.createElement('div');
    live.className = 'station-live-banner';
    live.innerHTML = '<span class="station-live-dot">●</span> ON AIR';
    header.appendChild(live);
    if (data.isGuest) {
      const guestBadge = document.createElement('span');
      guestBadge.className = 'station-guest-badge';
      guestBadge.textContent = 'GUEST STREAM';
      header.appendChild(guestBadge);
    }
  }
  DOM.stationContent.appendChild(header);

  const manuscript = document.createElement('article');
  manuscript.className = `station-manuscript timestamp-layout${displaySettings.showTimestamps ? ' has-timestamps' : ''}`;
  let lastInk = null;

  stationIndex(data).forEach((page, pIdx) => {
    const pageSection = document.createElement('section');
    pageSection.className = 'station-page';
    pageSection.id = `station-page-${page.number}`;

    const isUnread = unreadInfo && unreadInfo.isPageUnread(pIdx);
    if (isUnread) {
      pageSection.classList.add('is-unread-page');
    }

    if (unreadInfo && unreadInfo.unreadCount > 0 && pIdx === unreadInfo.firstUnreadPageIndex) {
      const divider = document.createElement('div');
      divider.id = 'station-first-unread';
      divider.className = 'station-unread-divider';
      const pageText = unreadInfo.unreadCount === 1 ? '1 unread page' : `${unreadInfo.unreadCount} unread pages`;
      divider.innerHTML = `<span>New since your last visit (${pageText})</span>`;
      pageSection.appendChild(divider);
    }

    const desc = typeof page.description === 'string' ? page.description.trim() : '';
    const pageLabelWrap = document.createElement('div');
    pageLabelWrap.className = 'station-page-label-wrap';
    if (desc) {
      const pageTitleEl = document.createElement('h2');
      pageTitleEl.className = 'station-page-title';
      pageTitleEl.textContent = desc;
      const pageSubEl = document.createElement('div');
      pageSubEl.className = 'station-page-label station-page-subtitle';
      pageSubEl.textContent = `Page ${page.number}`;
      if (isUnread) {
        const unreadTag = document.createElement('span');
        unreadTag.className = 'station-row-unread-tag';
        unreadTag.textContent = 'unread';
        unreadTag.style.marginLeft = '8px';
        pageSubEl.appendChild(unreadTag);
      }
      pageLabelWrap.append(pageTitleEl, pageSubEl);
    } else {
      const pageLabel = document.createElement('div');
      pageLabel.className = 'station-page-label';
      pageLabel.textContent = `Page ${page.number}`;
      if (isUnread) {
        const unreadTag = document.createElement('span');
        unreadTag.className = 'station-row-unread-tag';
        unreadTag.textContent = 'unread';
        unreadTag.style.marginLeft = '8px';
        pageLabel.appendChild(unreadTag);
      }
      pageLabelWrap.appendChild(pageLabel);
    }
    pageSection.appendChild(pageLabelWrap);

    const ink = document.createElement('div');
    ink.className = `station-ink timestamp-layout${displaySettings.showTimestamps ? ' has-timestamps' : ''}`;
    lastInk = ink;

    if (data.pageIndex) {
      pageSection.dataset.loading = 'true';
      pageSection.style.minHeight = '75vh';
      ink.textContent = 'Loading…';
    } else renderStationInk(ink, page, displaySettings);

    pageSection.appendChild(ink);
    manuscript.appendChild(pageSection);
  });
  if (data.isLive && data.liveDraft) {
    const ghost = document.createElement('span');
    ghost.className = 'station-live-draft ink-chunk';
    ghost.textContent = data.liveDraft;
    const caret = document.createElement('span');
    caret.className = 'station-caret';
    ghost.appendChild(caret);
    if (lastInk) lastInk.appendChild(ghost);
    else manuscript.appendChild(ghost);
  }
  DOM.stationContent.appendChild(manuscript);
  const route = getStationRoute();
  const target = route?.jumpToUnread
    ? document.getElementById('station-first-unread')
    : document.getElementById('station-page-' + parseInt(route?.page, 10));
  if (target) target.scrollIntoView({ block: 'start', behavior: 'instant' });
  else if (shouldFollowStation) DOM.stationRoot.scrollTop = DOM.stationRoot.scrollHeight;
  setupStationFloatingMenu(data, displaySettings, unreadInfo, stationLoader(bookId, data, displaySettings, manuscript));
  if (bookId) document.title = `${data.title || 'Station'} · Note to Self`;
}

function isStationNearBottom(threshold = 96) {
  if (!DOM.stationRoot) return false;
  return DOM.stationRoot.scrollHeight - DOM.stationRoot.scrollTop - DOM.stationRoot.clientHeight <= threshold;
}

function scrollStationToBottom(smooth = false) {
  if (!DOM.stationRoot) return;
  DOM.stationRoot.scrollTo({
    top: DOM.stationRoot.scrollHeight,
    behavior: smooth ? 'smooth' : 'auto'
  });
}

function renderStationHome(docs) {
  if (!DOM.stationContent) return;
  if (stationFloatingMenuCleanup) stationFloatingMenuCleanup();
  if (stationPageObserver) stationPageObserver.disconnect();
  const displaySettings = getStationHomeDisplaySettings();
  applyStationHomeDisplaySettings(displaySettings);
  DOM.stationContent.innerHTML = '<header class="station-home-header"><div class="station-kicker">NOTE TO SELF</div><h1>Station</h1><p class="station-subtitle">Published pages, live when they are being written.</p><div class="station-header-actions"><a class="station-writer-link" href="#/">← Return to Writer</a><span class="station-hint">Select a station below to read</span></div></header>';
  const shelf = document.createElement('div');
  shelf.className = 'station-shelf';
  docs.forEach(doc => {
    const data = doc.data();
    const unreadInfo = getStationUnreadInfo(doc.id, data);
    const card = document.createElement('div');
    card.className = `station-card${data.isLive ? ' is-live' : ''}`;
    card.id = `station-card-${doc.id}`;
    
    const cardHeader = document.createElement('div');
    cardHeader.className = 'station-card-header';
    cardHeader.setAttribute('role', 'button');
    cardHeader.setAttribute('tabindex', '0');
    cardHeader.setAttribute('aria-expanded', 'false');
    cardHeader.setAttribute('aria-controls', `station-detail-${doc.id}`);

    const cardStatus = document.createElement('div');
    cardStatus.className = 'station-card-status';
    if (data.isLive) {
      cardStatus.innerHTML = '<span class="station-card-live"><span class="station-live-dot">●</span> ON AIR</span>';
    } else {
      cardStatus.innerHTML = '<span class="station-card-label">OPEN DRAFT</span>';
    }
    cardHeader.appendChild(cardStatus);

    const cardInfo = document.createElement('div');
    cardInfo.className = 'station-card-info';
    const stationName = typeof data.stationName === 'string' ? data.stationName.trim().slice(0, 40) : '';
    if (stationName) {
      const stationNameLabel = document.createElement('span');
      stationNameLabel.className = 'station-card-station-name';
      stationNameLabel.textContent = stationName;
      cardInfo.appendChild(stationNameLabel);
    }
    const title = document.createElement('h2');
    title.textContent = data.title || 'Untitled';
    cardInfo.appendChild(title);
    
    const metaContainer = document.createElement('div');
    metaContainer.className = 'station-card-meta-row';
    const meta = document.createElement('span');
    meta.className = 'station-card-meta';
    const totalPages = stationIndex(data).length;
    const newPages = Number(data.lastUpdateAddedPages) || 0;
    meta.textContent = data.isLive
      ? `${totalPages} page${totalPages === 1 ? '' : 's'} · live now`
      : `${totalPages} pages, ${newPages} new pages added ${formatStationDate(data.updatedAt)}`;
    metaContainer.appendChild(meta);
    if (unreadInfo && unreadInfo.unreadCount > 0) {
      const unreadBadge = document.createElement('a');
      unreadBadge.href = `#/station/${encodeURIComponent(doc.id)}/unread`;
      unreadBadge.className = 'station-unread-badge';
      unreadBadge.textContent = `${unreadInfo.unreadCount} unread`;
      unreadBadge.title = `Jump to first unread page (${unreadInfo.unreadCount} unread)`;
      unreadBadge.onclick = (e) => {
        e.stopPropagation();
      };
      metaContainer.appendChild(unreadBadge);
    }
    if (data.isGuest) {
      const guestBadge = document.createElement('span');
      guestBadge.className = 'station-guest-badge';
      guestBadge.textContent = 'GUEST STREAM';
      metaContainer.appendChild(guestBadge);
    }
    cardInfo.appendChild(metaContainer);
    cardHeader.appendChild(cardInfo);
    
    const cta = document.createElement('span');
    cta.className = 'station-card-cta';
    cta.innerHTML = 'Read <span class="station-card-arrow" aria-hidden="true">→</span>';
    cardHeader.appendChild(cta);
    card.appendChild(cardHeader);

    const cardDetail = document.createElement('div');
    cardDetail.className = 'station-card-detail hidden';
    cardDetail.id = `station-detail-${doc.id}`;

    const detailHeader = document.createElement('div');
    detailHeader.className = 'station-detail-header';

    const detailStation = document.createElement('div');
    detailStation.className = 'station-detail-station';
    const detailStationLabel = document.createElement('span');
    detailStationLabel.className = 'station-detail-station-label';
    detailStationLabel.textContent = 'Station';
    const detailStationName = document.createElement('span');
    detailStationName.className = 'station-detail-station-name';
    detailStationName.textContent = stationName || data.title || 'Station';
    detailStation.append(detailStationLabel, detailStationName);

    const detailActions = document.createElement('div');
    detailActions.className = 'station-detail-actions';

    if (unreadInfo && unreadInfo.unreadCount > 0) {
      const jumpUnreadBtn = document.createElement('a');
      jumpUnreadBtn.href = `#/station/${encodeURIComponent(doc.id)}/unread`;
      jumpUnreadBtn.className = 'station-jump-unread-btn';
      const unreadPillText = unreadInfo.unreadCount === 1 ? '1 unread' : `${unreadInfo.unreadCount} unread`;
      jumpUnreadBtn.innerHTML = `Jump to first unread <span class="station-unread-pill">${unreadPillText}</span>`;
      detailActions.appendChild(jumpUnreadBtn);
    }

    const startReadingBtn = document.createElement('a');
    startReadingBtn.href = `#/station/${encodeURIComponent(doc.id)}`;
    startReadingBtn.className = 'station-start-reading-btn';
    startReadingBtn.innerHTML = 'Start reading <span class="station-card-arrow" aria-hidden="true">→</span>';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'station-detail-close-btn';
    closeBtn.setAttribute('aria-label', 'Close details');
    closeBtn.title = 'Collapse';
    closeBtn.innerHTML = '<span aria-hidden="true">✕</span>';

    detailActions.append(startReadingBtn, closeBtn);
    detailHeader.append(detailStation, detailActions);
    cardDetail.appendChild(detailHeader);

    const contentsSection = document.createElement('div');
    contentsSection.className = 'station-contents-section';

    const contentsHeader = document.createElement('div');
    contentsHeader.className = 'station-contents-header';
    const contentsTitle = document.createElement('span');
    contentsTitle.className = 'station-contents-title';
    contentsTitle.textContent = 'Contents';
    const contentsCount = document.createElement('span');
    contentsCount.className = 'station-contents-count';
    contentsCount.textContent = `${totalPages} page${totalPages === 1 ? '' : 's'}`;
    contentsHeader.append(contentsTitle, contentsCount);
    contentsSection.appendChild(contentsHeader);

    const contentsList = document.createElement('div');
    contentsList.className = 'station-contents-list';
    contentsList.setAttribute('role', 'list');

    const pages = stationIndex(data);
    if (pages.length === 0) {
      const emptyRow = document.createElement('div');
      emptyRow.className = 'station-contents-empty';
      emptyRow.textContent = 'No pages published yet.';
      contentsList.appendChild(emptyRow);
    } else {
      pages.forEach((page, pIdx) => {
        const pageRow = document.createElement('a');
        const pageNum = page.number != null ? page.number : (pIdx + 1);
        pageRow.href = `#/station/${encodeURIComponent(doc.id)}/page-${pageNum}`;
        pageRow.className = 'station-content-row';
        pageRow.setAttribute('role', 'listitem');

        const rowMain = document.createElement('div');
        rowMain.className = 'station-content-row-main';
        const pageNumSpan = document.createElement('span');
        pageNumSpan.className = 'station-content-row-num';
        pageNumSpan.textContent = `${pageNum}.`;
        const pageTitleSpan = document.createElement('span');
        pageTitleSpan.className = 'station-content-row-title';
        const desc = typeof page.description === 'string' ? page.description.trim() : '';
        pageTitleSpan.textContent = desc || `Page ${pageNum}`;
        rowMain.append(pageNumSpan, pageTitleSpan);

        if (unreadInfo && unreadInfo.isPageUnread(pIdx)) {
          const unreadRowPill = document.createElement('span');
          unreadRowPill.className = 'station-row-unread-tag';
          unreadRowPill.textContent = 'unread';
          rowMain.appendChild(unreadRowPill);
        }

        const rowMeta = document.createElement('div');
        rowMeta.className = 'station-content-row-meta';
        const dateSpan = document.createElement('span');
        dateSpan.className = 'station-content-row-date';
        dateSpan.textContent = formatStationPageDate(page, data);

        const sepSpan = document.createElement('span');
        sepSpan.className = 'station-content-row-sep';
        sepSpan.textContent = '·';

        const wordsSpan = document.createElement('span');
        wordsSpan.className = 'station-content-row-words';
        const wordCount = page.wordCount ?? PageWordCountCache.get(page);
        wordsSpan.textContent = `${wordCount.toLocaleString()} word${wordCount === 1 ? '' : 's'}`;

        const arrowSpan = document.createElement('span');
        arrowSpan.className = 'station-content-row-arrow';
        arrowSpan.setAttribute('aria-hidden', 'true');
        arrowSpan.textContent = '→';

        rowMeta.append(dateSpan, sepSpan, wordsSpan, arrowSpan);
        pageRow.append(rowMain, rowMeta);
        contentsList.appendChild(pageRow);
      });
    }

    contentsSection.appendChild(contentsList);
    cardDetail.appendChild(contentsSection);
    card.appendChild(cardDetail);

    const setExpanded = (expanded) => {
      if (expanded) {
        shelf.querySelectorAll('.station-card.is-expanded').forEach(other => {
          if (other !== card) {
            other.classList.remove('is-expanded');
            const otherHeader = other.querySelector('.station-card-header');
            if (otherHeader) otherHeader.setAttribute('aria-expanded', 'false');
            const otherDetail = other.querySelector('.station-card-detail');
            if (otherDetail) otherDetail.classList.add('hidden');
            const otherCta = other.querySelector('.station-card-cta');
            if (otherCta) otherCta.innerHTML = 'Read <span class="station-card-arrow" aria-hidden="true">→</span>';
          }
        });
        card.classList.add('is-expanded');
        cardHeader.setAttribute('aria-expanded', 'true');
        cardDetail.classList.remove('hidden');
        cta.innerHTML = 'Close <span class="station-card-close-icon" aria-hidden="true">✕</span>';
      } else {
        card.classList.remove('is-expanded');
        cardHeader.setAttribute('aria-expanded', 'false');
        cardDetail.classList.add('hidden');
        cta.innerHTML = 'Read <span class="station-card-arrow" aria-hidden="true">→</span>';
      }
    };

    cardHeader.onclick = () => {
      setExpanded(!card.classList.contains('is-expanded'));
    };
    cardHeader.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setExpanded(!card.classList.contains('is-expanded'));
      }
    };
    closeBtn.onclick = (e) => {
      e.stopPropagation();
      setExpanded(false);
      cardHeader.focus();
    };

    shelf.appendChild(card);
  });
  if (docs.length === 0) {
    shelf.innerHTML = '<div class="station-off-air"><h2>No published stations yet.</h2><p>Check back when a writer takes the air.</p></div>';
  }
  DOM.stationContent.appendChild(shelf);
  setupStationHomeFloatingMenu(docs, displaySettings);
}

function setupStationAdminFloatingMenu() {
  if (!DOM.stationRoot || !DOM.stationContent) return;
  if (stationFloatingMenuCleanup) stationFloatingMenuCleanup();

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'station-floating-toggle';
  toggle.textContent = '☰';
  toggle.title = 'Open Admin navigation';
  toggle.setAttribute('aria-label', 'Open Admin navigation');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', 'station-floating-panel');

  const panel = document.createElement('aside');
  panel.id = 'station-floating-panel';
  panel.className = 'station-floating-panel hidden';
  panel.setAttribute('aria-label', 'Admin navigation');

  const panelHeader = document.createElement('div');
  panelHeader.className = 'station-floating-panel-header';
  const panelTitle = document.createElement('h2');
  panelTitle.textContent = 'Admin menu';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'station-floating-close';
  close.textContent = '×';
  close.title = 'Close Admin menu';
  close.setAttribute('aria-label', 'Close Admin menu');
  panelHeader.append(panelTitle, close);
  panel.appendChild(panelHeader);

  const navigation = document.createElement('section');
  navigation.className = 'station-floating-section';
  const navigationTitle = document.createElement('h3');
  navigationTitle.textContent = 'Navigation';
  navigation.appendChild(navigationTitle);

  const backToTop = document.createElement('button');
  backToTop.type = 'button';
  backToTop.className = 'station-floating-action';
  backToTop.textContent = 'Back to top';
  backToTop.onclick = () => {
    DOM.stationRoot.scrollTo({ top: 0, behavior: 'smooth' });
    closePanel();
  };
  navigation.appendChild(backToTop);

  const stationSelect = document.createElement('button');
  stationSelect.type = 'button';
  stationSelect.className = 'station-floating-action';
  stationSelect.textContent = 'Station select';
  stationSelect.onclick = () => {
    window.location.hash = '#/station/';
  };
  navigation.appendChild(stationSelect);

  const galleryNavBtn = document.createElement('a');
  galleryNavBtn.className = 'station-floating-action';
  galleryNavBtn.href = 'gallery.html';
  galleryNavBtn.textContent = '🖼️ 3D Art Gallery (Beta)';
  galleryNavBtn.style.textDecoration = 'none';
  galleryNavBtn.style.color = 'var(--accent-light, #e5a93b)';
  navigation.appendChild(galleryNavBtn);

  const writerBtn = document.createElement('button');
  writerBtn.type = 'button';
  writerBtn.className = 'station-floating-action';
  writerBtn.textContent = 'Writer';
  writerBtn.onclick = () => {
    window.location.hash = '#/';
  };
  navigation.appendChild(writerBtn);
  panel.appendChild(navigation);

  const setPanelOpen = (open) => {
    panel.classList.toggle('hidden', !open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close Admin navigation' : 'Open Admin navigation');
    if (open) close.focus();
  };
  const closePanel = () => setPanelOpen(false);
  toggle.onclick = () => setPanelOpen(panel.classList.contains('hidden'));
  close.onclick = closePanel;

  const onDocumentClick = (event) => {
    if (!panel.classList.contains('hidden') && !panel.contains(event.target) && event.target !== toggle) closePanel();
  };
  const onKeydown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (panel.classList.contains('hidden')) {
        setPanelOpen(true);
      } else {
        closePanel();
        toggle.focus();
      }
    }
  };
  document.addEventListener('click', onDocumentClick);
  document.addEventListener('keydown', onKeydown);

  DOM.stationRoot.append(toggle, panel);
  stationFloatingMenuCleanup = () => {
    document.removeEventListener('click', onDocumentClick);
    document.removeEventListener('keydown', onKeydown);
    toggle.remove();
    panel.remove();
  };
}

function renderStationAdmin(snapshotDocs = [], chatSnapshotDocs = [], exportDocs = []) {
  if (!DOM.stationContent || !getAdminRoute()) return;
  if (stationFloatingMenuCleanup) stationFloatingMenuCleanup();
  if (stationPageObserver) stationPageObserver.disconnect();
  applyStationHomeTheme();
  DOM.stationContent.innerHTML = '';
  if (!currentUser) {
    const message = document.createElement('section');
    message.className = 'station-off-air';
    const title = document.createElement('h1');
    title.textContent = 'Log in to access Station admin.';
    const link = document.createElement('a');
    link.href = '#/';
    link.textContent = 'Return to Note to Self';
    message.append(title, link);
    DOM.stationContent.appendChild(message);
    return;
  }
  if (!STATION_ADMIN_UIDS.includes(currentUser.uid)) {
    const message = document.createElement('section');
    message.className = 'station-off-air';
    const title = document.createElement('h1');
    title.textContent = 'Not authorized.';
    message.appendChild(title);
    DOM.stationContent.appendChild(message);
    return;
  }

  const docs = [...snapshotDocs].sort((left, right) => {
    const leftTime = left.data().updatedAt?.toMillis ? left.data().updatedAt.toMillis() : 0;
    const rightTime = right.data().updatedAt?.toMillis ? right.data().updatedAt.toMillis() : 0;
    return rightTime - leftTime;
  });
  const header = document.createElement('header');
  header.className = 'station-home-header station-admin-header';
  const title = document.createElement('h1');
  title.textContent = 'Station Admin';
  const counts = document.createElement('p');
  counts.textContent = `${docs.filter(doc => doc.data().isLive).length} live · ${docs.length} published`;
  header.append(title, counts);
  DOM.stationContent.appendChild(header);

  const adminQuickLinks = document.createElement('div');
  adminQuickLinks.className = 'station-admin-quick-links';
  adminQuickLinks.style.margin = '12px 0 22px';
  adminQuickLinks.style.display = 'flex';
  adminQuickLinks.style.gap = '10px';
  adminQuickLinks.style.flexWrap = 'wrap';
  adminQuickLinks.innerHTML = `
    <a href="gallery.html" class="station-control-btn" style="display:inline-flex; align-items:center; gap:6px; text-decoration:none; color:#e5a93b; border:1px solid rgba(229,169,59,0.4); padding:7px 16px; border-radius:6px; font-size:12px; font-weight:500; background:rgba(229,169,59,0.08); transition:all 0.2s ease;">
      <span>🖼️</span> 3D Art Gallery & Curator ↗
    </a>
  `;
  DOM.stationContent.appendChild(adminQuickLinks);

  const liveDocs = docs.filter(doc => doc.data().isLive);
  const publishedDocs = docs.filter(doc => !doc.data().isLive);
  const appendSection = (heading, sectionDocs, isLive) => {
    const section = document.createElement('section');
    section.className = 'station-admin-section';
    const sectionTitle = document.createElement('h2');
    sectionTitle.textContent = heading;
    section.appendChild(sectionTitle);
    if (sectionDocs.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'station-admin-empty';
      empty.textContent = isLive ? 'No stations are live right now.' : 'No published stations.';
      section.appendChild(empty);
    } else {
      sectionDocs.forEach(doc => {
        const data = doc.data();
        const row = document.createElement('div');
        row.className = 'station-admin-row';
        const info = document.createElement('div');
        info.className = 'station-admin-row-info';
        const identity = document.createElement('strong');
        const stationName = typeof data.stationName === 'string' ? data.stationName.trim() : '';
        identity.textContent = stationName ? `${stationName} — ${data.title || 'Untitled'}` : (data.title || 'Untitled');
        const meta = document.createElement('span');
        meta.textContent = `${stationIndex(data).length} page${stationIndex(data).length === 1 ? '' : 's'} · updated ${formatStationDate(data.updatedAt)} · ${String(data.ownerUid || '').slice(0, 8)}`;
        info.append(identity, meta);
        const actions = document.createElement('div');
        actions.className = 'station-admin-actions';
        const badge = document.createElement('span');
        badge.className = 'station-card-label';
        badge.textContent = isLive ? 'ON AIR' : 'PUBLISHED';
        actions.appendChild(badge);
        if (isLive) {
          const end = document.createElement('button');
          end.textContent = 'End stream';
          end.onclick = () => db.collection('station').doc(doc.id).set({ isLive: false, liveDraft: '' }, { merge: true });
          actions.appendChild(end);
        }
        const unpublish = document.createElement('button');
        unpublish.textContent = 'Unpublish';
        unpublish.onclick = () => {
          if (confirm(`Unpublish "${data.title || 'Untitled'}" from the Station?`)) {
            deleteStationSnapshot({ id: doc.id, stationPublished: true });
          }
        };
        const view = document.createElement('a');
        view.href = `#/station/${encodeURIComponent(doc.id)}`;
        view.textContent = 'View';
        actions.append(unpublish, view);
        row.append(info, actions);
        section.appendChild(row);
      });
    }
    DOM.stationContent.appendChild(section);
  };
  appendSection('Live now', liveDocs, true);
  appendSection('Published', publishedDocs, false);

  // ── Chat moderation section ──
  const chatSection = document.createElement('section');
  chatSection.className = 'station-admin-section';
  const chatSectionTitle = document.createElement('h2');
  const msgCountText = `${chatSnapshotDocs.length} message${chatSnapshotDocs.length === 1 ? '' : 's'}`;
  chatSectionTitle.textContent = `Chat moderation — ${msgCountText}`;
  chatSection.appendChild(chatSectionTitle);

  if (chatSnapshotDocs.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'station-admin-empty';
    empty.textContent = 'No messages in chat room.';
    chatSection.appendChild(empty);
  } else {
    const toolbar = document.createElement('div');
    toolbar.className = 'station-admin-toolbar';
    toolbar.style.display = 'flex';
    toolbar.style.alignItems = 'center';
    toolbar.style.gap = '12px';
    toolbar.style.marginBottom = '14px';
    toolbar.style.flexWrap = 'wrap';

    const selectAllLabel = document.createElement('label');
    selectAllLabel.style.display = 'flex';
    selectAllLabel.style.alignItems = 'center';
    selectAllLabel.style.gap = '6px';
    selectAllLabel.style.font = '11px "Inter", sans-serif';
    selectAllLabel.style.color = 'var(--ink)';
    selectAllLabel.style.cursor = 'pointer';

    const selectAllCheckbox = document.createElement('input');
    selectAllCheckbox.type = 'checkbox';
    selectAllLabel.append(selectAllCheckbox, document.createTextNode('Select all'));

    const deleteSelectedBtn = document.createElement('button');
    deleteSelectedBtn.type = 'button';
    deleteSelectedBtn.textContent = 'Delete selected (0)';
    deleteSelectedBtn.disabled = true;
    deleteSelectedBtn.style.padding = '5px 10px';
    deleteSelectedBtn.style.border = '1px solid color-mix(in srgb, var(--ink) 20%, transparent)';
    deleteSelectedBtn.style.background = 'transparent';
    deleteSelectedBtn.style.color = 'var(--ink)';
    deleteSelectedBtn.style.cursor = 'not-allowed';
    deleteSelectedBtn.style.opacity = '0.5';
    deleteSelectedBtn.style.font = '10px "Inter", sans-serif';

    const deleteAllBtn = document.createElement('button');
    deleteAllBtn.type = 'button';
    deleteAllBtn.textContent = 'Delete all';
    deleteAllBtn.style.padding = '5px 10px';
    deleteAllBtn.style.border = '1px solid #d32f2f';
    deleteAllBtn.style.background = 'transparent';
    deleteAllBtn.style.color = '#d32f2f';
    deleteAllBtn.style.cursor = 'pointer';
    deleteAllBtn.style.font = '10px "Inter", sans-serif';
    deleteAllBtn.style.marginLeft = 'auto';

    toolbar.append(selectAllLabel, deleteSelectedBtn, deleteAllBtn);
    chatSection.appendChild(toolbar);

    const messageListContainer = document.createElement('div');
    const selectedIds = new Set();

    const updateDeleteSelectedButton = () => {
      const count = selectedIds.size;
      deleteSelectedBtn.textContent = `Delete selected (${count})`;
      deleteSelectedBtn.disabled = count === 0;
      deleteSelectedBtn.style.opacity = count === 0 ? '0.5' : '1';
      deleteSelectedBtn.style.cursor = count === 0 ? 'not-allowed' : 'pointer';
    };

    selectAllCheckbox.onchange = () => {
      const rowCheckboxes = messageListContainer.querySelectorAll('.chat-msg-checkbox');
      selectedIds.clear();
      rowCheckboxes.forEach(cb => {
        cb.checked = selectAllCheckbox.checked;
        if (cb.checked) {
          selectedIds.add(cb.dataset.id);
        }
      });
      updateDeleteSelectedButton();
    };

    chatSnapshotDocs.forEach(doc => {
      const data = doc.data();
      const row = document.createElement('div');
      row.className = 'station-admin-row';

      const leftGroup = document.createElement('div');
      leftGroup.style.display = 'flex';
      leftGroup.style.alignItems = 'center';
      leftGroup.style.gap = '12px';
      leftGroup.style.minWidth = '0';
      leftGroup.style.flex = '1';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.className = 'chat-msg-checkbox';
      checkbox.dataset.id = doc.id;
      checkbox.onchange = () => {
        if (checkbox.checked) {
          selectedIds.add(doc.id);
        } else {
          selectedIds.delete(doc.id);
          selectAllCheckbox.checked = false;
        }
        updateDeleteSelectedButton();
      };

      const info = document.createElement('div');
      info.className = 'station-admin-row-info';
      info.style.minWidth = '0';

      const senderNameStr = data.senderName || 'Someone';
      const identity = document.createElement('strong');
      identity.textContent = senderNameStr;

      const messageText = document.createElement('span');
      const textVal = typeof data.text === 'string' ? data.text.trim() : '';
      messageText.textContent = textVal;
      messageText.title = textVal; // full text in title tooltip
      messageText.style.overflow = 'hidden';
      messageText.style.textOverflow = 'ellipsis';
      messageText.style.whiteSpace = 'nowrap';
      messageText.style.maxWidth = '450px';

      const meta = document.createElement('span');
      const timeStr = formatStationDate(data.createdAt);
      meta.textContent = timeStr ? `${timeStr} · ${String(data.senderUid || '').slice(0, 8)}` : String(data.senderUid || '').slice(0, 8);

      info.append(identity, messageText, meta);
      leftGroup.append(checkbox, info);

      const actions = document.createElement('div');
      actions.className = 'station-admin-actions';

      const deleteBtn = document.createElement('button');
      deleteBtn.textContent = 'Delete';
      deleteBtn.onclick = () => {
        if (confirm(`Delete this message from ${senderNameStr}?`)) {
          doc.ref.delete().catch(err => console.warn('[Admin] Delete message error:', err));
        }
      };
      actions.appendChild(deleteBtn);

      row.append(leftGroup, actions);
      messageListContainer.appendChild(row);
    });

    chatSection.appendChild(messageListContainer);

    const executeBatchDelete = async (ids) => {
      const chunks = [];
      for (let i = 0; i < ids.length; i += 500) {
        chunks.push(ids.slice(i, i + 500));
      }
      for (const chunk of chunks) {
        const batch = db.batch();
        chunk.forEach(id => {
          batch.delete(db.collection('chatrooms').doc('main').collection('messages').doc(id));
        });
        await batch.commit().catch(err => console.warn('[Admin] Batch delete commit error:', err));
      }
    };

    deleteSelectedBtn.onclick = async () => {
      if (selectedIds.size === 0) return;
      const count = selectedIds.size;
      if (confirm(`Delete ${count} selected message${count === 1 ? '' : 's'}?`)) {
        await executeBatchDelete(Array.from(selectedIds));
        selectedIds.clear();
        selectAllCheckbox.checked = false;
        updateDeleteSelectedButton();
      }
    };

    deleteAllBtn.onclick = async () => {
      if (confirm('Warning: This will wipe the entire chat room history. Continue?')) {
        if (confirm('Are you absolutely sure? This cannot be undone.')) {
          const snapshot = await db.collection('chatrooms').doc('main').collection('messages').get().catch(() => ({ docs: [] }));
          const allIds = snapshot.docs.map(d => d.id);
          if (allIds.length > 0) {
            await executeBatchDelete(allIds);
          }
        }
      }
    };
  }

  DOM.stationContent.appendChild(chatSection);

  // ── Cloud exports section ──
  const exportsSection = document.createElement('section');
  exportsSection.className = 'station-admin-section';
  const exportsTitle = document.createElement('h2');
  exportsTitle.textContent = `Cloud exports — ${exportDocs.length} file${exportDocs.length === 1 ? '' : 's'}`;
  exportsSection.appendChild(exportsTitle);
  if (exportDocs.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'station-admin-empty';
    empty.textContent = 'No cloud exports yet. Create one from Export → Cloud Export in the writer.';
    exportsSection.appendChild(empty);
  } else {
    exportDocs.forEach(doc => {
      const data = doc.data();
      const row = document.createElement('div');
      row.className = 'station-admin-row';
      const info = document.createElement('div');
      info.className = 'station-admin-row-info';
      const identity = document.createElement('strong');
      identity.textContent = data.fileName || data.bookTitle || 'Untitled export';
      const meta = document.createElement('span');
      const sizeKb = typeof data.sizeBytes === 'number' ? `${(data.sizeBytes / 1024).toFixed(1)} KB` : 'unknown size';
      meta.textContent = `${data.bookTitle || 'Untitled'} · .${data.format || 'txt'} · ${sizeKb} · ${formatStationDate(data.createdAt)} · ${String(data.ownerUid || '').slice(0, 8)}`;
      info.append(identity, meta);
      const actions = document.createElement('div');
      actions.className = 'station-admin-actions';
      const download = document.createElement('a');
      download.href = data.downloadUrl || '#';
      download.textContent = 'Download';
      download.target = '_blank';
      download.rel = 'noopener';
      const copyLink = document.createElement('button');
      copyLink.textContent = 'Copy link';
      copyLink.onclick = () => {
        if (!data.downloadUrl) return;
        navigator.clipboard.writeText(data.downloadUrl).then(() => showToast('Download link copied!')).catch(() => showToast('Copy failed.'));
      };
      const del = document.createElement('button');
      del.textContent = 'Delete';
      del.onclick = async () => {
        if (!confirm(`Delete cloud export "${data.fileName || data.bookTitle || 'Untitled'}"? The download link will stop working.`)) return;
        try {
          if (data.storagePath && typeof firebase !== 'undefined' && firebase.storage) {
            await firebase.storage().ref().child(data.storagePath).delete();
          }
          await doc.ref.delete();
          showToast('Cloud export deleted.');
        } catch (err) {
          console.error('Cloud export delete failed:', err);
          showToast('Delete failed: ' + (err.message || 'Unknown error'));
        }
      };
      actions.append(download, copyLink, del);
      row.append(info, actions);
      exportsSection.appendChild(row);
    });
  }
  DOM.stationContent.appendChild(exportsSection);

  setupStationAdminFloatingMenu();
}

function subscribeToStationAdmin() {
  if (!db || !getAdminRoute()) return;
  if (stationAdminUnsubscribe) {
    stationAdminUnsubscribe();
    stationAdminUnsubscribe = null;
  }
  if (adminChatUnsubscribe) {
    adminChatUnsubscribe();
    adminChatUnsubscribe = null;
  }
  if (adminExportsUnsubscribe) {
    adminExportsUnsubscribe();
    adminExportsUnsubscribe = null;
  }
  if (!currentUser || !STATION_ADMIN_UIDS.includes(currentUser.uid)) {
    renderStationAdmin([], [], []);
    return;
  }
  stationAdminUnsubscribe = db.collection('station').onSnapshot(snapshot => {
    adminStationDocs = snapshot.docs;
    renderStationAdmin(adminStationDocs, adminChatDocs, adminExportsDocs);
  }, () => {
    adminStationDocs = [];
    renderStationAdmin(adminStationDocs, adminChatDocs, adminExportsDocs);
  });

  adminChatUnsubscribe = db.collection('chatrooms').doc('main').collection('messages')
    .orderBy('createdAt', 'desc')
    .limit(200)
    .onSnapshot(snapshot => {
      adminChatDocs = snapshot.docs;
      renderStationAdmin(adminStationDocs, adminChatDocs, adminExportsDocs);
    }, () => {
      adminChatDocs = [];
      renderStationAdmin(adminStationDocs, adminChatDocs, adminExportsDocs);
    });

  adminExportsUnsubscribe = db.collection('exports')
    .orderBy('createdAt', 'desc')
    .limit(50)
    .onSnapshot(snapshot => {
      adminExportsDocs = snapshot.docs;
      renderStationAdmin(adminStationDocs, adminChatDocs, adminExportsDocs);
    }, () => {
      adminExportsDocs = [];
      renderStationAdmin(adminStationDocs, adminChatDocs, adminExportsDocs);
    });
}

function subscribeToStationRoute() {
  if (!db || !DOM.stationContent) return;
  const route = getStationRoute();
  if (!route) return;
  if (stationUnsubscribe) stationUnsubscribe();
  stationRangeCache = null;
  if (route.bookId) {
    stationUnsubscribe = db.collection('station').doc(route.bookId).onSnapshot(doc => {
      renderStationDocument(doc.exists ? doc.data() : null, route.bookId);
    }, () => renderStationDocument(null, route.bookId));
  } else {
    stationUnsubscribe = db.collection('station').orderBy('isLive', 'desc').orderBy('updatedAt', 'desc').onSnapshot(snapshot => {
      renderStationHome(snapshot.docs);
    }, () => {
      stationUnsubscribe = db.collection('station').orderBy('updatedAt', 'desc').onSnapshot(snapshot => renderStationHome(snapshot.docs), () => renderStationHome([]));
    });
  }
}

function handleHashRouteChange() {
  const stationRoute = getStationRoute();
  const adminRoute = getAdminRoute();
  const chatRoute = getChatRoute();

  // ── Navigate TO chat ──
  if (chatRoute) {
    if (!writerRouteInitialized) { window.location.reload(); return; }
    exitChatPage(); // reset if already active
    initChatPage();
    return;
  }

  // ── Exit chat (navigating away) ──
  if (chatRouteActive) {
    exitChatPage();
  }

  if (stationRoute || adminRoute) {
    if (!writerRouteInitialized) {
      window.location.reload();
      return;
    }
    document.body.classList.add('station-mode');
    if (DOM.stationRoot) DOM.stationRoot.classList.remove('hidden');
    stationRouteActive = true;
    if (stationUnsubscribe) {
      stationUnsubscribe();
      stationUnsubscribe = null;
    }
    if (stationAdminUnsubscribe) {
      stationAdminUnsubscribe();
      stationAdminUnsubscribe = null;
    }
    if (adminChatUnsubscribe) {
      adminChatUnsubscribe();
      adminChatUnsubscribe = null;
    }
    if (adminRoute) subscribeToStationAdmin();
    else subscribeToStationRoute();
    return;
  }

  if (!writerRouteInitialized) {
    window.location.reload();
    return;
  }
  if (stationFloatingMenuCleanup) {
    stationFloatingMenuCleanup();
    stationFloatingMenuCleanup = null;
  }
  if (stationPageObserver) {
    stationPageObserver.disconnect();
    stationPageObserver = null;
  }
  if (stationUnsubscribe) {
    stationUnsubscribe();
    stationUnsubscribe = null;
  }
  if (stationAdminUnsubscribe) {
    stationAdminUnsubscribe();
    stationAdminUnsubscribe = null;
  }
  if (adminChatUnsubscribe) {
    adminChatUnsubscribe();
    adminChatUnsubscribe = null;
  }
  stationRouteActive = false;
  document.body.classList.remove('station-mode');
  if (DOM.stationRoot) DOM.stationRoot.classList.add('hidden');
  document.title = 'Note to Self';
  renderAll();
}

function initStationPage() {
  stationRouteActive = Boolean(getStationRoute());
  if (!stationRouteActive) return false;
  document.body.classList.add('station-mode');
  if (DOM.stationRoot) DOM.stationRoot.classList.remove('hidden');
  subscribeToStationRoute();
  window.addEventListener('hashchange', handleHashRouteChange);
  return true;
}

function initStationAdminPage() {
  stationRouteActive = true;
  document.body.classList.add('station-mode');
  if (DOM.stationRoot) DOM.stationRoot.classList.remove('hidden');
  subscribeToStationAdmin();
  window.addEventListener('hashchange', handleHashRouteChange);
  return true;
}

// ─── STORAGE ARCHITECTURE & ENGINE ──────────────────────────

const CURRENT_SCHEMA_VERSION = "1.3";
const CURRENT_SETTINGS_VERSION = "1.3";
const IDB_DATABASE_NAME = 'NoteToSelf_DB';
const IDB_STORE_DOCUMENTS = 'documents_store';

// Safe localStorage abstraction with QuotaExceededError handling
const SafeStorage = {
  isQuotaError(e) {
    return (
      e instanceof DOMException &&
      (e.code === 22 ||
        e.code === 1014 ||
        e.name === 'QuotaExceededError' ||
        e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
        (typeof e.message === 'string' && e.message.toLowerCase().includes('quota')))
    );
  },
  getItem(key, fallback = null) {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return fallback;
      const val = window.localStorage.getItem(key);
      return val !== null ? val : fallback;
    } catch (err) {
      console.warn(`[SafeStorage] Failed to read "${key}" from localStorage:`, err);
      return fallback;
    }
  },
  getJSON(key, fallback = null) {
    try {
      const raw = this.getItem(key, null);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (err) {
      console.warn(`[SafeStorage] Failed to parse JSON for "${key}":`, err);
      return fallback;
    }
  },
  setItem(key, value) {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return false;
      const str = typeof value === 'string' ? value : JSON.stringify(value);
      window.localStorage.setItem(key, str);
      return true;
    } catch (err) {
      if (this.isQuotaError(err)) {
        console.warn(`[SafeStorage] QuotaExceededError caught when writing "${key}". Large document payloads are safely stored in IndexedDB.`);
        return false;
      }
      console.warn(`[SafeStorage] Failed to write "${key}" to localStorage:`, err);
      return false;
    }
  },
  removeItem(key) {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      window.localStorage.removeItem(key);
    } catch (err) {
      console.warn(`[SafeStorage] Failed to remove "${key}" from localStorage:`, err);
    }
  },
  clear() {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      window.localStorage.clear();
    } catch (err) {
      console.warn('[SafeStorage] Failed to clear localStorage:', err);
    }
  }
};

// IndexedDB Engine for high-capacity manuscript & history storage
let idbInstancePromise = null;

function getIndexedDBInstance() {
  if (idbInstancePromise) return idbInstancePromise;
  const opening = new Promise((resolve) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      console.warn('[IndexedDB] IndexedDB is not supported in this runtime environment.');
      return resolve(null);
    }
    try {
      // Open the installed version (1 on first use), including after another
      // tab upgrades it. Pinning version 1 would make subsequent opens fail.
      const req = window.indexedDB.open(IDB_DATABASE_NAME);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(IDB_STORE_DOCUMENTS)) {
          db.createObjectStore(IDB_STORE_DOCUMENTS, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => {
        const database = req.result;
        // A blocked request can eventually succeed after its caller gave up.
        if (idbInstancePromise !== opening) return database.close();
        database.onclose = () => invalidateIDBConnection(opening);
        database.onversionchange = () => {
          invalidateIDBConnection(opening);
          database.close();
        };
        resolve(database);
      };
      req.onerror = (e) => {
        console.warn('[IndexedDB] Database open error:', req.error || e);
        resolve(null);
      };
      req.onblocked = () => {
        console.warn('[IndexedDB] Database connection blocked.');
        resolve(null);
      };
    } catch (err) {
      console.warn('[IndexedDB] Open exception:', err);
      resolve(null);
    }
  });
  idbInstancePromise = opening;
  opening.then(database => {
    if (!database) invalidateIDBConnection(opening);
  });
  return opening;
}

function invalidateIDBConnection(connection) {
  // Late close events and simultaneous callers must leave a newer open alone.
  if (idbInstancePromise === connection) idbInstancePromise = null;
}

async function idbTransaction(mode, work, retry = true) {
  const connection = getIndexedDBInstance();
  const database = await connection;
  if (!database) throw new Error('IndexedDB unavailable. Cannot record sync progress.');
  let tx;
  try {
    tx = database.transaction(IDB_STORE_DOCUMENTS, mode);
  } catch (error) {
    // Explicit close() doesn't fire onclose. Retry only failure to START the
    // transaction, never an operation that may already have written data.
    if (error.name !== 'InvalidStateError') throw error;
    invalidateIDBConnection(connection);
    database.close();
    if (retry) return idbTransaction(mode, work, false);
    throw error;
  }
  return new Promise((resolve, reject) => {
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
    try {
      const request = work(tx.objectStore(IDB_STORE_DOCUMENTS));
      tx.oncomplete = () => resolve(request?.result);
    } catch (error) {
      // A synchronous error during the second checkpoint put must also
      // roll back the first put.
      tx.abort();
      reject(error);
    }
  });
}

async function idbGet(key, fallback = null) {
  try {
    const record = await idbTransaction('readonly', store => store.get(key));
    return record?.value === undefined ? fallback : record.value;
  } catch (err) {
    console.warn(`[IndexedDB] idbGet failed for "${key}":`, err);
    return fallback;
  }
}

async function idbSet(key, value, extra = {}) {
  try {
    await idbTransaction('readwrite', store => store.put({
      key, value, updatedAt: Date.now(), schemaVersion: CURRENT_SCHEMA_VERSION, ...extra
    }));
    return true;
  } catch (err) {
    console.warn(`[IndexedDB] idbSet failed for "${key}":`, err);
    return false;
  }
}

async function idbRemove(key) {
  try {
    await idbTransaction('readwrite', store => store.delete(key));
    return true;
  } catch (err) {
    console.warn(`[IndexedDB] idbRemove failed for "${key}":`, err);
    return false;
  }
}

// ─── CANONICAL SCHEMA DEFINITIONS & STEP-BY-STEP MIGRATION PIPELINES ───

/**
 * Step 1: Migration from v0 / unversioned to v1.0 (Basic Book & Page Normalization)
 * - Guarantees book ID, normalized title, timestamps, and non-empty pages array
 */
function migrateBookToV10(book, idx = 0) {
  if (!book || typeof book !== 'object') {
    return {
      id: 'book_' + Date.now() + '_' + idx,
      title: 'Untitled Note',
      pages: [{
        id: 'page_' + Date.now() + '_' + idx,
        number: 1,
        description: '',
        chunks: [],
        locked: false,
        createdAt: Date.now(),
        updatedAt: Date.now()
      }],
      createdAt: Date.now(),
      updatedAt: Date.now(),
      version: '1.0',
      schemaVersion: '1.0'
    };
  }

  const b = { ...book };
  if (!b.id) b.id = 'book_' + Date.now() + '_' + idx;
  if (b.title === 'My First Book') b.title = 'first note';
  if (!b.title || !b.title.trim()) b.title = `Book ${idx + 1}`;
  if (!b.createdAt) b.createdAt = Date.now();
  if (!b.updatedAt) b.updatedAt = Date.now();
  if (!Array.isArray(b.pages) || b.pages.length === 0) {
    b.pages = [{
      id: 'page_' + Date.now() + '_' + idx,
      number: 1,
      description: '',
      chunks: [],
      locked: false,
      createdAt: Date.now(),
      updatedAt: Date.now()
    }];
  }
  b.version = b.version || '1.0';
  b.schemaVersion = b.schemaVersion || '1.0';
  return b;
}

/**
 * Step 2: Migration from v1.0 to v1.1 (Structured Chunks, Locks, and Word Targets)
 * - Converts raw string chunks into structured chunk objects { id, text, timestamp }
 * - Guarantees page locks, descriptions, target word counts, and page timestamps
 */
function migrateBookToV11(book) {
  const b = { ...book };
  b.pages = (b.pages || []).map((page, pIdx) => {
    if (!page || typeof page !== 'object') {
      return {
        id: 'page_' + Date.now() + '_' + pIdx,
        number: pIdx + 1,
        description: '',
        chunks: [],
        locked: false,
        targetWordCount: 300,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        version: '1.1',
        schemaVersion: '1.1'
      };
    }
    const p = { ...page };
    if (!p.id) p.id = 'page_' + Date.now() + '_' + pIdx;
    if (typeof p.number !== 'number') p.number = pIdx + 1;
    if (typeof p.description !== 'string') p.description = '';
    if (typeof p.locked !== 'boolean') p.locked = false;
    if (typeof p.targetWordCount !== 'number') p.targetWordCount = 300;
    if (!p.createdAt) p.createdAt = Date.now();
    if (!p.updatedAt) p.updatedAt = Date.now();

    // Migrate chunks: supports legacy raw strings, objects, or partial objects
    if (!Array.isArray(p.chunks)) {
      p.chunks = [];
    } else {
      p.chunks = p.chunks.map((chunk, cIdx) => {
        if (chunk === null || chunk === undefined) return null;
        if (typeof chunk === 'string') {
          return {
            id: 'chk_' + Date.now() + '_' + pIdx + '_' + cIdx,
            text: chunk,
            timestamp: Date.now()
          };
        }
        if (typeof chunk === 'object') {
          return {
            id: chunk.id || ('chk_' + Date.now() + '_' + pIdx + '_' + cIdx),
            text: typeof chunk.text === 'string' ? chunk.text : '',
            timestamp: typeof chunk.timestamp === 'number' ? chunk.timestamp : Date.now()
          };
        }
        return null;
      }).filter(Boolean);
    }
    p.version = '1.1';
    p.schemaVersion = '1.1';
    return p;
  });

  b.version = '1.1';
  b.schemaVersion = '1.1';
  return b;
}

/**
 * Step 3: Migration from v1.1 to v1.2 (Document Tags, Folder Classification, & Metadata)
 * - Adds tags: string[]
 * - Adds folderId / category hierarchy metadata
 * - Adds starred, archived status flags
 * - Adds synopsis / summary field and lastAccessedAt timestamp
 * - Stamps canonical version: "1.2" and schemaVersion: "1.2"
 */
function migrateBookToV12(book) {
  const b = { ...book };
  if (!Array.isArray(b.tags)) b.tags = [];
  if (typeof b.folderId !== 'string' && b.folderId !== null) b.folderId = null;
  if (typeof b.category !== 'string') b.category = '';
  if (typeof b.starred !== 'boolean') b.starred = false;
  if (typeof b.archived !== 'boolean') b.archived = false;
  if (typeof b.synopsis !== 'string') b.synopsis = '';
  if (!b.lastAccessedAt) b.lastAccessedAt = Date.now();

  // Migrate page level fields to v1.2
  if (Array.isArray(b.pages)) {
    b.pages = b.pages.map(p => ({
      ...p,
      tags: Array.isArray(p.tags) ? p.tags : [],
      version: CURRENT_SCHEMA_VERSION,
      schemaVersion: CURRENT_SCHEMA_VERSION
    }));
  }

  b.version = CURRENT_SCHEMA_VERSION;
  b.schemaVersion = CURRENT_SCHEMA_VERSION;
  return b;
}

function migrateBookToV13(book) {
  const b = { ...book };
  if (typeof b.wordTarget !== 'number' || b.wordTarget < 1) b.wordTarget = 80000;
  if (typeof b.bestWpm !== 'number' || b.bestWpm < 0) b.bestWpm = 0;
  b.version = CURRENT_SCHEMA_VERSION;
  b.schemaVersion = CURRENT_SCHEMA_VERSION;
  return b;
}

/**
 * Runs the full sequential migration pipeline on a single book
 */
function migrateSingleBook(rawBook, idx = 0) {
  let book = migrateBookToV10(rawBook, idx);
  book = migrateBookToV11(book);
  book = migrateBookToV12(book);
  book = migrateBookToV13(book);
  return book;
}

/**
 * Validates and runs sequential migrations on an array of books
 */
function migrateBooksSchema(books) {
  if (!Array.isArray(books)) return { books: [], modified: false };
  let modified = false;

  const migrated = books.map((rawBook, idx) => {
    const rawVersion = rawBook ? (rawBook.schemaVersion || rawBook.version) : null;
    const isUpToDate = rawVersion === CURRENT_SCHEMA_VERSION &&
      Array.isArray(rawBook.tags) &&
      rawBook.folderId !== undefined &&
      Array.isArray(rawBook.pages) &&
      typeof rawBook.wordTarget === 'number' &&
      typeof rawBook.bestWpm === 'number' &&
      rawBook.pages.every(p => p.version === CURRENT_SCHEMA_VERSION && Array.isArray(p.chunks));

    if (!isUpToDate) {
      modified = true;
    }
    return migrateSingleBook(rawBook, idx);
  });

  return { books: migrated, modified };
}

/**
 * Step-by-step Settings Schema Migration (v1.0 -> v1.1 -> v1.2)
 * Handles custom typography (fontSize, lineHeight, letterSpacing),
 * commit keys, sound settings, typewriter physics, and schema version flags.
 */
function migrateSettingsSchema(savedSettings) {
  const currentDefaults = {
    maxChars: 200,
    wordsPerPage: 300,
    theme: 'cream',
    font: 'courier',
    fontSize: 18,
    lineHeight: 1.8,
    letterSpacing: '0.02em',
    commitKey: 'ctrl-enter',
    soundEnabled: false,
    volume: 50,
    showTimestamps: false,
    prevPageGhost: false,
    showFinishProjection: false,
    showGhostRace: false,
    typewriterAnim: false,
    replaySpeed: 1,
    autoAddSpace: false,
    offlineMode: false,
    focusMode: false,
    focusModeHintShown: false,
    activeTagFilter: null,
    activeFolderFilter: null,
    settingsVersion: 2,
    version: CURRENT_SETTINGS_VERSION,
    schemaVersion: CURRENT_SCHEMA_VERSION
  };

  if (!savedSettings || typeof savedSettings !== 'object') {
    return { ...currentDefaults };
  }

  const merged = { ...currentDefaults, ...savedSettings };

  // v1.0 -> v1.1: Ensure typewriterAnim default is false
  if (!merged.settingsVersion || merged.settingsVersion < 2) {
    merged.typewriterAnim = false;
    merged.settingsVersion = 2;
  }

  // v1.1 -> v1.2: Validate typography bounds & constraints
  merged.fontSize = Math.min(36, Math.max(12, parseInt(merged.fontSize, 10) || 18));
  merged.lineHeight = Math.min(3.0, Math.max(1.0, parseFloat(merged.lineHeight) || 1.8));
  merged.replaySpeed = Math.min(10, Math.max(1, parseInt(merged.replaySpeed, 10) || 1));
  merged.maxChars = Math.min(2000, Math.max(20, parseInt(merged.maxChars, 10) || 200));
  merged.wordsPerPage = Math.min(2000, Math.max(50, parseInt(merged.wordsPerPage, 10) || 300));
  merged.version = CURRENT_SETTINGS_VERSION;
  merged.schemaVersion = CURRENT_SCHEMA_VERSION;
  return merged;
}

/**
 * Migrates Safety Archive payloads
 */
function migrateSafetyArchiveSchema(rawArchive) {
  if (!Array.isArray(rawArchive)) return [];
  return rawArchive.map(item => {
    if (!item || typeof item !== 'object') return null;
    let migratedData = item.data;
    if (item.data && item.data.books) {
      const { books } = migrateBooksSchema(item.data.books);
      migratedData = {
        ...item.data,
        books,
        version: CURRENT_SCHEMA_VERSION,
        schemaVersion: CURRENT_SCHEMA_VERSION
      };
    }
    return {
      id: item.id || ('safety_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5)),
      type: item.type || 'single_book',
      reason: item.reason || 'Safety Backup',
      date: item.date || new Date().toLocaleString(),
      isoDate: item.isoDate || new Date().toISOString(),
      title: item.title || 'Untitled Archive',
      stats: item.stats || { words: 0, pages: 0 },
      filename: item.filename || 'Safety_Backup.json',
      data: migratedData || {},
      version: CURRENT_SCHEMA_VERSION,
      schemaVersion: CURRENT_SCHEMA_VERSION
    };
  }).filter(Boolean);
}

/**
 * Universal Payload Migration Runner
 * Safely migrates any imported or synced payload before it is scanned, previewed, or bound to the DOM.
 */
function migratePayloadToLatest(payload) {
  if (!payload || typeof payload !== 'object') return null;

  const result = { ...payload };
  if (Array.isArray(result.books)) {
    const { books } = migrateBooksSchema(result.books);
    result.books = books;
  }
  if (result.book && typeof result.book === 'object') {
    result.book = migrateSingleBook(result.book);
  }
  if (result.settings && typeof result.settings === 'object') {
    result.settings = migrateSettingsSchema(result.settings);
  }
  result.version = CURRENT_SCHEMA_VERSION;
  result.schemaVersion = CURRENT_SCHEMA_VERSION;
  return result;
}

// In-memory safety archive cache
let memorySafetyArchive = [];

// ─── STORAGE LIFECYCLE (LOAD & SAVE) ─────────────────────────

function loadStorage() {
  // 1. Synchronously load settings from SafeStorage for instant UI configuration
  const savedSettings = SafeStorage.getJSON(getStorageKey('typewriter_settings')) ||
    (activeStorageNamespace === 'signed-out' ? SafeStorage.getJSON('typewriter_settings') : null);
  state.settings = migrateSettingsSchema(savedSettings);

  // 2. Synchronous fallback: check if books exist in memory/legacy storage for immediate rendering
  const legacyBooks = SafeStorage.getJSON(getStorageKey('typewriter_books')) ||
    (activeStorageNamespace === 'signed-out' ? SafeStorage.getJSON('typewriter_books') : null);
  if (legacyBooks && Array.isArray(legacyBooks) && legacyBooks.length > 0) {
    const { books } = migrateBooksSchema(legacyBooks);
    state.books = books;
  }

  // 3. Fallback active IDs from SafeStorage
  state.activeBookId = SafeStorage.getItem(getStorageKey('typewriter_active_book_id'), state.books[0]?.id || null);
  const currentBook = getActiveBook();
  if (currentBook && currentBook.pages && currentBook.pages.length > 0) {
    const savedPageId = SafeStorage.getItem(getStorageKey('typewriter_current_page_id'));
    if (savedPageId && currentBook.pages.some(p => p.id === savedPageId)) {
      state.currentPageId = savedPageId;
    } else {
      state.currentPageId = currentBook.pages[currentBook.pages.length - 1].id;
    }
  }

  // 4. Synchronous safety archive fallback
  const legacyArchive = SafeStorage.getJSON('typewriter_safety_archive');
  if (legacyArchive && Array.isArray(legacyArchive)) {
    memorySafetyArchive = migrateSafetyArchiveSchema(legacyArchive);
  }

  if (!state.books || state.books.length === 0) {
    createNewBook("first note", false, false);
  }

  // 5. Asynchronously hydrate from IndexedDB & migrate legacy localStorage to IndexedDB
  storageHydration = hydrateAndMigrateFromIndexedDB();
}

async function hydrateAndMigrateFromIndexedDB() {
  const namespace = activeStorageNamespace;
  try {
    const [idbBooks, idbArchive] = await Promise.all([
      idbGet(getStorageKey('typewriter_books'), null),
      idbGet('typewriter_safety_archive', null)
    ]);

    let shouldRerender = false;

    // A. Handle document books from IndexedDB
    if (namespace !== activeStorageNamespace) return;
    if (idbBooks && Array.isArray(idbBooks) && idbBooks.length > 0) {
      const { books, modified } = namespace.startsWith('user:')
        ? { books: idbBooks.map(libraryBook), modified: false }
        : migrateBooksSchema(idbBooks);
      state.books = books;
      if (modified) {
        idbSet(getStorageKey('typewriter_books'), state.books);
      }
      shouldRerender = true;
    } else if (state.books && state.books.length > 0) {
      // First-time migration: store active books in IndexedDB and free localStorage quota
      await idbSet(getStorageKey('typewriter_books'), state.books);
      if (activeStorageNamespace === 'signed-out') SafeStorage.removeItem('typewriter_books');
    }

    // Ensure valid activeBookId and currentPageId after IndexedDB load
    if (namespace === activeStorageNamespace && state.books && state.books.length > 0) {
      state.activeBookId = SafeStorage.getItem(getStorageKey('typewriter_active_book_id'), state.activeBookId);
      state.currentPageId = SafeStorage.getItem(getStorageKey('typewriter_current_page_id'), state.currentPageId);
      if (!state.activeBookId || !state.books.some(b => b.id === state.activeBookId)) {
        state.activeBookId = state.books[0].id;
        shouldRerender = true;
      }
      const activeBook = getActiveBook();
      if (activeBook && activeBook.pages && activeBook.pages.length > 0) {
        if (!state.currentPageId || !activeBook.pages.some(p => p.id === state.currentPageId)) {
          state.currentPageId = activeBook.pages[activeBook.pages.length - 1].id;
          shouldRerender = true;
        }
      }
    }

    // B. Handle Safety Archive from IndexedDB
    if (namespace !== activeStorageNamespace) return;
    if (idbArchive && Array.isArray(idbArchive) && idbArchive.length > 0) {
      memorySafetyArchive = migrateSafetyArchiveSchema(idbArchive);
      updateSafetyArchiveBadge();
    } else if (memorySafetyArchive && memorySafetyArchive.length > 0) {
      // Migrate legacy safety archive to IndexedDB and remove from localStorage
      await idbSet('typewriter_safety_archive', memorySafetyArchive);
      SafeStorage.removeItem('typewriter_safety_archive');
      updateSafetyArchiveBadge();
    }

    if (shouldRerender) {
      renderAll();
    }
  } catch (err) {
    console.warn("[StorageEngine] Error hydrating from IndexedDB:", err);
  }
}

let idbSaveTimer = null;
let idbSavePending = false;

function scheduleIndexedDBSave() {
  idbSavePending = true;
  if (idbSaveTimer) return;

  idbSaveTimer = setTimeout(async () => {
    idbSaveTimer = null;
    if (!idbSavePending) return;
    idbSavePending = false;
    try {
      await idbSet(getStorageKey('typewriter_books'), state.books);
    } catch (err) {
      console.warn("[StorageEngine] Debounced IndexedDB write failed:", err);
    }
  }, 350); // 350ms debounce groups rapid commits smoothly without UI freeze
}

function flushIndexedDBSaveSync() {
  if (idbSaveTimer) {
    clearTimeout(idbSaveTimer);
    idbSaveTimer = null;
  }
  idbSavePending = false;
  return idbSet(getStorageKey('typewriter_books'), state.books);
}

function switchStorageNamespace(namespace) {
  if (idbSavePending && activeStorageNamespace.startsWith('user:')) flushIndexedDBSaveSync();
  firestoreUnsubscribe?.();
  firestoreUnsubscribe = null;
  if (idbSaveTimer) {
    clearTimeout(idbSaveTimer);
    idbSaveTimer = null;
  }
  if (firestoreSyncTimeout) {
    clearTimeout(firestoreSyncTimeout);
    firestoreSyncTimeout = null;
  }
  if (stationPushTimeout) {
    clearTimeout(stationPushTimeout);
    stationPushTimeout = null;
  }
  if (stationDraftTimeout) {
    clearTimeout(stationDraftTimeout);
    stationDraftTimeout = null;
  }
  idbSavePending = false;
  activeStorageNamespace = namespace;
  state.books = [];
  state.activeBookId = null;
  state.currentPageId = null;
  state.buffer = '';
  if (namespace === 'signed-out') loadStorage();
  else storageHydration = hydrateAndMigrateFromIndexedDB();
  renderAll();
}

function saveStorage(syncCloud = true, immediateDisk = false, userIntentReset = false) {
  try {
    state.settings.settingsVersion = CURRENT_SETTINGS_VERSION;
    state.settings.schemaVersion = CURRENT_SCHEMA_VERSION;

    // Save lightweight UI settings and active pointers to SafeStorage immediately
    SafeStorage.setItem('typewriter_settings', state.settings);
    if (state.activeBookId) {
      SafeStorage.setItem(getStorageKey('typewriter_active_book_id'), state.activeBookId);
    }
    if (state.currentPageId) {
      SafeStorage.setItem(getStorageKey('typewriter_current_page_id'), state.currentPageId);
    }

    // Persist full manuscript document tree to IndexedDB
    if (immediateDisk || (firestoreSession && (!navigator.onLine || state.settings.offlineMode))) {
      flushIndexedDBSaveSync();
    } else {
      scheduleIndexedDBSave();
    }
  } catch (e) {
    console.warn("[StorageEngine] Save storage exception:", e);
  }

  if (syncCloud && currentUser) {
    syncToFirestore(userIntentReset);
  }

  const stationBook = getActiveBook();
  if (syncCloud && stationBook && stationBook.stationPublished && stationBook.stationLive) {
    scheduleStationPush(stationBook, {
      liveDraft: stationBook.stationLive && DOM.draftInput ? DOM.draftInput.value : ''
    }, 1200);
  }
}

// ─── BACKUP & RESTORE / SAFETY ARCHIVE ──────────────────────

function triggerFileDownload(filename, textContent, mimeType = 'application/json') {
  try {
    const blob = (textContent instanceof Blob) ? textContent : new Blob([textContent], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (e) {
    console.error("File download error:", e);
  }
}

function calculateBookStats(book) {
  let words = 0;
  if (book && book.pages) {
    book.pages.forEach(p => {
      words += getPageWordCount(p);
    });
  }
  return { words, pages: (book && book.pages) ? book.pages.length : 0 };
}

function getSafetyArchive() {
  return memorySafetyArchive;
}

function saveSafetyArchive(archive) {
  memorySafetyArchive = Array.isArray(archive) ? migrateSafetyArchiveSchema(archive) : [];
  updateSafetyArchiveBadge();
  idbSet('typewriter_safety_archive', memorySafetyArchive);
}

function updateSafetyArchiveBadge() {
  const archive = getSafetyArchive();
  if (DOM.safetyArchiveBadge) {
    DOM.safetyArchiveBadge.textContent = archive.length;
  }
}

function createSafetyBackupForBook(book, reason = 'Deleted Book') {
  if (!book) return;

  const stats = calculateBookStats(book);
  const now = new Date();
  const dateIso = now.toISOString();
  const dateFormatted = now.toLocaleDateString() + ' ' + now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const cleanTitle = (book.title || 'Untitled').replace(/[^a-z0-9]/gi, '_');
  const fileDate = dateIso.slice(0, 10);
  const filename = `Typewriter_Backup_DELETED_${cleanTitle}_${fileDate}.json`;

  const migratedBook = migrateSingleBook(book);
  const backupPayload = {
    version: CURRENT_SCHEMA_VERSION,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    type: 'safety_backup_single_book',
    reason: reason,
    backupDate: dateIso,
    bookTitle: book.title,
    stats: stats,
    books: [JSON.parse(JSON.stringify(migratedBook))],
    settings: { ...state.settings }
  };

  const jsonStr = JSON.stringify(backupPayload, null, 2);

  // 1. Automatically download local backup file
  triggerFileDownload(filename, jsonStr, 'application/json');

  // 2. Add to localStorage safety archive
  const archive = getSafetyArchive();
  const archiveItem = {
    id: 'safety_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
    type: 'single_book',
    reason: reason,
    date: dateFormatted,
    isoDate: dateIso,
    title: book.title,
    stats: stats,
    filename: filename,
    data: backupPayload,
    version: CURRENT_SCHEMA_VERSION,
    schemaVersion: CURRENT_SCHEMA_VERSION
  };
  archive.unshift(archiveItem);
  if (archive.length > 10) archive.pop();
  saveSafetyArchive(archive);

  // 3. Upload to Google Drive if authorized
  if (googleAccessToken) {
    uploadToGoogleDrive({
      name: filename,
      content: jsonStr,
      mimeType: 'application/json',
      isDoc: false
    }).then(res => {
      console.log("Safety backup saved to Google Drive:", res.name);
    }).catch(err => {
      console.warn("Drive safety backup error:", err);
    });
  }

  backupIfVerified([migratedBook], 'single_book', reason);
}

function createSafetyBackupForReset(books, settings, reason = 'Full Studio Reset') {
  if (!books || books.length === 0) return;

  let totalWords = 0;
  let totalPages = 0;
  books.forEach(b => {
    const s = calculateBookStats(b);
    totalWords += s.words;
    totalPages += s.pages;
  });

  const now = new Date();
  const dateIso = now.toISOString();
  const dateFormatted = now.toLocaleDateString() + ' ' + now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const fileDate = dateIso.slice(0, 10);
  const filename = `Typewriter_Backup_FULL_RESET_${books.length}_BOOKS_${fileDate}.json`;

  const { books: migratedBooks } = migrateBooksSchema(books);
  const migratedSettings = migrateSettingsSchema(settings);

  const backupPayload = {
    version: CURRENT_SCHEMA_VERSION,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    type: 'safety_backup_full_reset',
    reason: reason,
    backupDate: dateIso,
    totalBooks: migratedBooks.length,
    stats: { words: totalWords, pages: totalPages, books: migratedBooks.length },
    books: JSON.parse(JSON.stringify(migratedBooks)),
    settings: { ...migratedSettings }
  };

  const jsonStr = JSON.stringify(backupPayload, null, 2);

  // 1. Automatically download complete safety backup file
  triggerFileDownload(filename, jsonStr, 'application/json');

  // 2. Add to localStorage safety archive
  const archive = getSafetyArchive();
  const archiveItem = {
    id: 'safety_reset_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
    type: 'full_reset',
    reason: reason,
    date: dateFormatted,
    isoDate: dateIso,
    title: `All Manuscripts (${migratedBooks.length} Books)`,
    stats: { words: totalWords, pages: totalPages, books: migratedBooks.length },
    filename: filename,
    data: backupPayload,
    version: CURRENT_SCHEMA_VERSION,
    schemaVersion: CURRENT_SCHEMA_VERSION
  };
  archive.unshift(archiveItem);
  if (archive.length > 10) archive.pop();
  saveSafetyArchive(archive);

  // 3. Upload to Google Drive if authorized
  if (googleAccessToken) {
    uploadToGoogleDrive({
      name: filename,
      content: jsonStr,
      mimeType: 'application/json',
      isDoc: false
    }).catch(err => console.warn("Drive reset safety backup error:", err));
  }

  backupIfVerified(migratedBooks, 'full_reset', reason);
}

function writeCloudBackup(user, books, type, reason) {
  return CloudStore.backup(db, user, books, {
    type, reason, settings: { ...state.settings }, version: CURRENT_SCHEMA_VERSION,
    schemaVersion: CURRENT_SCHEMA_VERSION
  });
}

function backupIfVerified(books, type, reason) {
  if (!firestoreSession?.ready || firestoreSession.future || state.settings.offlineMode || !navigator.onLine) return;
  writeCloudBackup(firestoreSession.ref, books, type, reason)
    .catch(error => console.warn('[CloudBackup] Safety backup failed', error));
}

async function checkAndPerformDailyCloudBackup() {
  const session = firestoreSession;
  if (!session?.ready || session.future || session.backingUp || isLocalEmptyOrDefault()) return;
  const key = getStorageKey('typewriter_last_cloud_backup_time');
  if (Date.now() - Number(SafeStorage.getItem(key, 0)) < 86400000) return;
  session.backingUp = true;
  try {
    checkCloud(session);
    await writeCloudBackup(session.ref, state.books, 'auto_daily', 'Automatic daily backup');
    SafeStorage.setItem(key, String(Date.now()));
  } catch (error) {
    console.warn('[CloudBackup] Daily backup failed', error);
  } finally {
    session.backingUp = false;
  }
}

async function fetchAndRenderCloudSafetyBackups() {
  const cloudListEl = DOM.cloudArchiveFilesList;
  const cloudEmptyEl = DOM.cloudArchiveEmptyMessage;
  if (!cloudListEl || !cloudEmptyEl) return;

  if (!db || !currentUser || isAnonymousUser() || requiresEmailVerification()) {
    cloudEmptyEl.classList.remove('hidden');
    cloudListEl.classList.add('hidden');
    cloudListEl.innerHTML = '';
    return;
  }

  try {
    const backups = await CloudStore.listBackups(db.collection('users').doc(currentUser.uid));
    if (!backups.length) {
      cloudEmptyEl.classList.remove('hidden');
      cloudListEl.classList.add('hidden');
      cloudListEl.innerHTML = '';
      return;
    }

    cloudEmptyEl.classList.add('hidden');
    cloudListEl.classList.remove('hidden');
    cloudListEl.innerHTML = '';

    backups.slice(0, 10).forEach(docSnap => {
      const data = docSnap.data();
      const docId = docSnap.id;
      const books = data.books || (data.book ? [data.book] : []);
      let words = data.stats?.words || 0;
      let pages = data.stats?.pages || 0;
      if (!words && books.length > 0) {
        books.forEach(b => {
          const s = calculateBookStats(b);
          words += s.words;
          pages += s.pages;
        });
      }
      const dateObj = data.clientTimestamp ? new Date(data.clientTimestamp) : (data.backupDate ? new Date(data.backupDate) : new Date());
      const dateFormatted = isNaN(dateObj.getTime()) ? 'Recent' : dateObj.toLocaleDateString() + ' ' + dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const reason = data.reason || 'Automatic daily backup';
      const booksCount = data.totalBooks ?? books.length;
      const subtext = `${dateFormatted} • ${reason} • ${booksCount} book${booksCount === 1 ? '' : 's'} • ${words.toLocaleString()} words`;

      const li = document.createElement('li');
      li.className = 'drive-file-item';
      li.innerHTML = `
        <div class="drive-file-main">
          <span class="drive-file-icon">☁️</span>
          <div class="drive-file-details">
            <span class="drive-file-name" title="${reason}">Cloud Backup (${booksCount} Books)</span>
            <span class="drive-file-subtext">${subtext}</span>
          </div>
        </div>
        <div class="drive-file-actions">
          <button class="drive-pill-btn btn-inspect-cloud" data-id="${docId}" title="Inspect & Restore Cloud Backup" style="background:#1b3d22; border-color:#2a7238; color:#7ee896;">
            📂 Inspect & Restore
          </button>
        </div>
      `;

      li.querySelector('.btn-inspect-cloud').onclick = async () => {
        try {
          const payload = await CloudStore.restore(docSnap);
          openBackupInspectModal(payload, `Cloud Backup (${dateFormatted})`, true);
        } catch (error) {
          showToast('Could not restore backup. ' + error.message);
        }
      };

      cloudListEl.appendChild(li);
    });
  } catch (err) {
    console.warn("[CloudBackups] Could not fetch cloud safety backups:", err);
    cloudEmptyEl.classList.remove('hidden');
    cloudListEl.classList.add('hidden');
  }
}

function openSafetyArchiveModal() {
  if (DOM.safetyArchiveModal) {
    DOM.safetyArchiveModal.classList.remove('hidden');
    renderSafetyArchiveList();
  }
}

function closeSafetyArchiveModal() {
  if (DOM.safetyArchiveModal) {
    DOM.safetyArchiveModal.classList.add('hidden');
  }
}

async function fetchAndRenderStationBackups() {
  const listEl = DOM.stationArchiveFilesList;
  const emptyEl = DOM.stationArchiveEmptyMessage;
  if (!listEl || !emptyEl) return;

  if (!db || !currentUser || isAnonymousUser() || requiresEmailVerification()) {
    emptyEl.classList.remove('hidden');
    listEl.classList.add('hidden');
    listEl.innerHTML = '';
    return;
  }

  try {
    const snapshot = await db.collection('station').where('ownerUid', '==', currentUser.uid).get();
    if (snapshot.empty) {
      emptyEl.classList.remove('hidden');
      listEl.classList.add('hidden');
      listEl.innerHTML = '';
      return;
    }

    emptyEl.classList.add('hidden');
    listEl.classList.remove('hidden');
    listEl.innerHTML = '';

    snapshot.docs.forEach(docSnap => {
      const data = docSnap.data();
      const bookId = docSnap.id;
      const title = data.title || 'Untitled Manuscript';
      const stationName = data.stationName || '';
      const pages = stationIndex(data);
      const isLive = data.isLive === true;
      let totalWords = data.wordCount || 0;
      pages.forEach(p => {
        if (Array.isArray(p.chunks)) {
          p.chunks.forEach(c => {
            if (c.text) totalWords += c.text.trim().split(/\s+/).filter(Boolean).length;
          });
        }
      });
      const updatedAt = data.updatedAt || data.createdAt || Date.now();
      const dateObj = typeof updatedAt === 'number' ? new Date(updatedAt) : (updatedAt.toDate ? updatedAt.toDate() : new Date());
      const dateFormatted = isNaN(dateObj.getTime()) ? 'Recent' : dateObj.toLocaleDateString() + ' ' + dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

      const li = document.createElement('li');
      li.className = 'drive-file-item';
      li.innerHTML = `
        <div class="drive-file-main">
          <span class="drive-file-icon">📡</span>
          <div class="drive-file-details">
            <span class="drive-file-name" title="${escapeHtml(title)}">${escapeHtml(title)} ${stationName ? `(${escapeHtml(stationName)})` : ''}</span>
            <span class="drive-file-subtext">${dateFormatted} • ${pages.length} page${pages.length === 1 ? '' : 's'} • ${totalWords.toLocaleString()} words ${isLive ? '• <span style="color:#7ee896">● LIVE</span>' : ''}</span>
          </div>
        </div>
        <div class="drive-file-actions">
          <button class="drive-pill-btn btn-restore-station" data-id="${bookId}" title="Restore this book from Station" style="background:#1b3d22; border-color:#2a7238; color:#7ee896;">
            📥 Restore
          </button>
        </div>
      `;

      li.querySelector('.btn-restore-station').onclick = async () => {
        try {
          const session = firestoreSession;
          if (!session?.ready) throw new Error('Wait for the private library to finish loading.');
          checkCloud(session);
          // The archive list may have been open while another writer updated
          // Station. Only merge a complete, stable snapshot of our publication.
          const snapshot = await docSnap.ref.get(CloudStore.server);
          const publication = snapshot.data();
          if (publication?.ownerUid !== session.uid) throw new Error('Publication unavailable.');
          const pages = [];
          for (let i = 0; i < stationIndex(publication).length; i += STATION_RANGE) {
            pages.push(...await readStationRange(bookId, publication, i));
          }
          const keys = pages.map(p => publication.pageIndex ? p.pageId : p.number);
          if (new Set(keys).size !== pages.length || pages.some(p => !Array.isArray(p.chunks)) ||
              (publication.pageIndex && (publication.pageCount !== pages.length ||
                !snapshot.isEqual(await docSnap.ref.get(CloudStore.server))))) {
            throw new Error('Station changed or is incomplete. Please retry.');
          }
          checkCloud(session);
          if (!session.ready) throw new Error('Private library changed. Please retry.');
          await restoreBookFromStation(bookId, { ...publication, pages });
        } catch (error) {
          showToast('Could not restore Station. ' + error.message);
        }
      };

      listEl.appendChild(li);
    });
  } catch (err) {
    console.warn("[StationRestore] Could not fetch station docs:", err);
    emptyEl.classList.remove('hidden');
    listEl.classList.add('hidden');
  }
}

async function restoreBookFromStation(bookId, stationData) {
  const title = stationData.title || 'Restored Station Book';
  const stationName = stationData.stationName || '';
  const rawPages = stationData.pages || [];

  const rebuiltPages = rawPages.map((sp, idx) => ({
    id: sp.pageId || 'page_' + (sp.number || (idx + 1)) + '_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
    number: sp.number || (idx + 1),
    description: '',
    tags: [],
    chunks: Array.isArray(sp.chunks) ? sp.chunks.map(c => ({
      id: 'chunk_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
      text: getChunkText(c),
      timestamp: c.timestamp ?? null
    })) : [],
    locked: true,
    targetWordCount: 300,
    version: CURRENT_SCHEMA_VERSION,
    schemaVersion: CURRENT_SCHEMA_VERSION
  }));

  const rebuiltBook = libraryBook({
    id: bookId,
    title: title,
    stationName: stationName,
    synopsis: '',
    tags: [],
    folderId: null,
    category: '',
    starred: false,
    archived: false,
    wordTarget: 80000,
    bestWpm: 0,
    stationPublished: true,
    stationLive: stationData.isLive === true,
    pages: rebuiltPages,
    createdAt: stationData.createdAt || Date.now(),
    updatedAt: Date.now(),
    lastAccessedAt: Date.now(),
    version: CURRENT_SCHEMA_VERSION,
    schemaVersion: CURRENT_SCHEMA_VERSION
  });

  const existingIndex = state.books.findIndex(b => b.id === bookId);
  if (existingIndex !== -1) {
    const action = await showInAppRestoreChoice(rebuiltBook.title);
    if (!action) return;
    if (action === 'replace') {
      state.books[existingIndex] = rebuiltBook;
    } else if (action === 'merge') {
      const existingBook = state.books[existingIndex];
      const byId = CloudStore.byId(existingBook.pages);
      const byNumber = new Map(existingBook.pages.map(p => [p.number, p]));
      rebuiltBook.pages.forEach((newP, index) => {
        const found = rawPages[index].pageId ? byId.get(newP.id) : byNumber.get(newP.number);
        if (!found) {
          existingBook.pages.push(newP);
        } else {
          const missing = missingStationChunks(found, newP);
          if (missing.length) {
            found.chunks.push(...missing);
            found.updatedAt = Date.now();
          }
        }
      });
      existingBook.pages.sort((a, b) => a.number - b.number);
      existingBook.pages.forEach((page, i) => { page.number = i + 1; });
      existingBook.updatedAt = Date.now();
    } else {
      return;
    }
  } else {
    state.books.push(rebuiltBook);
  }

  state.activeBookId = rebuiltBook.id;
  state.currentPageId = getActiveBook().pages.at(-1)?.id || null;
  PageWordCountCache.invalidate();

  // Save and sync privately without initiating a studio reset or a live push.
  saveStorage(false, true);
  syncToFirestore();
  closeSafetyArchiveModal();
  renderAll();
  showToast(`Successfully restored "${rebuiltBook.title}" from Station stream!`);
  playCarriageReturnBell();
}

function renderSafetyArchiveList() {
  const archive = getSafetyArchive();
  updateSafetyArchiveBadge();

  if (DOM.archiveStatusSummary) {
    DOM.archiveStatusSummary.textContent = `${archive.length} local safety backup${archive.length === 1 ? '' : 's'} stored`;
  }

  // Fetch and render cloud backups and station backups as well
  fetchAndRenderCloudSafetyBackups();
  fetchAndRenderStationBackups();

  if (!DOM.archiveFilesList || !DOM.archiveEmptyMessage) return;

  if (archive.length === 0) {
    DOM.archiveEmptyMessage.classList.remove('hidden');
    DOM.archiveFilesList.classList.add('hidden');
    DOM.archiveFilesList.innerHTML = '';
    return;
  }

  DOM.archiveEmptyMessage.classList.add('hidden');
  DOM.archiveFilesList.classList.remove('hidden');
  DOM.archiveFilesList.innerHTML = '';

  archive.forEach(item => {
    const li = document.createElement('li');
    li.className = 'drive-file-item';

    const isReset = item.type === 'full_reset';
    const iconEmoji = isReset ? '📚' : '📖';
    const wordsCount = item.stats?.words ?? 0;
    const pagesCount = item.stats?.pages ?? 0;
    const subtext = `${item.date} • ${item.reason} • ${wordsCount} words • ${pagesCount} pages`;

    li.innerHTML = `
      <div class="drive-file-main">
        <span class="drive-file-icon">${iconEmoji}</span>
        <div class="drive-file-details">
          <span class="drive-file-name" title="${item.title}">${item.title}</span>
          <span class="drive-file-subtext">${subtext}</span>
        </div>
      </div>
      <div class="drive-file-actions">
        <button class="drive-pill-btn btn-restore-archive" data-id="${item.id}" title="Restore into Studio" style="background:#1b3d22; border-color:#2a7238; color:#7ee896;">
          📥 Restore
        </button>
        <button class="drive-pill-btn btn-download-archive" data-id="${item.id}" title="Download JSON Backup">
          💾 Download
        </button>
        <button class="drive-pill-btn btn-delete-archive" data-id="${item.id}" title="Delete this safety copy permanently" style="color:#ff6b6b; border-color:rgba(255,107,107,0.3);">
          🗑️
        </button>
      </div>
    `;

    li.querySelector('.btn-restore-archive').onclick = () => restoreSafetyArchiveItem(item.id);
    li.querySelector('.btn-download-archive').onclick = () => downloadSafetyArchiveItem(item.id);
    li.querySelector('.btn-delete-archive').onclick = () => deleteSafetyArchiveItem(item.id);

    DOM.archiveFilesList.appendChild(li);
  });
}

function restoreSafetyArchiveItem(id) {
  const archive = getSafetyArchive();
  const item = archive.find(x => x.id === id);
  if (!item || !item.data) {
    showToast("Unable to restore: backup data not found.");
    return;
  }

  const migratedData = migratePayloadToLatest(item.data) || item.data;

  if (item.type === 'single_book' && migratedData.books && migratedData.books.length > 0) {
    const bookToRestore = JSON.parse(JSON.stringify(migratedData.books[0]));
    // Check if book with this ID already exists, generate fresh ID if so
    const existingIndex = state.books.findIndex(b => b.id === bookToRestore.id);
    if (existingIndex !== -1) {
      bookToRestore.id = 'book_' + Date.now();
      bookToRestore.title = bookToRestore.title + ' (Restored)';
    }

    state.books.push(bookToRestore);
    state.activeBookId = bookToRestore.id;
    const lastPage = bookToRestore.pages && bookToRestore.pages.length > 0
      ? bookToRestore.pages[bookToRestore.pages.length - 1]
      : null;
    state.currentPageId = lastPage ? lastPage.id : null;

    saveStorage();
    renderAll();
    closeSafetyArchiveModal();
    closeOverlay();
    showToast(`Restored "${bookToRestore.title}" to active books!`);
    playCarriageReturnBell();
  } else if (item.type === 'full_reset' && migratedData.books && migratedData.books.length > 0) {
    if (confirm(`Restore all ${migratedData.books.length} books from this snapshot? (This will add them to your studio)`)) {
      migratedData.books.forEach(b => {
        const copy = JSON.parse(JSON.stringify(b));
        copy.id = 'book_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4);
        state.books.push(copy);
      });
      state.activeBookId = state.books[state.books.length - 1].id;
      const lastBook = state.books[state.books.length - 1];
      const lastPage = (lastBook && lastBook.pages && lastBook.pages.length > 0) ? lastBook.pages[lastBook.pages.length - 1] : null;
      state.currentPageId = lastPage ? lastPage.id : null;

      saveStorage();
      renderAll();
      closeSafetyArchiveModal();
      closeOverlay();
      showToast(`Restored ${migratedData.books.length} manuscripts from snapshot!`);
      playCarriageReturnBell();
    }
  }
}

function downloadSafetyArchiveItem(id) {
  const archive = getSafetyArchive();
  const item = archive.find(x => x.id === id);
  if (!item || !item.data) return;

  const jsonStr = JSON.stringify(item.data, null, 2);
  triggerFileDownload(item.filename || `Typewriter_Backup_${id}.json`, jsonStr, 'application/json');
  showToast(`Downloaded safety backup: ${item.title}`);
}

function deleteSafetyArchiveItem(id) {
  let archive = getSafetyArchive();
  const item = archive.find(x => x.id === id);
  if (!item) return;

  if (confirm(`Permanently delete this local safety backup for "${item.title}"?`)) {
    archive = archive.filter(x => x.id !== id);
    saveSafetyArchive(archive);
    renderSafetyArchiveList();
    showToast("Safety backup copy deleted.");
  }
}

function clearSafetyArchive() {
  const archive = getSafetyArchive();
  if (archive.length === 0) {
    showToast("Safety archive is already empty.");
    return;
  }

  if (confirm(`Permanently remove all ${archive.length} automatic safety backups from your local storage?`)) {
    saveSafetyArchive([]);
    renderSafetyArchiveList();
    showToast("Safety archive cleared.");
  }
}

function exportBackupFile() {
  const { books: migratedBooks } = migrateBooksSchema(state.books);
  const migratedSettings = migrateSettingsSchema(state.settings);

  const backupData = JSON.stringify({
    version: CURRENT_SCHEMA_VERSION,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    exportDate: new Date().toISOString(),
    sessionType: 'full_session_instance',
    books: migratedBooks,
    settings: migratedSettings
  }, null, 2);

  const filename = `typewriter_full_session_${new Date().toISOString().slice(0, 10)}.json`;
  triggerFileDownload(filename, backupData, 'application/json');
  showToast("Saved full session/instance backup file!");
}

// Pending Backup Inspection State
let pendingBackupPayload = null;
let pendingBackupSourceLabel = '';

function scanBackupPayload(payload) {
  if (!payload || !payload.books || !Array.isArray(payload.books) || payload.books.length === 0) {
    return null;
  }

  let totalWords = 0;
  let totalPages = 0;
  const bookSummaries = [];

  payload.books.forEach(b => {
    let bookWords = 0;
    const pages = b.pages || [];
    pages.forEach(p => {
      bookWords += getPageWordCount(p);
    });
    totalWords += bookWords;
    totalPages += pages.length;
    bookSummaries.push({
      id: b.id,
      title: b.title || 'Untitled Book',
      pagesCount: pages.length,
      wordsCount: bookWords
    });
  });

  return {
    raw: payload,
    date: payload.exportDate || payload.backupDate || null,
    booksCount: payload.books.length,
    totalPages: totalPages,
    totalWords: totalWords,
    bookSummaries: bookSummaries
  };
}

function openBackupInspectModal(rawPayload, sourceLabel = 'Local File', cloud = false) {
  // Always migrate incoming backup payload to current schema before inspecting or restoring
  const payload = migratePayloadToLatest(rawPayload);
  if (cloud) payload.books = rawPayload.books.map(libraryBook);
  const scan = scanBackupPayload(payload);
  if (!scan) {
    alert("Invalid backup file: The selected file does not contain a valid Note to Self book library.");
    return;
  }

  pendingBackupPayload = payload;
  pendingBackupSourceLabel = sourceLabel;

  if (DOM.backupInspectModal) {
    DOM.backupInspectModal.classList.remove('hidden');

    if (DOM.backupInspectSource) {
      DOM.backupInspectSource.textContent = sourceLabel;
    }

    if (DOM.backupInspectDate) {
      if (scan.date) {
        try {
          const d = new Date(scan.date);
          DOM.backupInspectDate.textContent = isNaN(d.getTime()) ? 'Unknown' : d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        } catch (e) {
          DOM.backupInspectDate.textContent = 'Unknown';
        }
      } else {
        DOM.backupInspectDate.textContent = 'Unspecified';
      }
    }

    if (DOM.backupInspectBooks) DOM.backupInspectBooks.textContent = scan.booksCount;
    if (DOM.backupInspectPages) DOM.backupInspectPages.textContent = scan.totalPages;
    if (DOM.backupInspectWords) DOM.backupInspectWords.textContent = scan.totalWords.toLocaleString();

    if (DOM.backupInspectBooksList) {
      DOM.backupInspectBooksList.innerHTML = '';
      scan.bookSummaries.forEach((b, idx) => {
        const li = document.createElement('li');
        li.className = 'backup-inspect-book-item';
        li.innerHTML = `
          <div class="backup-inspect-book-main">
            <span style="font-size:14px; opacity:0.8;">📖</span>
            <span class="backup-inspect-book-title" title="${b.title}">${idx + 1}. ${b.title}</span>
          </div>
          <span class="backup-inspect-book-meta">${b.pagesCount} pgs • ${b.wordsCount.toLocaleString()} wds</span>
        `;
        DOM.backupInspectBooksList.appendChild(li);
      });
    }
  }
}

function closeBackupInspectModal() {
  if (DOM.backupInspectModal) {
    DOM.backupInspectModal.classList.add('hidden');
  }
  pendingBackupPayload = null;
  if (DOM.fileInputRestore) {
    DOM.fileInputRestore.value = '';
  }
}

function executeBackupRestore(replaceMode = true) {
  if (!pendingBackupPayload || !pendingBackupPayload.books || pendingBackupPayload.books.length === 0) {
    showToast("No valid backup loaded to restore.");
    closeBackupInspectModal();
    return;
  }

  // 1. Safety Archive of current active workspace before any modification
  if (state.books && state.books.length > 0) {
    createSafetyBackupForReset(state.books, state.settings, `Automatic Backup Before Restoring (${pendingBackupSourceLabel || 'Backup File'})`);
  }

  const incomingBooks = pendingBackupPayload.books;

  if (replaceMode) {
    // Replace current workspace with the backup
    state.books = incomingBooks;
    if (pendingBackupPayload.settings) {
      state.settings = { ...state.settings, ...pendingBackupPayload.settings };
      applyTheme();
      applyFont();
      applySettingsUI();
    }
    state.activeBookId = state.books[0].id;
    const lastBook = state.books[0];
    const lastPage = (lastBook.pages && lastBook.pages.length > 0)
      ? lastBook.pages[lastBook.pages.length - 1]
      : null;
    state.currentPageId = lastPage ? lastPage.id : null;

    saveStorage();
    renderAll();
    closeBackupInspectModal();
    closeOverlay();
    showToast(`Restored full session (${state.books.length} books) from backup! Previous session preserved in Safety Archive.`);
    playCarriageReturnBell();
  } else {
    // Append / merge books into current session
    let addedCount = 0;
    incomingBooks.forEach(b => {
      const copy = JSON.parse(JSON.stringify(b));
      // Give fresh ID if clash or to preserve individuality
      const exists = state.books.some(curr => curr.id === copy.id);
      if (exists) {
        copy.id = 'book_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4);
        copy.title = copy.title + ' (Imported)';
      }
      state.books.push(copy);
      addedCount++;
    });

    state.activeBookId = state.books[state.books.length - 1].id;
    const activeBook = state.books[state.books.length - 1];
    const lastPage = (activeBook.pages && activeBook.pages.length > 0)
      ? activeBook.pages[activeBook.pages.length - 1]
      : null;
    state.currentPageId = lastPage ? lastPage.id : null;

    saveStorage();
    renderAll();
    closeBackupInspectModal();
    closeOverlay();
    showToast(`Appended ${addedCount} book${addedCount === 1 ? '' : 's'} to your current session!`);
    playCarriageReturnBell();
  }

  // Restoring is explicit user intent: bypass empty-push guard via userIntentReset, then push restored books to cloud
  if (db && currentUser && !isAnonymousUser()) {
    executeFirestoreSync(true /* userIntentReset */).catch(err => {
      console.warn("[Restore] Cloud sync after restore failed:", err);
    });
  }
}

function importBackupFile(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const importedData = JSON.parse(e.target.result);
      if (importedData && importedData.books && importedData.books.length > 0) {
        openBackupInspectModal(importedData, file.name || 'Local File');
      } else {
        alert("Invalid backup file: The selected file does not contain a recognized Note to Self full session/instance backup.");
        if (DOM.fileInputRestore) DOM.fileInputRestore.value = '';
      }
    } catch (err) {
      alert("Could not read backup file. Please ensure it is a valid JSON full session backup from Note to Self.");
      if (DOM.fileInputRestore) DOM.fileInputRestore.value = '';
    }
  };
  reader.readAsText(file);
}

// ─── SINGLE BOOK / MANUSCRIPT IMPORT & EXPORT ───────────────

let pendingImportMultiBooks = null;

function parseManuscriptFile(rawText, filename) {
  const isJsonExt = /\.json$/i.test(filename);
  const trimmed = (rawText || '').trim();

  // 1. Try JSON parsing if file is .json or begins with JSON object/array markers
  if (isJsonExt || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const data = JSON.parse(trimmed);

      // Case A: Single manuscript export format { type: 'single_manuscript', book: { ... } }
      if (data && data.type === 'single_manuscript' && data.book) {
        return { type: 'single', book: migrateSingleBook(data.book) };
      }
      // Case B: Safety backup single book { type: 'safety_backup_single_book', books: [ ... ] }
      if (data && data.type === 'safety_backup_single_book' && Array.isArray(data.books) && data.books.length > 0) {
        return { type: 'single', book: migrateSingleBook(data.books[0]) };
      }
      // Case C: Object having book property
      if (data && data.book && (data.book.title || data.book.pages)) {
        return { type: 'single', book: migrateSingleBook(data.book) };
      }
      // Case D: Direct Book object { id, title, pages }
      if (data && (Array.isArray(data.pages) || (data.title && (data.chunks || Array.isArray(data.pages))))) {
        return { type: 'single', book: migrateSingleBook(data) };
      }
      // Case E: Session backup with array of books
      if (data && Array.isArray(data.books) && data.books.length > 0) {
        const { books } = migrateBooksSchema(data.books);
        if (books.length === 1) {
          return { type: 'single', book: books[0] };
        } else {
          return { type: 'multiple', books: books, filename: filename };
        }
      }
      // Case F: Array of book objects directly
      if (Array.isArray(data) && data.length > 0 && data[0] && (data[0].title || data[0].pages)) {
        const { books } = migrateBooksSchema(data);
        if (books.length === 1) {
          return { type: 'single', book: books[0] };
        } else {
          return { type: 'multiple', books: books, filename: filename };
        }
      }
      // Case G: Simple note/document object { title, content / text }
      if (data && (data.title || data.content || data.text)) {
        return {
          type: 'single',
          book: migrateSingleBook({
            title: data.title || filename.replace(/\.json$/i, ''),
            pages: [{ number: 1, text: data.content || data.text || '', chunks: [] }]
          })
        };
      }
    } catch (jsonErr) {
      if (isJsonExt) {
        throw new Error("Could not parse JSON manuscript file. Ensure the file contains valid JSON.");
      }
    }
  }

  // 2. Plain Text (.txt) or Markdown (.md) Parsing
  let title = filename.replace(/\.(txt|md|text|markdown)$/i, '').replace(/[_-]/g, ' ').trim();
  let text = trimmed;

  // Extract top-level Markdown title (# Title)
  const titleMatch = text.match(/^#\s+(.+)$/m);
  if (titleMatch) {
    title = titleMatch[1].trim();
    text = text.replace(/^#\s+.+$/m, '').trim();
  }

  // Detect explicit page divider lines:
  // e.g. "--- PAGE 1 (Title) ---", "## Page 1 (Title)", "=== PAGE 1 ===", or FormFeed "\f"
  const pageSepRegex = /(?:^|\n)(?:---+\s*PAGE\s+\d+(?:\s*\((.*?)\))?\s*---+|##+\s*Page\s+\d+(?:\s*\((.*?)\))?|===+\s*PAGE\s+\d+\s*===+|\f)/gi;
  const hasPageMarkers = pageSepRegex.test(text);
  pageSepRegex.lastIndex = 0;

  const pages = [];

  if (hasPageMarkers) {
    const parts = [];
    let match;
    let lastIndex = 0;
    let prevDesc = '';

    while ((match = pageSepRegex.exec(text)) !== null) {
      const matchIndex = match.index;
      if (matchIndex > lastIndex || lastIndex === 0) {
        const chunk = text.slice(lastIndex, matchIndex).trim();
        if (chunk.length > 0) {
          parts.push({ desc: prevDesc, content: chunk });
        }
      }
      prevDesc = (match[1] || match[2] || '').trim();
      lastIndex = pageSepRegex.lastIndex;
    }
    const finalChunk = text.slice(lastIndex).trim();
    if (finalChunk.length > 0) {
      parts.push({ desc: prevDesc, content: finalChunk });
    }

    if (parts.length > 0) {
      parts.forEach((p, idx) => {
        const paragraphs = p.content.split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
        const chunks = paragraphs.map(pGraph => ({ text: pGraph }));
        pages.push({
          number: idx + 1,
          description: p.desc || '',
          chunks: chunks.length > 0 ? chunks : [{ text: p.content }]
        });
      });
    }
  }

  // If no explicit page markers, split text into pages naturally by paragraph & word count
  if (pages.length === 0) {
    const paragraphs = text.split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
    const targetWordsPerPage = (state && state.settings && state.settings.wordsPerPage) || 300;

    let currentPageChunks = [];
    let currentWordCount = 0;

    paragraphs.forEach((pGraph) => {
      const wordsInP = pGraph.split(/\s+/).filter(Boolean).length;
      if (currentWordCount + wordsInP > targetWordsPerPage && currentPageChunks.length > 0) {
        pages.push({
          number: pages.length + 1,
          description: '',
          chunks: currentPageChunks
        });
        currentPageChunks = [];
        currentWordCount = 0;
      }
      currentPageChunks.push({ text: pGraph });
      currentWordCount += wordsInP;
    });

    if (currentPageChunks.length > 0 || pages.length === 0) {
      pages.push({
        number: pages.length + 1,
        description: '',
        chunks: currentPageChunks.length > 0 ? currentPageChunks : [{ text: '' }]
      });
    }
  }

  return {
    type: 'single',
    book: {
      title: title || 'Imported Manuscript',
      pages: pages
    }
  };
}

function addSingleManuscriptToSession(rawBook, sourceName = '') {
  if (!rawBook) return;

  const migrated = migrateSingleBook(rawBook);

  // 1. Sanitize title
  let title = (migrated.title || sourceName || `Manuscript ${state.books.length + 1}`).trim();
  if (state.books.some(b => b.title.toLowerCase() === title.toLowerCase())) {
    title = `${title} (Imported)`;
  }
  migrated.title = title;
  migrated.id = 'book_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4);

  // 2. Append to session without altering existing books
  state.books.push(migrated);
  state.activeBookId = migrated.id;
  state.currentPageId = migrated.pages && migrated.pages.length > 0 ? migrated.pages[0].id : null;

  saveStorage();
  renderAll();

  let totalWords = 0;
  migrated.pages.forEach(pg => {
    totalWords += getPageWordCount(pg);
  });

  showToast(`Added manuscript "${migrated.title}" (${migrated.pages.length} pg${migrated.pages.length === 1 ? '' : 's'}, ${totalWords.toLocaleString()} wds) to session!`);
  playCarriageReturnBell();
}

function xmlEscape(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function parseEpubFile(arrayBuffer, filename) {
  if (typeof JSZip === 'undefined') {
    throw new Error("JSZip library is not loaded.");
  }

  const zip = await JSZip.loadAsync(arrayBuffer);

  // 1. Locate package document (.opf) via META-INF/container.xml
  let opfPath = null;
  const containerEntry = zip.file("META-INF/container.xml") || zip.file("meta-inf/container.xml");
  const parser = new DOMParser();

  if (containerEntry) {
    try {
      const containerText = await containerEntry.async("text");
      const containerDoc = parser.parseFromString(containerText, "application/xml");
      const rootfileEl = containerDoc.querySelector("rootfile");
      if (rootfileEl) {
        opfPath = rootfileEl.getAttribute("full-path");
      }
    } catch (e) {
      console.warn("Could not parse META-INF/container.xml:", e);
    }
  }

  // Fallback: search zip entries for any .opf file
  if (!opfPath) {
    const allFiles = Object.keys(zip.files);
    opfPath = allFiles.find(f => /\.opf$/i.test(f));
  }

  if (!opfPath || !zip.file(opfPath)) {
    throw new Error("Could not find package document (.opf) inside EPUB archive.");
  }

  const opfText = await zip.file(opfPath).async("text");
  const opfDoc = parser.parseFromString(opfText, "application/xml");
  const opfDir = opfPath.includes('/') ? opfPath.substring(0, opfPath.lastIndexOf('/') + 1) : '';

  function resolveZipPath(base, rel) {
    if (!rel) return '';
    rel = decodeURIComponent(rel.split('#')[0]);
    if (rel.startsWith('/')) return rel.slice(1);
    const stack = base ? base.split('/').filter(Boolean) : [];
    const parts = rel.split('/');
    for (const p of parts) {
      if (p === '.' || !p) continue;
      if (p === '..') {
        if (stack.length > 0) stack.pop();
      } else {
        stack.push(p);
      }
    }
    return stack.join('/');
  }

  // 2. Extract title
  let title = '';
  const dcTitle = opfDoc.getElementsByTagName('dc:title')[0] || opfDoc.getElementsByTagName('title')[0];
  if (dcTitle && dcTitle.textContent) {
    title = dcTitle.textContent.trim();
  }
  if (!title) {
    title = filename.replace(/\.epub$/i, '').replace(/[_-]/g, ' ').trim() || 'Imported EPUB';
  }

  // 3. Manifest item map
  const manifest = new Map();
  const items = opfDoc.getElementsByTagName('item');
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const id = it.getAttribute('id');
    const href = it.getAttribute('href');
    const mediaType = (it.getAttribute('media-type') || '').toLowerCase();
    if (id && href) {
      manifest.set(id, {
        path: resolveZipPath(opfDir, href),
        mediaType: mediaType
      });
    }
  }

  // 4. Reading order via spine
  const itemrefs = opfDoc.getElementsByTagName('itemref');
  const chapterPaths = [];
  for (let i = 0; i < itemrefs.length; i++) {
    const idref = itemrefs[i].getAttribute('idref');
    const mItem = manifest.get(idref);
    if (mItem) {
      if (mItem.mediaType.includes('html') || mItem.mediaType.includes('xml') || /\.(xhtml|html|htm)$/i.test(mItem.path)) {
        chapterPaths.push(mItem.path);
      }
    }
  }

  if (chapterPaths.length === 0) {
    manifest.forEach(mItem => {
      if (mItem.mediaType.includes('html') || /\.(xhtml|html|htm)$/i.test(mItem.path)) {
        chapterPaths.push(mItem.path);
      }
    });
  }

  if (chapterPaths.length === 0) {
    throw new Error("No readable XHTML or HTML chapters found in the EPUB file.");
  }

  // 5. Parse chapters into typewriter pages
  const pages = [];
  const targetWordsPerPage = (state && state.settings && state.settings.wordsPerPage) || 300;

  for (let cIdx = 0; cIdx < chapterPaths.length; cIdx++) {
    const cPath = chapterPaths[cIdx];
    const cEntry = zip.file(cPath);
    if (!cEntry) continue;

    const cText = await cEntry.async("text");
    const cDoc = parser.parseFromString(cText, "text/html");

    // Clean out non-content elements
    const unwanted = cDoc.querySelectorAll('script, style, link, meta, head');
    unwanted.forEach(el => el.remove());

    // Extract chapter title or header
    let chapterTitle = '';
    const hEl = cDoc.querySelector('h1, h2, h3');
    if (hEl && hEl.textContent.trim()) {
      chapterTitle = hEl.textContent.trim().replace(/\s+/g, ' ');
    } else {
      const docTitle = cDoc.querySelector('title');
      if (docTitle && docTitle.textContent.trim()) {
        chapterTitle = docTitle.textContent.trim().replace(/\s+/g, ' ');
      }
    }

    // Extract paragraphs and content blocks
    const contentEls = Array.from(cDoc.body ? cDoc.body.querySelectorAll('p, blockquote, li, pre, h1, h2, h3, h4, h5, h6') : []);
    let paragraphs = [];

    if (contentEls.length > 0) {
      contentEls.forEach(el => {
        const t = el.textContent.trim().replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        if (t.length > 0) {
          paragraphs.push(t);
        }
      });
    } else if (cDoc.body && cDoc.body.textContent.trim()) {
      paragraphs = cDoc.body.textContent.split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
    }

    if (paragraphs.length === 0) {
      continue; // Skip empty sections (covers/placeholders)
    }

    // If chapter is large, split into pages according to word count
    const totalWordsInChapter = paragraphs.reduce((acc, p) => acc + p.split(/\s+/).filter(Boolean).length, 0);

    if (totalWordsInChapter > targetWordsPerPage * 2 && paragraphs.length > 3) {
      let currentChunks = [];
      let currentWordCount = 0;
      let partIdx = 1;

      paragraphs.forEach((pText) => {
        const pWords = pText.split(/\s+/).filter(Boolean).length;
        if (currentWordCount + pWords > targetWordsPerPage && currentChunks.length > 0) {
          pages.push({
            number: pages.length + 1,
            description: chapterTitle ? `${chapterTitle} (Part ${partIdx})` : '',
            chunks: currentChunks
          });
          currentChunks = [];
          currentWordCount = 0;
          partIdx++;
        }
        currentChunks.push({ text: pText });
        currentWordCount += pWords;
      });

      if (currentChunks.length > 0) {
        pages.push({
          number: pages.length + 1,
          description: chapterTitle ? (partIdx > 1 ? `${chapterTitle} (Part ${partIdx})` : chapterTitle) : '',
          chunks: currentChunks
        });
      }
    } else {
      pages.push({
        number: pages.length + 1,
        description: chapterTitle,
        chunks: paragraphs.map(pText => ({ text: pText }))
      });
    }
  }

  if (pages.length === 0) {
    pages.push({
      number: 1,
      description: '',
      chunks: [{ text: '' }]
    });
  }

  return {
    title: title,
    pages: pages
  };
}

function updateOfflineModeUI() {
  const isOffline = Boolean(state.settings && state.settings.offlineMode);
  const authBlock = document.querySelector('.auth-center-block');
  const stationControls = document.querySelector('.station-controls');
  const offlineIndicator = DOM.offlineModeIndicator || document.getElementById('offline-mode-indicator');
  const offlineBadge = document.getElementById('offline-badge');

  if (authBlock) authBlock.classList.toggle('hidden', isOffline);
  if (stationControls) stationControls.classList.toggle('hidden', isOffline);

  document.querySelectorAll('.panel-section-label').forEach(lbl => {
    if (lbl.textContent.includes('Station Broadcast')) {
      lbl.classList.toggle('hidden', isOffline);
    }
  });

  if (offlineIndicator) {
    offlineIndicator.classList.toggle('hidden', !isOffline);
  }
  if (offlineBadge) {
    offlineBadge.classList.toggle('visible', isOffline);
    const spanText = offlineBadge.querySelector('span:last-child');
    if (spanText) {
      spanText.textContent = isOffline ? "Offline mode — writing stays on this device." : "Offline — Local storage active";
    }
  }
  if (DOM.settingOfflineMode) {
    DOM.settingOfflineMode.checked = isOffline;
  }
}

function saveActiveBookJSON() {
  const book = getActiveBook();
  if (!book) {
    showToast("No active book to save.");
    return;
  }
  const payload = {
    version: CURRENT_SCHEMA_VERSION,
    exportDate: new Date().toISOString(),
    book: book
  };
  const jsonStr = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json' });
  const cleanTitle = (book.title || 'book').replace(/[^a-z0-9]/gi, '_').toLowerCase();
  const filename = `${cleanTitle}_backup.json`;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  showToast(`Saved "${book.title}" to device as JSON backup.`);
  playCarriageReturnBell();
}

async function exportBookDOCX() {
  const book = getActiveBook();
  if (!book) {
    showToast("No active book to export.");
    return;
  }
  if (!window.docx) {
    showToast("Word engine is initializing, please try again in a moment.");
    return;
  }

  if (DOM.exportModal) DOM.exportModal.classList.add('hidden');
  if (DOM.saveDeviceModal) DOM.saveDeviceModal.classList.add('hidden');

  try {
    const { Document, Packer, Paragraph, TextRun, HeadingLevel } = window.docx;
    const paragraphs = [];

    paragraphs.push(new Paragraph({
      text: book.title || 'Untitled Manuscript',
      heading: HeadingLevel.TITLE
    }));

    if (book.synopsis) {
      paragraphs.push(new Paragraph({
        text: `Synopsis: ${book.synopsis}`,
        italics: true
      }));
    }

    paragraphs.push(new Paragraph({ text: "" }));

    if (book.pages && book.pages.length > 0) {
      book.pages.forEach((page, pIdx) => {
        paragraphs.push(new Paragraph({
          text: `Page ${page.number || (pIdx + 1)}${page.description ? ` — ${page.description}` : ''}`,
          heading: HeadingLevel.HEADING_2
        }));

        if (page.chunks && page.chunks.length > 0) {
          page.chunks.forEach(chunk => {
            const text = (typeof getChunkText === 'function') ? getChunkText(chunk) : (chunk.text || '');
            if (text) {
              paragraphs.push(new Paragraph({
                text: text
              }));
            }
          });
        }
        paragraphs.push(new Paragraph({ text: "" }));
      });
    }

    const doc = new Document({
      sections: [{
        properties: {},
        children: paragraphs
      }]
    });

    const blob = await Packer.toBlob(doc);
    const cleanTitle = (book.title || 'manuscript').replace(/[^a-z0-9]/gi, '_').toLowerCase();
    const filename = `${cleanTitle}_${new Date().toISOString().slice(0, 10)}.docx`;

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    showToast(`Exported "${book.title}" as Word document (.docx)`);
    playCarriageReturnBell();
  } catch (err) {
    console.error("[DOCX Export] Error:", err);
    showToast("Failed to export Word document.");
  }
}

async function importDOCXFile(file) {
  if (!window.mammoth) {
    showToast("Word document parser is initializing, please try again in a moment.");
    return;
  }

  try {
    const arrayBuffer = await file.arrayBuffer();
    const result = await window.mammoth.extractRawText({ arrayBuffer: arrayBuffer });
    const text = result.value || '';

    if (!text.trim()) {
      showToast("The Word document is empty.");
      return;
    }

    const rawParagraphs = text.split(/\r?\n\r?\n/).map(p => p.trim()).filter(Boolean);
    const bookTitle = file.name.replace(/\.[^/.]+$/, "") || "Imported Word Document";

    const newBook = {
      id: 'book_' + Date.now(),
      title: bookTitle,
      synopsis: '',
      tags: [],
      folderId: null,
      category: '',
      starred: false,
      archived: false,
      wordTarget: 80000,
      bestWpm: 0,
      pages: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
      lastAccessedAt: Date.now(),
      version: CURRENT_SCHEMA_VERSION,
      schemaVersion: CURRENT_SCHEMA_VERSION
    };

    let currentPage = {
      id: 'page_1_' + Date.now(),
      number: 1,
      description: '',
      tags: [],
      chunks: [],
      locked: false,
      targetWordCount: (state.settings && state.settings.wordsPerPage) || 300,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      version: CURRENT_SCHEMA_VERSION,
      schemaVersion: CURRENT_SCHEMA_VERSION
    };
    newBook.pages.push(currentPage);

    let currentWordCount = 0;
    const wordsPerPage = (state.settings && state.settings.wordsPerPage) || 300;

    rawParagraphs.forEach((para, idx) => {
      const words = para.split(/\s+/).filter(Boolean);
      const paraWordCount = words.length;

      if (currentWordCount > 0 && (currentWordCount + paraWordCount > wordsPerPage)) {
        currentPage = {
          id: 'page_' + (newBook.pages.length + 1) + '_' + Date.now() + '_' + idx,
          number: newBook.pages.length + 1,
          description: '',
          tags: [],
          chunks: [],
          locked: false,
          targetWordCount: wordsPerPage,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          version: CURRENT_SCHEMA_VERSION,
          schemaVersion: CURRENT_SCHEMA_VERSION
        };
        newBook.pages.push(currentPage);
        currentWordCount = 0;
      }

      currentPage.chunks.push({
        id: 'chunk_' + Date.now() + '_' + idx,
        text: para,
        timestamp: new Date().toISOString()
      });
      currentWordCount += paraWordCount;
    });

    state.books.push(newBook);
    state.activeBookId = newBook.id;
    state.currentPageId = newBook.pages[0].id;

    saveStorage(true);
    renderAll();
    showToast(`Imported Word document as "${newBook.title}" (${newBook.pages.length} pages)`);
    playCarriageReturnBell();
  } catch (err) {
    console.error("[DOCX Import] Error:", err);
    showToast("Failed to parse Word document (.docx).");
  }
}

async function exportManuscriptEPUB() {
  const book = getActiveBook();
  if (!book) {
    showToast("No active manuscript to export.");
    return;
  }

  if (typeof JSZip === 'undefined') {
    showToast("EPUB generator is initializing, please try again in a moment.");
    return;
  }

  if (DOM.exportModal) DOM.exportModal.classList.add('hidden');
  if (DOM.saveDeviceModal) DOM.saveDeviceModal.classList.add('hidden');

  ExportProgress.show(`Exporting EPUB: "${book.title || 'Manuscript'}"`, "📚");

  try {
    const zip = new JSZip();

    // 1. mimetype MUST be uncompressed first entry in archive
    zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
    await yieldToMain();

    // 2. META-INF/container.xml
    const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;
    zip.file('META-INF/container.xml', containerXml);

    // 3. OEBPS/style.css
    const styleCss = `@charset "utf-8";
body {
  font-family: "Courier Prime", "Courier New", Courier, monospace, serif;
  margin: 5% 8%;
  line-height: 1.7;
  color: #1a1a1a;
  background-color: #faf9f5;
}
.title-page {
  text-align: center;
  margin-top: 25%;
}
h1.book-title {
  font-size: 2.2em;
  letter-spacing: 0.05em;
  font-weight: 700;
  text-transform: uppercase;
  margin-bottom: 0.4em;
}
p.book-subtitle {
  font-size: 1em;
  letter-spacing: 0.15em;
  text-transform: uppercase;
  color: #666;
  margin-bottom: 2em;
}
.meta-stats {
  font-size: 0.9em;
  color: #888;
  margin-top: 3em;
}
.chapter-container {
  page-break-before: always;
  margin-top: 2em;
}
h2.chapter-title {
  font-size: 1.4em;
  letter-spacing: 0.05em;
  font-weight: 700;
  border-bottom: 1px solid #ddd;
  padding-bottom: 0.4em;
  margin-bottom: 0.4em;
}
p.chapter-desc {
  font-size: 0.95em;
  font-style: italic;
  color: #555;
  margin-bottom: 1.8em;
}
p.manuscript-para {
  margin-top: 0;
  margin-bottom: 1.2em;
  text-align: justify;
  text-indent: 1.5em;
}
p.manuscript-para.first {
  text-indent: 0;
}`;
    zip.file('OEBPS/style.css', styleCss);

    let totalWords = 0;
    const pages = Array.isArray(book.pages) ? book.pages : [];
    pages.forEach(p => {
      totalWords += getPageWordCount(p);
    });

    const bookUuid = 'urn:uuid:' + (book.id || 'book_' + Date.now()).replace(/[^a-zA-Z0-9-]/g, '-');
    const bookTitle = book.title || 'Untitled Manuscript';
    const nowIso = new Date().toISOString();

    // 4. Title Page
    const titlePageXhtml = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en">
<head>
  <meta charset="utf-8"/>
  <title>${xmlEscape(bookTitle)}</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <div class="title-page">
    <h1 class="book-title">${xmlEscape(bookTitle)}</h1>
    <p class="book-subtitle">A Note to Self Manuscript</p>
    <div class="meta-stats">
      <p>${pages.length} Pages • ${totalWords.toLocaleString()} Words</p>
      <p>Drafted with Note to Self</p>
    </div>
  </div>
</body>
</html>`;
    zip.file('OEBPS/titlepage.xhtml', titlePageXhtml);

    // 5. Intelligent Chapter Grouping for Novel Manuscripts
    // Instead of creating 300+ detached spine files, pages are grouped by explicit chapter descriptions
    // (e.g. "Chapter 1", "Act I", or custom titles) or in natural ~10-page clusters for comfortable reading.
    const manifestItems = [];
    const spineItems = [];
    const navItems = [];
    const ncxNavPoints = [];

    // Title page references
    manifestItems.push('<item id="titlepage" href="titlepage.xhtml" media-type="application/xhtml+xml"/>');
    spineItems.push('<itemref idref="titlepage"/>');
    navItems.push('<li><a href="titlepage.xhtml">Title Page</a></li>');
    ncxNavPoints.push(`
    <navPoint id="nav-title" playOrder="1">
      <navLabel><text>Title Page</text></navLabel>
      <content src="titlepage.xhtml"/>
    </navPoint>`);

    // Group pages into chapter buckets
    const chapters = [];
    let currentChapter = null;

    pages.forEach((page, pIdx) => {
      const pageNum = page.number || (pIdx + 1);
      const desc = (page.description || '').trim();
      const isExplicitChapter = /^(chapter|act|part|prologue|epilogue|scene)\b/i.test(desc) || (desc.length > 0 && desc.length <= 40 && !currentChapter);

      if (!currentChapter || isExplicitChapter) {
        currentChapter = {
          index: chapters.length + 1,
          title: desc || `Chapter ${chapters.length + 1}`,
          startPage: pageNum,
          pages: [page]
        };
        chapters.push(currentChapter);
      } else {
        currentChapter.pages.push(page);
      }
    });

    for (let cIdx = 0; cIdx < chapters.length; cIdx++) {
      const ch = chapters[cIdx];
      const chNum = ch.index;
      const chFile = `chapter_${chNum}.xhtml`;
      const chId = `chapter-${chNum}`;
      const chTitle = ch.title;

      ExportProgress.update(10 + ((cIdx / Math.max(1, chapters.length)) * 45), `Formatting chapter ${cIdx + 1} of ${chapters.length}...`);
      await yieldToMain();

      let chapterSectionsHtml = '';

      ch.pages.forEach((page, pageInChIdx) => {
        const pageNum = page.number || (pageInChIdx + 1);
        let rawParagraphs = [];

        if (Array.isArray(page.chunks) && page.chunks.length > 0) {
          page.chunks.forEach(c => {
            const t = (typeof c === 'string' ? c : (c.text || '')).trim();
            if (t) {
              const sub = t.split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
              if (sub.length > 0) rawParagraphs.push(...sub);
              else rawParagraphs.push(t);
            }
          });
        } else if (page.text && page.text.trim()) {
          rawParagraphs = page.text.split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
        }

        if (rawParagraphs.length === 0) {
          rawParagraphs = ['(Blank page)'];
        }

        const parasHtml = rawParagraphs.map((pText, pIdx) => {
          const cls = pIdx === 0 ? 'manuscript-para first' : 'manuscript-para';
          const formatted = xmlEscape(pText).replace(/\n/g, '<br/>');
          return `<p class="${cls}">${formatted}</p>`;
        }).join('\n      ');

        const pageHeading = (ch.pages.length > 1) ? `<div style="font-size:0.75em; color:#888; margin-top:1.5em; margin-bottom:0.5em; letter-spacing:0.05em; text-transform:uppercase;">— Page ${pageNum} —</div>` : '';
        chapterSectionsHtml += `\n    ${pageHeading}\n    ${parasHtml}`;
      });

      const chXhtml = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en">
<head>
  <meta charset="utf-8"/>
  <title>${xmlEscape(chTitle)}</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <section epub:type="chapter" class="chapter-container">
    <h2 class="chapter-title">${xmlEscape(chTitle)}</h2>
    ${chapterSectionsHtml}
  </section>
</body>
</html>`;

      zip.file(`OEBPS/${chFile}`, chXhtml);

      manifestItems.push(`<item id="${chId}" href="${chFile}" media-type="application/xhtml+xml"/>`);
      spineItems.push(`<itemref idref="${chId}"/>`);
      navItems.push(`<li><a href="${chFile}">${xmlEscape(chTitle)}</a></li>`);
      ncxNavPoints.push(`
    <navPoint id="nav-c${chNum}" playOrder="${cIdx + 2}">
      <navLabel><text>${xmlEscape(chTitle)}</text></navLabel>
      <content src="${chFile}"/>
    </navPoint>`);
    }

    // 6. EPUB 3 Navigation Document (OEBPS/nav.xhtml)
    const navXhtml = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en">
<head>
  <meta charset="utf-8"/>
  <title>Table of Contents</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>Table of Contents</h1>
    <ol>
      ${navItems.join('\n      ')}
    </ol>
  </nav>
</body>
</html>`;
    zip.file('OEBPS/nav.xhtml', navXhtml);

    // 7. EPUB 2 NCX Document (OEBPS/toc.ncx)
    const tocNcx = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${bookUuid}"/>
    <meta name="dtb:depth" content="1"/>
    <meta name="dtb:totalPageCount" content="${pages.length}"/>
    <meta name="dtb:maxPageNumber" content="${pages.length}"/>
  </head>
  <docTitle><text>${xmlEscape(bookTitle)}</text></docTitle>
  <navMap>
    ${ncxNavPoints.join('')}
  </navMap>
</ncx>`;
    zip.file('OEBPS/toc.ncx', tocNcx);

    // 8. OEBPS/content.opf
    const contentOpf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="book-id">${bookUuid}</dc:identifier>
    <dc:title>${xmlEscape(bookTitle)}</dc:title>
    <dc:language>en</dc:language>
    <dc:creator>Note to Self Author</dc:creator>
    <dc:date>${nowIso.slice(0, 10)}</dc:date>
    <meta property="dcterms:modified">${nowIso}</meta>
  </metadata>
  <manifest>
    <item id="style" href="style.css" media-type="text/css"/>
    <item id="toc" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    ${manifestItems.join('\n    ')}
  </manifest>
  <spine toc="ncx">
    ${spineItems.join('\n    ')}
  </spine>
</package>`;
    zip.file('OEBPS/content.opf', contentOpf);

    ExportProgress.update(60, "Compressing EPUB archive stream...");
    await yieldToMain();

    // 9. Generate and download EPUB blob asynchronously with streamFiles
    const epubBlob = await zip.generateAsync({
      type: 'blob',
      mimeType: 'application/epub+zip',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
      streamFiles: true
    }, (metadata) => {
      ExportProgress.update(60 + (metadata.percent * 0.38), `Compressing archive (${Math.round(metadata.percent)}%)...`);
    });

    const cleanTitle = bookTitle.replace(/[^a-z0-9]/gi, '_').toLowerCase();
    const filename = `${cleanTitle}_${nowIso.slice(0, 10)}.epub`;

    ExportProgress.update(100, "Download starting!");
    triggerFileDownload(filename, epubBlob, 'application/epub+zip');
    showToast(`Exported EPUB eBook "${filename}"!`);
    playCarriageReturnBell();
    ExportProgress.hide(600);
  } catch (err) {
    console.error("EPUB export error:", err);
    ExportProgress.hide(0);
    showToast(`EPUB export failed: ${err.message || 'Unknown error'}`);
  }
}

async function exportAllBooksZip() {
  if (typeof JSZip === 'undefined') {
    showToast("ZIP engine is initializing, please try again in a moment.");
    return;
  }

  const books = Array.isArray(state.books) ? state.books : [];
  if (books.length === 0) {
    showToast("No books in library to archive.");
    return;
  }

  if (DOM.exportModal) DOM.exportModal.classList.add('hidden');
  if (DOM.saveDeviceModal) DOM.saveDeviceModal.classList.add('hidden');

  ExportProgress.show(`Creating Library Archive (${books.length} Books)`, "🗃️");

  try {
    const zip = new JSZip();
    const nowIso = new Date().toISOString();

    for (let bIdx = 0; bIdx < books.length; bIdx++) {
      const b = books[bIdx];
      const folderName = `${String(bIdx + 1).padStart(2, '0')}_${(b.title || 'untitled').replace(/[^a-z0-9]/gi, '_').toLowerCase()}`;
      const folder = zip.folder(folderName);

      ExportProgress.update((bIdx / books.length) * 55, `Compiling book "${b.title || 'Untitled'}" (${bIdx + 1}/${books.length})...`);
      await yieldToMain();

      // Compile Markdown
      let mdText = `# ${b.title || 'Untitled Manuscript'}\n\n`;
      (b.pages || []).forEach(page => {
        const descSuffix = (page.description && page.description.trim()) ? ` (${page.description.trim()})` : '';
        mdText += `## Page ${page.number}${descSuffix}\n\n`;
        const chunks = Array.isArray(page.chunks) ? page.chunks : [];
        const pageText = chunks.map(c => getChunkText(c)).join('');
        mdText += pageText + '\n\n';
      });
      folder.file('manuscript.md', mdText);

      // Compile Plain Text
      let txtText = `${b.title || 'Untitled Manuscript'}\n\n`;
      (b.pages || []).forEach(page => {
        const descSuffix = (page.description && page.description.trim()) ? ` (${page.description.trim()})` : '';
        txtText += `--- PAGE ${page.number}${descSuffix.toUpperCase()} ---\n\n`;
        const chunks = Array.isArray(page.chunks) ? page.chunks : [];
        const pageText = chunks.map(c => getChunkText(c)).join('');
        txtText += pageText + '\n\n';
      });
      folder.file('manuscript.txt', txtText);

      // Compile JSON
      folder.file('book_data.json', JSON.stringify({
        version: CURRENT_SCHEMA_VERSION,
        book: b
      }, null, 2));
    }

    // Add full session backup
    const { books: migratedBooks } = migrateBooksSchema(state.books);
    const migratedSettings = migrateSettingsSchema(state.settings);
    zip.file('full_session_backup.json', JSON.stringify({
      version: CURRENT_SCHEMA_VERSION,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      exportDate: nowIso,
      books: migratedBooks,
      settings: migratedSettings
    }, null, 2));

    ExportProgress.update(60, "Compressing bulk document archive...");
    await yieldToMain();

    const zipBlob = await zip.generateAsync({
      type: 'blob',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
      streamFiles: true
    }, (metadata) => {
      ExportProgress.update(60 + (metadata.percent * 0.38), `Compressing archive (${Math.round(metadata.percent)}%)...`);
    });

    const filename = `typewriter_all_books_archive_${nowIso.slice(0, 10)}.zip`;
    ExportProgress.update(100, "Download starting!");
    triggerFileDownload(filename, zipBlob, 'application/zip');
    showToast(`Exported complete library archive "${filename}"!`);
    playCarriageReturnBell();
    ExportProgress.hide(600);
  } catch (err) {
    console.error("Bulk archive ZIP error:", err);
    ExportProgress.hide(0);
    showToast(`Archive creation failed: ${err.message || 'Unknown error'}`);
  }
}

function importSingleManuscriptFile(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;

  const isEpub = /\.epub$/i.test(file.name) || (file.type && file.type.includes('epub'));

  if (isEpub) {
    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const parsedBook = await parseEpubFile(e.target.result, file.name);
        addSingleManuscriptToSession(parsedBook, file.name);
      } catch (err) {
        console.error("EPUB import error:", err);
        alert(`Could not import EPUB: ${err.message || 'Invalid or unrecognized EPUB format.'}`);
      }
      if (DOM.fileInputImportManuscript) {
        DOM.fileInputImportManuscript.value = '';
      }
    };
    reader.onerror = () => {
      alert("Error reading file.");
      if (DOM.fileInputImportManuscript) DOM.fileInputImportManuscript.value = '';
    };
    reader.readAsArrayBuffer(file);
    return;
  }

  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const result = parseManuscriptFile(e.target.result, file.name);
      if (result.type === 'single') {
        addSingleManuscriptToSession(result.book, file.name);
      } else if (result.type === 'multiple') {
        showImportManuscriptPicker(result.books, file.name);
      }
    } catch (err) {
      console.error("Import manuscript error:", err);
      alert(`Could not import manuscript: ${err.message || 'Invalid or unrecognized file format.'}`);
    }
    if (DOM.fileInputImportManuscript) {
      DOM.fileInputImportManuscript.value = '';
    }
  };
  reader.readAsText(file);
}

function showImportManuscriptPicker(books, filename) {
  pendingImportMultiBooks = books;
  if (!DOM.importManuscriptModal) return;

  DOM.importManuscriptModal.classList.remove('hidden');
  if (DOM.importManuscriptTitle) {
    DOM.importManuscriptTitle.textContent = "Import Manuscript to Session";
  }
  if (DOM.importManuscriptDesc) {
    DOM.importManuscriptDesc.textContent = `File "${filename}" contains ${books.length} manuscripts. Choose which one to add to your current session without replacing your existing books:`;
  }
  if (DOM.importManuscriptList) {
    DOM.importManuscriptList.innerHTML = '';
    books.forEach((b, idx) => {
      const pages = b.pages || [];
      let words = 0;
      pages.forEach(p => { words += getPageWordCount(p); });

      const li = document.createElement('li');
      li.className = 'backup-inspect-book-item';
      li.style.display = 'flex';
      li.style.justifyContent = 'space-between';
      li.style.alignItems = 'center';
      li.style.padding = '10px 14px';

      li.innerHTML = `
        <div class="backup-inspect-book-main">
          <span style="font-size:16px; margin-right:8px;">📖</span>
          <div>
            <strong class="backup-inspect-book-title" style="display:block; font-size:13px; color:#e0e0e0;">${idx + 1}. ${b.title || 'Untitled Manuscript'}</strong>
            <span class="backup-inspect-book-meta" style="font-size:11px; color:#888;">${pages.length} pgs • ${words.toLocaleString()} words</span>
          </div>
        </div>
        <button class="btn-drive-action primary btn-pick-import-single" style="padding:6px 14px; font-size:11px; font-weight:600;">
          ➕ Import Book
        </button>
      `;

      const btnPick = li.querySelector('.btn-pick-import-single');
      btnPick.onclick = () => {
        addSingleManuscriptToSession(b, b.title);
        closeImportManuscriptModal();
      };

      DOM.importManuscriptList.appendChild(li);
    });
  }
}

function closeImportManuscriptModal() {
  if (DOM.importManuscriptModal) {
    DOM.importManuscriptModal.classList.add('hidden');
  }
  if (DOM.btnImportAllToSession) {
    DOM.btnImportAllToSession.classList.remove('hidden');
  }
  pendingImportMultiBooks = null;
  if (DOM.fileInputImportManuscript) {
    DOM.fileInputImportManuscript.value = '';
  }
}

function importAllPendingBooksToSession() {
  if (!pendingImportMultiBooks || pendingImportMultiBooks.length === 0) return;
  const count = pendingImportMultiBooks.length;
  pendingImportMultiBooks.forEach(b => {
    addSingleManuscriptToSession(b, b.title);
  });
  closeImportManuscriptModal();
  showToast(`Imported all ${count} manuscripts into your current session!`);
}

function exportSingleManuscriptJSON() {
  const rawBook = getActiveBook();
  if (!rawBook) return;
  const book = migrateSingleBook(rawBook);
  const cleanTitle = (book.title || 'manuscript').replace(/[^a-z0-9]/gi, '_').toLowerCase();
  const filename = `${cleanTitle}_manuscript_${new Date().toISOString().slice(0, 10)}.json`;

  const payload = JSON.stringify({
    type: 'single_manuscript',
    version: CURRENT_SCHEMA_VERSION,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    book: book
  }, null, 2);

  triggerFileDownload(filename, payload, 'application/json');
  if (DOM.exportModal) DOM.exportModal.classList.add('hidden');
  showToast(`Exported single manuscript "${book.title}" (.json)!`);
}

// ─── SAVE TO / LOAD FROM DEVICE FUNCTIONALITY ────────────────

function openSaveDeviceModal() {
  const book = getActiveBook();
  if (DOM.saveDeviceBookTitle) {
    DOM.saveDeviceBookTitle.textContent = book ? `"${book.title}"` : '"Current Book"';
  }
  if (DOM.saveDeviceModal) {
    DOM.saveDeviceModal.classList.remove('hidden');
  }
}

function closeSaveDeviceModal() {
  if (DOM.saveDeviceModal) {
    DOM.saveDeviceModal.classList.add('hidden');
  }
}

function saveActiveBookToDevice(format) {
  closeSaveDeviceModal();
  if (format === 'session') {
    exportBackupFile();
    return;
  }
  if (format === 'zip') {
    exportAllBooksZip();
    return;
  }
  exportManuscript(format);
}

async function triggerLoadFromDevice() {
  // If the browser supports the File System Access API, offer native file picker
  if (window.showOpenFilePicker) {
    try {
      const handles = await window.showOpenFilePicker({
        multiple: false,
        types: [
          {
            description: 'Supported manuscript & backup files (.txt, .md, .epub, .json)',
            accept: {
              'text/plain': ['.txt'],
              'text/markdown': ['.md'],
              'application/epub+zip': ['.epub'],
              'application/json': ['.json']
            }
          }
        ]
      });
      if (handles && handles.length > 0) {
        const file = await handles[0].getFile();
        if (file) {
          handleFileLoadedFromDevice(file);
          return;
        }
      }
    } catch (pickerErr) {
      if (pickerErr.name === 'AbortError') {
        return; // User cancelled the picker
      }
      // Fall through to file input click
    }
  }

  if (DOM.fileInputLoadDevice) {
    DOM.fileInputLoadDevice.value = '';
    DOM.fileInputLoadDevice.click();
  }
}

function handleFileLoadedFromDevice(file) {
  if (!file) return;
  const filename = file.name;
  const isEpub = /\.epub$/i.test(filename) || (file.type && file.type.includes('epub'));
  const isJson = /\.json$/i.test(filename) || (file.type && file.type.includes('json'));
  const isDocx = /\.docx$/i.test(filename) || (file.type && file.type.includes('wordprocessingml'));

  if (isDocx) {
    importDOCXFile(file);
    if (DOM.fileInputLoadDevice) DOM.fileInputLoadDevice.value = '';
    return;
  }

  if (isEpub) {
    reader.onload = async (e) => {
      try {
        const parsedBook = await parseEpubFile(e.target.result, filename);
        addSingleManuscriptToSession(parsedBook, filename);
        showToast(`Loaded eBook "${parsedBook.title}" from device!`);
      } catch (err) {
        console.error("EPUB load error:", err);
        alert(`Could not load EPUB from device: ${err.message || 'Invalid or corrupted EPUB file.'}`);
      }
      if (DOM.fileInputLoadDevice) DOM.fileInputLoadDevice.value = '';
    };
    reader.onerror = () => {
      alert("Error reading file from device.");
      if (DOM.fileInputLoadDevice) DOM.fileInputLoadDevice.value = '';
    };
    reader.readAsArrayBuffer(file);
    return;
  }

  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const rawText = e.target.result;
      const trimmed = (rawText || '').trim();

      // Check if file is a JSON full session backup
      if (isJson || trimmed.startsWith('{') || trimmed.startsWith('[')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (parsed && (parsed.sessionType === 'full_session_instance' || (parsed.books && Array.isArray(parsed.books) && parsed.settings))) {
            openBackupInspectModal(parsed, `Device: ${filename}`);
            showToast(`Loaded backup file "${filename}" from device`);
            if (DOM.fileInputLoadDevice) DOM.fileInputLoadDevice.value = '';
            return;
          }
        } catch (jErr) {
          // not valid full backup json, proceed to parseManuscriptFile
        }
      }

      const result = parseManuscriptFile(rawText, filename);
      if (result.type === 'single') {
        addSingleManuscriptToSession(result.book, filename);
        showToast(`Loaded manuscript "${result.book.title || filename}" from device!`);
      } else if (result.type === 'multiple') {
        showImportManuscriptPicker(result.books, filename);
        showToast(`Loaded ${result.books.length} manuscripts from device file "${filename}"`);
      }
    } catch (err) {
      console.error("Load from device error:", err);
      alert(`Could not load file from device: ${err.message || 'Invalid or unrecognized file format.'}`);
    }
    if (DOM.fileInputLoadDevice) DOM.fileInputLoadDevice.value = '';
  };
  reader.onerror = () => {
    alert("Error reading file from device.");
    if (DOM.fileInputLoadDevice) DOM.fileInputLoadDevice.value = '';
  };
  reader.readAsText(file);
}

// ─── BOOK & PAGE MANAGEMENT ─────────────────────────────────

async function createNewBook(titlePrompt = null, showNotification = true, syncCloud = true) {
  // Callers that pass a title never prompt, and this path contains no await,
  // so it still runs to completion synchronously exactly as before. Only the
  // no-title call (the New Book button) shows the in-app prompt dialog.
  let title = titlePrompt;
  if (!title) {
    title = await showInAppPrompt("Enter a name for your new book slot:", `Book ${state.books.length + 1}`);
  }
  if (!title || !title.trim()) return;

  const newBook = {
    id: 'book_' + Date.now(),
    title: title.trim(),
    synopsis: '',
    tags: [],
    folderId: null,
    category: '',
    starred: false,
    archived: false,
    wordTarget: 80000,
    bestWpm: 0,
    pages: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    lastAccessedAt: Date.now(),
    version: CURRENT_SCHEMA_VERSION,
    schemaVersion: CURRENT_SCHEMA_VERSION
  };

  const firstPage = {
    id: 'page_' + Date.now(),
    number: 1,
    description: '',
    tags: [],
    chunks: [],
    locked: false,
    targetWordCount: (state.settings && state.settings.wordsPerPage) || 300,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    version: CURRENT_SCHEMA_VERSION,
    schemaVersion: CURRENT_SCHEMA_VERSION
  };
  newBook.pages.push(firstPage);

  state.books.push(newBook);
  state.activeBookId = newBook.id;
  state.currentPageId = firstPage.id;

  saveStorage(syncCloud);
  renderAll();

  if (showNotification) {
    showToast(`Created & opened "${newBook.title}"`);
    playCarriageReturnBell();
  }
}

function getActiveBook() {
  if (!state.books || state.books.length === 0) return null;
  return state.books.find(b => b.id === state.activeBookId) || state.books[0];
}

function renameCurrentBook() {
  const book = getActiveBook();
  if (!book) return;
  const newTitle = prompt("Rename this book slot:", book.title);
  if (newTitle && newTitle.trim()) {
    book.title = newTitle.trim();
    book.updatedAt = Date.now();
    saveStorage();
    renderAll();
    showToast(`Renamed to "${book.title}"`);
  }
}

function deleteCurrentBook() {
  if (state.books.length <= 1) {
    alert("You must keep at least one book open!");
    return;
  }

  const book = getActiveBook();
  if (!book) return;

  if (confirm(`Delete "${book.title}"?\n\n(A safety backup will automatically be saved and downloaded to your files in case this was an accident.)`)) {
    // Automatically create safety backup
    createSafetyBackupForBook(book, 'Deleted Book');
    endStationStreams([book]);

    state.books = state.books.filter(b => b.id !== book.id);
    state.activeBookId = state.books[0].id;
    const newActive = getActiveBook();
    state.currentPageId = newActive.pages.at(-1)?.id || null;
    saveStorage();
    renderAll();
    showToast(`Deleted "${book.title}". Safety backup auto-saved & downloaded.`);
  }
}

function createNewPage(showNotification = true) {
  let book = getActiveBook();
  if (!book) {
    createNewBook("first note", false, false);
    book = getActiveBook();
  }
  if (!book) return;

  const newNum = book.pages.length + 1;
  const newPage = {
    id: 'page_' + Date.now(),
    number: newNum,
    description: '',
    tags: [],
    chunks: [],
    locked: false,
    targetWordCount: (state.settings && state.settings.wordsPerPage) || 300,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    version: CURRENT_SCHEMA_VERSION,
    schemaVersion: CURRENT_SCHEMA_VERSION
  };

  const current = getCurrentPage();
  if (current) {
    current.locked = true;
    current.updatedAt = Date.now();
  }
  book.updatedAt = Date.now();

  book.pages.push(newPage);
  state.currentPageId = newPage.id;
  saveStorage();
  renderAll();

  if (showNotification) {
    showToast(`Page ${newNum} inserted!`);
    playCarriageReturnBell();
  }
}

// ─── ASYNC EVENT LOOP YIELDING & EXPORT PROGRESS ────────────
function yieldToMain() {
  if (typeof globalThis.scheduler !== 'undefined' && typeof globalThis.scheduler.yield === 'function') {
    return globalThis.scheduler.yield();
  }
  return new Promise(resolve => setTimeout(resolve, 0));
}

const ExportProgress = {
  active: false,
  show(title = "Compiling Document...", icon = "⏳") {
    this.active = true;
    if (DOM.exportProgressModal) {
      DOM.exportProgressModal.classList.remove('hidden');
      if (DOM.exportProgressTitle) DOM.exportProgressTitle.textContent = title;
      if (DOM.exportProgressIcon) DOM.exportProgressIcon.textContent = icon;
      if (DOM.exportProgressStatus) DOM.exportProgressStatus.textContent = "Initializing async compilation...";
      if (DOM.exportProgressBarFill) DOM.exportProgressBarFill.style.width = '0%';
      if (DOM.exportProgressPercent) DOM.exportProgressPercent.textContent = '0%';
    }
  },
  update(percent, statusText) {
    if (!this.active) return;
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    if (DOM.exportProgressBarFill) DOM.exportProgressBarFill.style.width = `${clamped}%`;
    if (DOM.exportProgressPercent) DOM.exportProgressPercent.textContent = `${clamped}%`;
    if (DOM.exportProgressStatus && statusText) DOM.exportProgressStatus.textContent = statusText;
  },
  hide(delay = 500) {
    this.active = false;
    setTimeout(() => {
      if (DOM.exportProgressModal) {
        DOM.exportProgressModal.classList.add('hidden');
      }
    }, delay);
  }
};

// ─── DEBOUNCE UTILITY ───────────────────────────────────────
function debounce(fn, delay) {
  let timer = null;
  return function (...args) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      fn.apply(this, args);
    }, delay);
  };
}

// ─── HIGH-PERFORMANCE WORD COUNT CACHE ───────────────────────
// Provides O(1) word count lookups on large manuscripts (>30k-50k words)
const PageWordCountCache = {
  cache: new Map(), // pageId -> { chunkCount: N, totalChars: M, wordCount: W }

  get(page) {
    if (!page || !Array.isArray(page.chunks)) return 0;
    const pageId = page.id || `temp_page_${page.number || 0}`;
    const chunkCount = page.chunks.length;
    let totalChars = 0;
    for (let i = 0; i < chunkCount; i++) {
      const c = page.chunks[i];
      totalChars += (typeof c === 'string' ? c.length : (c && c.text ? c.text.length : 0));
    }

    const cached = this.cache.get(pageId);
    if (cached && cached.chunkCount === chunkCount && cached.totalChars === totalChars) {
      return cached.wordCount;
    }

    const fullText = page.chunks.map(chunk => getChunkText(chunk)).join('');
    const count = countWords(fullText);
    this.cache.set(pageId, { chunkCount, totalChars, wordCount: count });
    return count;
  },

  invalidate(pageId) {
    if (pageId) this.cache.delete(pageId);
    else this.cache.clear();
  }
};

// ─── TEXT ANALYSIS & COMPUTATION WEB WORKER BRIDGE ──────────
const TextWorkerBridge = {
  worker: null,
  reqId: 0,
  pending: new Map(),
  isSupported: typeof window !== 'undefined' && typeof window.Worker !== 'undefined',

  init() {
    if (!this.isSupported) return;
    try {
      this.worker = new Worker('text-worker.js');
      this.worker.onmessage = (e) => {
        const { id, success, result, error } = e.data || {};
        if (!id) return;
        const handler = this.pending.get(id);
        if (!handler) return;
        this.pending.delete(id);
        if (success) handler.resolve(result);
        else handler.reject(new Error(error || 'Worker error'));
      };
      this.worker.onerror = (err) => {
        console.warn('[TextWorker] Worker runtime error, fallback active:', err);
      };
    } catch (e) {
      console.warn('[TextWorker] Unable to initialize worker thread, fallback active:', e);
      this.worker = null;
    }
  },

  postTask(type, payload) {
    const id = ++this.reqId;
    if (this.worker) {
      return new Promise((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        this.worker.postMessage({ id, type, payload });
      });
    }
    // Fallback if worker not available
    return Promise.resolve(this.fallback(type, payload));
  },

  async analyzeManuscript(book, targetWordsPerPage = 300) {
    return this.postTask('ANALYZE_MANUSCRIPT', { book, wordsPerPage: targetWordsPerPage });
  },

  async analyzeText(text, title) {
    return this.postTask('ANALYZE_TEXT', { text, title });
  },

  async searchManuscript(book, query, options = {}) {
    return this.postTask('SEARCH_MANUSCRIPT', { book, query, options });
  },

  async compileExport(book, format) {
    return this.postTask('COMPILE_EXPORT', { book, format });
  },

  async formatBackdrop(text, maxChars) {
    return this.postTask('FORMAT_BACKDROP', { text, maxChars });
  },

  fallback(type, payload) {
    if (type === 'ANALYZE_MANUSCRIPT') {
      const book = payload.book || {};
      const pages = Array.isArray(book.pages) ? book.pages : [];
      let combined = '';
      const pagesAnalysis = pages.map((p, idx) => {
        const chunks = Array.isArray(p.chunks) ? p.chunks : [];
        const txt = chunks.map(c => getChunkText(c)).join('');
        const words = countWords(txt);
        combined += txt + '\n\n';
        const target = p.targetWordCount || payload.wordsPerPage || 300;
        return {
          pageId: p.id || `page_${idx}`,
          pageNumber: p.number || (idx + 1),
          description: p.description || '',
          words,
          characters: txt.length,
          targetWords: target,
          progressPercent: Math.min(100, Math.round((words / Math.max(1, target)) * 100)),
          locked: Boolean(p.locked)
        };
      });

      const words = countWords(combined);
      const sentences = Math.max(1, (combined.match(/[.!?]+(?:\s+|\n+|$)/g) || []).length);
      const chars = combined.length;
      const readingTime = Math.ceil(words / 225) || 1;
      const speakingTime = Math.ceil(words / 130) || 1;
      const uniqueWords = new Set((combined.toLowerCase().match(/\S+/g) || [])).size;

      return {
        title: book.title || 'Manuscript',
        totalWords: words,
        totalCharsWithSpaces: chars,
        totalCharsNoSpaces: combined.replace(/\s/g, '').length,
        totalSentences: sentences,
        totalParagraphs: Math.max(1, (combined.split(/\n+/).filter(p => p.trim())).length),
        fleschReadingEase: Math.max(0, Math.min(100, Math.round(206.835 - (1.015 * (words / sentences)) - (84.6 * 1.4)))),
        readingEaseLabel: 'Standard',
        readingEaseColor: '#7ee896',
        fleschGradeLevel: Math.max(0, Math.round((0.39 * (words / sentences)) + 1.0)),
        readingTimeMinutes: readingTime,
        readingTimeSeconds: Math.round((words / 225) * 60),
        speakingTimeMinutes: speakingTime,
        speakingTimeSeconds: Math.round((words / 130) * 60),
        uniqueWordsCount: uniqueWords,
        lexicalDensity: words > 0 ? Math.round((uniqueWords / words) * 100) : 0,
        averageWordsPerSentence: sentences > 0 ? Math.round((words / sentences) * 10) / 10 : 0,
        totalPages: pages.length,
        pages: pagesAnalysis,
        averageWordsPerPage: pages.length > 0 ? Math.round(words / pages.length) : 0
      };
    }

    if (type === 'SEARCH_MANUSCRIPT') {
      const book = payload.book || {};
      const q = (payload.query || '').trim().toLowerCase();
      if (!q || !Array.isArray(book.pages)) {
        return { query: payload.query || '', matches: [], totalMatches: 0, matchedPagesCount: 0 };
      }
      const matches = [];
      const matchedPages = new Set();
      book.pages.forEach(p => {
        const fullText = (p.chunks || []).map(c => getChunkText(c)).join('');
        const desc = (p.description || '').trim();
        const lowerText = fullText.toLowerCase();
        let idx = 0;
        while ((idx = lowerText.indexOf(q, idx)) !== -1) {
          matchedPages.add(p.id);
          const start = Math.max(0, idx - 40);
          const end = Math.min(fullText.length, idx + q.length + 40);
          let snippet = fullText.substring(start, end).replace(/[\r\n]+/g, ' ');
          if (start > 0) snippet = '...' + snippet;
          if (end < fullText.length) snippet = snippet + '...';
          matches.push({
            pageId: p.id,
            pageNumber: p.number,
            pageDescription: desc,
            matchText: q,
            fullSnippet: snippet
          });
          idx += Math.max(1, q.length);
        }
      });
      return { query: payload.query, matches, totalMatches: matches.length, matchedPagesCount: matchedPages.size };
    }

    if (type === 'COMPILE_EXPORT') {
      return compileManuscriptText(payload.format || 'txt');
    }

    return null;
  }
};

function getCurrentPage() {
  const book = getActiveBook();
  if (!book || !book.pages || book.pages.length === 0) return null;
  return book.pages.find(p => p.id === state.currentPageId) || book.pages[book.pages.length - 1];
}

function countWords(text) {
  if (!text || !text.trim()) return 0;
  return text.trim().split(/\s+/).length;
}

function getPageWordCount(page) {
  return PageWordCountCache.get(page);
}

function getBookTotalWordCount(book) {
  if (!book || !book.pages) return 0;
  return book.pages.reduce((sum, page) => sum + getPageWordCount(page), 0);
}

const FinishProjectionCache = {
  cache: new Map(),

  get(book) {
    if (!book) return null;
    const chunks = (book.pages || []).flatMap(page => page.chunks || []);
    const lastTimestamp = chunks.length > 0 ? getChunkTimestamp(chunks[chunks.length - 1]) : null;
    const totalWords = getBookTotalWordCount(book);
    const todayKey = new Date().toLocaleDateString('en-CA');
    const cached = this.cache.get(book.id);
    if (cached && cached.chunkCount === chunks.length && cached.lastTimestamp === lastTimestamp && cached.totalWords === totalWords && cached.todayKey === todayKey) {
      return cached.value;
    }

    const dayMs = 24 * 60 * 60 * 1000;
    const today = new Date();
    const activeDays = new Map();
    for (let offset = 0; offset < 14; offset++) {
      const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset);
      activeDays.set(date.toLocaleDateString('en-CA'), 0);
    }

    chunks.forEach(chunk => {
      const timestamp = getChunkTimestamp(chunk);
      if (!timestamp) return;
      const date = new Date(timestamp);
      if (Number.isNaN(date.getTime())) return;
      const dayKey = date.toLocaleDateString('en-CA');
      if (activeDays.has(dayKey)) activeDays.set(dayKey, activeDays.get(dayKey) + countWords(getChunkText(chunk)));
    });

    const activeDayValues = [...activeDays.values()].filter(words => words > 0);
    const pace = activeDayValues.length > 0
      ? activeDayValues.reduce((sum, words) => sum + words, 0) / activeDayValues.length
      : 0;
    const remainingWords = Math.max(0, (book.wordTarget || 80000) - totalWords);
    const value = { totalWords, target: book.wordTarget || 80000, pace, remainingWords };
    if (pace > 0 && remainingWords > 0) {
      value.finishDate = new Date(today.getTime() + Math.ceil(remainingWords / pace) * dayMs);
    }
    this.cache.set(book.id, { chunkCount: chunks.length, lastTimestamp, totalWords, todayKey, value });
    return value;
  },

  invalidate(bookId) {
    if (bookId) this.cache.delete(bookId);
  }
};

function formatProjectionDate(date) {
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function updateBookProgressUI() {
  const book = getActiveBook();
  if (!book) return;

  if (DOM.bookWordTarget && document.activeElement !== DOM.bookWordTarget) {
    DOM.bookWordTarget.value = book.wordTarget || 80000;
  }
  const projection = FinishProjectionCache.get(book);
  if (DOM.bookProgress) {
    if (!state.settings.showFinishProjection) {
      DOM.bookProgress.classList.add('hidden');
    } else {
      DOM.bookProgress.classList.remove('hidden');
      if (projection.remainingWords === 0) {
        DOM.bookProgress.textContent = '🎉 Book complete!';
      } else if (projection.pace <= 0) {
        DOM.bookProgress.textContent = `📖 ${projection.totalWords.toLocaleString()} / ${projection.target.toLocaleString()} words · write to get a projection`;
      } else {
        DOM.bookProgress.textContent = `📖 ${projection.totalWords.toLocaleString()} / ${projection.target.toLocaleString()} words · done ~${formatProjectionDate(projection.finishDate)} at your pace`;
      }
    }
  }
  if (DOM.bestWpm) {
    DOM.bestWpm.classList.toggle('hidden', !state.settings.showGhostRace);
    DOM.bestWpm.textContent = `best ${Math.max(0, book.bestWpm || 0)} WPM`;
  }
}

// ─── DRAFTING BUFFER & FORWARD-ONLY INK STREAM ──────────────

let currentKeystrokeSession = {
  snapshots: [],
  startTime: null,
  lastTime: null
};

let lastCommittedReplay = {
  snapshots: [],
  wpm: 0
};

function recordKeystroke(val) {
  const now = Date.now();
  if (!val || val.length === 0) {
    currentKeystrokeSession = { snapshots: [], startTime: null, lastTime: null };
    return;
  }

  if (!currentKeystrokeSession.startTime || currentKeystrokeSession.snapshots.length === 0) {
    currentKeystrokeSession.startTime = now;
    currentKeystrokeSession.lastTime = now;
    currentKeystrokeSession.snapshots.push({ text: val, delay: 0 });
  } else {
    // delay since last keystroke, capped at 450ms so idle pauses don't stall replay
    const rawDiff = now - currentKeystrokeSession.lastTime;
    const delay = Math.max(15, Math.min(rawDiff, 450));
    currentKeystrokeSession.lastTime = now;
    currentKeystrokeSession.snapshots.push({ text: val, delay });
  }
}

function commitDraft() {
  if (!DOM.draftInput) return;
  const rawText = DOM.draftInput.value;
  if (!rawText) return;
  if (rawText.length === 0) return;

  // Whitespace-only drafts (a lone space or line break) must not become chunks:
  // they change nothing visible but still re-stamp the page's newest commit time
  // (the "ghost timestamp"). Clear the draft and bail, mirroring the post-commit
  // clear-down. Matches the mobile tap path, which already trim-guards.
  if (rawText.trim().length === 0) {
    DOM.draftInput.value = '';
    state.buffer = '';
    if (DOM.draftInputBackdrop) DOM.draftInputBackdrop.innerHTML = '';
    adjustDraftInputHeight();
    return;
  }

  if (rawText.length > state.settings.maxChars) {
    showToast(`Draft exceeds maximum character limit (${state.settings.maxChars}).`);
    return;
  }

  let text = rawText;
  if (!text) return;
  const commitTime = Date.now();

  // Auto add space after each commit if enabled in settings
  if (state.settings.autoAddSpace) {
    if (!/\s$/.test(text)) {
      text += ' ';
      if (currentKeystrokeSession.snapshots.length > 0) {
        currentKeystrokeSession.snapshots.push({ text: text, delay: 35 });
      }
    }
  }

  // Calculate WPM
  let commitWPM = 0;
  if (currentKeystrokeSession.startTime && currentKeystrokeSession.snapshots.length > 0) {
    const totalDurationSec = (commitTime - currentKeystrokeSession.startTime) / 1000;
    if (totalDurationSec >= 0.2) {
      commitWPM = Math.round((text.length / 5) / (totalDurationSec / 60));
    }
  }

  if (!commitWPM || commitWPM < 1 || commitWPM > 350) {
    const wordCount = text.trim().split(/\s+/).filter(Boolean).length;
    const estTimeSec = Math.max(0.6, text.length * 0.08);
    commitWPM = Math.round((wordCount / estTimeSec) * 60);
  }

  lastCommittedReplay = {
    snapshots: [...currentKeystrokeSession.snapshots],
    wpm: commitWPM
  };

  currentKeystrokeSession = { snapshots: [], startTime: null, lastTime: null };

  if (!state.books || state.books.length === 0) {
    createNewBook("first note", false, false);
  }

  const page = getCurrentPage();
  if (!page || page.locked) {
    createNewPage(false);
  }

  const activePage = getCurrentPage();
  if (activePage) {
    const timestamp = new Date().toISOString();
    const newChunk = {
      id: 'chunk_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
      text: text,
      timestamp: timestamp
    };
    activePage.chunks.push(newChunk);
    activePage.updatedAt = Date.now();
    PageWordCountCache.invalidate(activePage.id);
    const activeBook = getActiveBook();
    FinishProjectionCache.invalidate(activeBook.id);
    activeBook.updatedAt = activePage.updatedAt;
    const previousBestWpm = activeBook.bestWpm || 0;
    if (commitWPM > 0 && commitWPM > previousBestWpm) {
      activeBook.bestWpm = commitWPM;
      if (previousBestWpm > 0 && state.settings.showGhostRace) {
        playNewBestSound();
        showToast(`⚡ New best! ${commitWPM} WPM`);
      }
    }
    DOM.draftInput.value = '';
    state.buffer = '';
    if (DOM.draftInputBackdrop) DOM.draftInputBackdrop.innerHTML = '';
    adjustDraftInputHeight();

    playKeyClickSound();

    const pageWords = getPageWordCount(activePage);
    if (pageWords >= state.settings.wordsPerPage) {
      activePage.locked = true;
      showToast(`Target of ${state.settings.wordsPerPage} words reached! Page turned.`);
      createNewPage(true);
      if (activeBook.stationPublished && activeBook.stationLive) {
        scheduleStationPush(activeBook, { liveDraft: '' }, 1200);
      }
    } else {
      saveStorage(true, false);
      if (activeBook.stationPublished && activeBook.stationLive) {
        scheduleStationPush(activeBook, { liveDraft: '' }, 1200);
      }
      if (Boolean(state.settings.typewriterAnim)) {
        renderAll(true);
      } else {
        // High-performance differential DOM update: append chunk element directly without tearing down 300+ sidebar nodes
        appendChunkToInkStream(newChunk);
        updateSidebarActivePageBadge(activePage.id, pageWords);
        updateStats();
        updateDraftInputCursorAlignment();
      }
    }
  }

  if (DOM.writingSurface) {
    scrollToPageBottom(true);
  }

  DOM.draftInput.focus();
}

function getActiveTextBottomElement() {
  const cursor = document.getElementById('ink-cursor');
  if (cursor) return cursor;
  
  const ghost = document.getElementById('ink-ghost');
  if (ghost) return ghost;

  if (DOM.inkStream) {
    const lastRow = DOM.inkStream.querySelector('.ink-chunk-row:last-child');
    if (lastRow) return lastRow;
    const lastChunk = DOM.inkStream.querySelector('.ink-chunk:last-child');
    if (lastChunk) return lastChunk;
    return DOM.inkStream;
  }
  return null;
}

function updateWritingSurfacePadding() {
  if (!DOM.writingSurface) return;
  const windowHeight = window.innerHeight;
  const isMobile = window.innerWidth <= 600;
  const draftBox = document.getElementById('draft-box');
  const targetPadding = isMobile
    ? Math.max(120, (draftBox ? draftBox.offsetHeight : 96) + 24)
    : Math.max(260, windowHeight - 120);
  DOM.writingSurface.style.paddingBottom = `${targetPadding}px`;
}

function scrollToPageBottom(smooth = true) {
  if (!DOM.writingSurface) return;
  const page = getCurrentPage();
  if (page && page.locked) return;

  updateWritingSurfacePadding();

  const runAlignment = () => {
    if (!DOM.writingSurface) return;
    const draftBox = document.getElementById('draft-box');
    if (!draftBox) return;

    const lastTarget = getActiveTextBottomElement();
    if (!lastTarget) return;

    const draftRect = draftBox.getBoundingClientRect();
    const targetRect = lastTarget.getBoundingClientRect();

    if (!targetRect || (targetRect.top === 0 && targetRect.bottom === 0)) return;

    const isMobile = window.innerWidth <= 600;
    const targetGap = isMobile ? 12 : 16;

    const desiredBottom = draftRect.top - targetGap;
    const currentBottom = targetRect.bottom;
    const delta = currentBottom - desiredBottom;

    if (Math.abs(delta) > 0.5) {
      const currentScroll = DOM.writingSurface.scrollTop;
      const maxScroll = DOM.writingSurface.scrollHeight - DOM.writingSurface.clientHeight;
      const newScrollTop = Math.min(maxScroll, Math.max(0, currentScroll + delta));

      DOM.writingSurface.scrollTo({
        top: newScrollTop,
        behavior: smooth ? 'smooth' : 'auto'
      });
    }
  };

  requestAnimationFrame(runAlignment);
  if (smooth) {
    setTimeout(runAlignment, 120);
    setTimeout(runAlignment, 250);
  }
}

function adjustDraftInputHeight() {
  if (!DOM.draftInput) return;
  DOM.draftInput.style.height = 'auto';
  const singleRowHeight = 28;
  const newHeight = Math.max(Math.ceil(DOM.draftInput.scrollHeight), singleRowHeight);
  DOM.draftInput.style.height = `${newHeight}px`;

  if (DOM.draftInputBackdrop) {
    DOM.draftInputBackdrop.scrollTop = DOM.draftInput.scrollTop;
  }

  updateWritingSurfacePadding();
}

function updateCharCounter() {
  if (!DOM.draftInput || !DOM.charCounter) return;
  const len = DOM.draftInput.value.length;
  const max = state.settings.maxChars;

  DOM.charCounter.textContent = `${len} / ${max}`;
  DOM.charCounter.className = 'char-counter';

  if (len > max) {
    DOM.charCounter.classList.add('full');
    DOM.charCounter.style.color = '#ff6b6b';
    if (DOM.btnCommit) DOM.btnCommit.disabled = true;
  } else {
    DOM.charCounter.style.color = '';
    if (DOM.btnCommit) DOM.btnCommit.disabled = false;
    if (len === max) {
      DOM.charCounter.classList.add('full');
    } else if (len >= max * 0.85) {
      DOM.charCounter.classList.add('near');
    }
  }

  if (DOM.draftInputBackdrop) {
    const rawVal = DOM.draftInput.value;
    let htmlVal = '';
    if (len > max) {
      let validPart = rawVal.substring(0, max);
      let overPart = rawVal.substring(max);
      validPart = validPart.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      overPart = overPart.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      htmlVal = validPart + '<span class="over-limit">' + overPart + '</span>';
    } else {
      htmlVal = rawVal.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }
    if (rawVal.endsWith('\n')) {
      htmlVal += '\n&#8203;';
    }
    DOM.draftInputBackdrop.innerHTML = htmlVal;
  }

  adjustDraftInputHeight();
}

// ─── RENDERING & UI SYNC ────────────────────────────────────

function renderAll(lastChunkIsNew = false) {
  applyTheme();
  applyFont();
  updateCommitHint();
  renderBookSlotsDropdown();
  renderSidebarPages();
  renderActivePage(lastChunkIsNew);
  updateStats();
  updateCharCounter();
  updateStationControls();
  renderUserUI();
  updateOfflineModeUI();
  syncWriterScrollbarWidth();
}

function renderBookSlotsDropdown() {
  if (!DOM.selectBookSlot) return;
  DOM.selectBookSlot.innerHTML = '';
  state.books.forEach(book => {
    const opt = document.createElement('option');
    opt.value = book.id;
    opt.textContent = `${book.title} (${getBookTotalWordCount(book)}w)`;
    if (book.id === state.activeBookId) opt.selected = true;
    DOM.selectBookSlot.appendChild(opt);
  });
}

function renderSidebarPages() {
  if (!DOM.pagesList) return;
  DOM.pagesList.innerHTML = '';
  const book = getActiveBook();
  if (!book) return;

  book.pages.forEach(page => {
    const li = document.createElement('li');
    li.dataset.pageId = page.id;
    li.className = page.id === state.currentPageId ? 'active' : '';
    const words = getPageWordCount(page);
    const descText = (page.description && page.description.trim()) ? page.description.trim() : '';

    if (descText) {
      li.innerHTML = `
        <div class="page-item-main has-title">
          <div class="page-item-header">
            <span>${page.locked ? '🔒' : '✍️'}</span>
            <span class="page-item-title page-item-dominant-title" title="${escapeHtml(descText)}">${escapeHtml(descText)}</span>
          </div>
          <span class="page-item-subtitle">Page ${page.number}</span>
        </div>
        <div class="page-item-actions">
          <button class="btn-edit-page-desc" title="Edit description / chapter label" aria-label="Edit description for page ${page.number}">✏️</button>
          <span class="page-badge">${words}w</span>
        </div>
      `;
    } else {
      li.innerHTML = `
        <div class="page-item-main">
          <div class="page-item-header">
            <span>${page.locked ? '🔒' : '✍️'}</span>
            <span class="page-item-title">Page ${page.number}</span>
          </div>
        </div>
        <div class="page-item-actions">
          <button class="btn-edit-page-desc" title="Edit description / chapter label" aria-label="Edit description for page ${page.number}">✏️</button>
          <span class="page-badge">${words}w</span>
        </div>
      `;
    }

    // Click on page item selects page and resumes drafting
    li.onclick = (e) => {
      // If clicking the edit button, do not close overlay
      if (e.target.closest('.btn-edit-page-desc')) {
        e.stopPropagation();
        openPageDescModal(page.id);
        return;
      }
      state.currentPageId = page.id;
      saveStorage();
      renderAll(false);
      closeOverlay();
    };

    const btnEdit = li.querySelector('.btn-edit-page-desc');
    if (btnEdit) {
      btnEdit.onclick = (e) => {
        e.stopPropagation();
        openPageDescModal(page.id);
      };
    }

    DOM.pagesList.appendChild(li);
  });
}

function updateSidebarActivePageBadge(pageId, newWordCount) {
  if (!DOM.pagesList || !pageId) return;
  const item = DOM.pagesList.querySelector(`li[data-page-id="${pageId}"]`);
  if (item) {
    const badge = item.querySelector('.page-badge');
    if (badge) {
      badge.textContent = `${newWordCount}w`;
    }
  }
}

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/[&<>"']/g, m => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[m]));
}

// ─── PAGE DESCRIPTION MODAL LOGIC ─────────────────────────────

let targetPageDescId = null;

function openPageDescModal(pageId) {
  const book = getActiveBook();
  if (!book) return;
  const page = book.pages.find(p => p.id === pageId);
  if (!page) return;

  targetPageDescId = pageId;

  if (DOM.pageDescModalTitle) {
    DOM.pageDescModalTitle.textContent = `Page ${page.number} Description`;
  }
  if (DOM.pageDescModalSubtitle) {
    DOM.pageDescModalSubtitle.textContent = `Assign a custom chapter or section label for Page ${page.number} (e.g., "Chapter 1", "Prologue", "Act I"):`;
  }
  if (DOM.inputPageDesc) {
    DOM.inputPageDesc.value = page.description || '';
  }

  if (DOM.pageDescModal) {
    DOM.pageDescModal.classList.remove('hidden');
    setTimeout(() => {
      if (DOM.inputPageDesc) {
        DOM.inputPageDesc.focus();
        DOM.inputPageDesc.select();
      }
    }, 50);
  }
}

function closePageDescModal() {
  if (DOM.pageDescModal) {
    DOM.pageDescModal.classList.add('hidden');
  }
  targetPageDescId = null;
}

function savePageDescModal() {
  if (!targetPageDescId) {
    closePageDescModal();
    return;
  }
  const book = getActiveBook();
  if (!book) {
    closePageDescModal();
    return;
  }
  const page = book.pages.find(p => p.id === targetPageDescId);
  if (!page) {
    closePageDescModal();
    return;
  }

  book.updatedAt = page.updatedAt = Date.now();
  const val = DOM.inputPageDesc ? DOM.inputPageDesc.value.trim() : '';
  if (val) {
    page.description = val;
    showToast(`Page ${page.number} labeled "${val}"`);
  } else {
    delete page.description;
    showToast(`Cleared description for Page ${page.number}`);
  }

  saveStorage();
  renderSidebarPages();
  renderActivePage(false);
  closePageDescModal();
}

function clearPageDescModal() {
  if (!targetPageDescId) {
    closePageDescModal();
    return;
  }
  const book = getActiveBook();
  if (!book) {
    closePageDescModal();
    return;
  }
  const page = book.pages.find(p => p.id === targetPageDescId);
  if (page) {
    delete page.description;
    book.updatedAt = page.updatedAt = Date.now();
    saveStorage();
    renderSidebarPages();
    renderActivePage(false);
    showToast(`Cleared description for Page ${page.number}`);
  }
  closePageDescModal();
}

// ─── MANUSCRIPT SEARCH LOGIC ───────────────────────────────────

async function performBookSearch(query) {
  const q = (query || '').trim();
  if (!q) {
    if (DOM.btnClearBookSearch) DOM.btnClearBookSearch.classList.add('hidden');
    return;
  }

  if (DOM.btnClearBookSearch) DOM.btnClearBookSearch.classList.remove('hidden');

  const book = getActiveBook();
  if (!book) return;

  try {
    const searchData = await TextWorkerBridge.searchManuscript(book, q);

    // Group matches by page
    const pageMap = new Map();
    (searchData.matches || []).forEach(m => {
      if (!pageMap.has(m.pageId)) {
        pageMap.set(m.pageId, {
          pageId: m.pageId,
          pageNumber: m.pageNumber,
          pageDescription: m.pageDescription || '',
          snippets: [],
          descMatch: false
        });
      }
      const pageEntry = pageMap.get(m.pageId);
      if (pageEntry.snippets.length < 3) {
        pageEntry.snippets.push({
          text: m.fullSnippet || `${m.beforeSnippet || ''}${m.matchText || q}${m.afterSnippet || ''}`,
          matchTerm: m.matchText || q
        });
      }
    });

    // Also match page descriptions
    const lowerQ = q.toLowerCase();
    book.pages.forEach(p => {
      if (p.description && p.description.toLowerCase().includes(lowerQ)) {
        if (!pageMap.has(p.id)) {
          pageMap.set(p.id, {
            pageId: p.id,
            pageNumber: p.number,
            pageDescription: p.description,
            snippets: [],
            descMatch: true
          });
        } else {
          pageMap.get(p.id).descMatch = true;
        }
      }
    });

    const results = Array.from(pageMap.values());
    openSearchResultsModal(q, results);
  } catch (err) {
    console.warn('[Search] Error in off-thread search, fallback active:', err);
    // In-thread fallback
    const fallbackData = TextWorkerBridge.fallback('SEARCH_MANUSCRIPT', { book, query: q });
    const results = (fallbackData && fallbackData.matches) ? fallbackData.matches : [];
    openSearchResultsModal(q, results);
  }
}

function openSearchResultsModal(query, results) {
  if (!DOM.searchResultsModal) return;

  if (DOM.searchModalTitle) {
    const book = getActiveBook();
    DOM.searchModalTitle.textContent = `Search in "${book ? book.title : 'Current Book'}"`;
  }

  if (DOM.inputModalSearch) {
    DOM.inputModalSearch.value = query;
  }

  if (DOM.searchResultsCountBadge) {
    DOM.searchResultsCountBadge.textContent = `${results.length} page${results.length === 1 ? '' : 's'} matched`;
  }

  if (DOM.searchResultsList) {
    DOM.searchResultsList.innerHTML = '';

    if (results.length === 0) {
      if (DOM.searchEmptyState) DOM.searchEmptyState.classList.remove('hidden');
    } else {
      if (DOM.searchEmptyState) DOM.searchEmptyState.classList.add('hidden');

      results.forEach(res => {
        const li = document.createElement('li');
        li.className = 'search-result-item';

        let snippetHtml = '';
        if (res.snippets && res.snippets.length > 0) {
          snippetHtml = '<div class="search-result-snippets">' + res.snippets.map(s => {
            const escaped = escapeHtml(s.text);
            const regex = new RegExp(escapeRegExp(escapeHtml(query)), 'gi');
            const highlighted = escaped.replace(regex, match => `<mark>${match}</mark>`);
            return `<div class="search-result-snippet">${highlighted}</div>`;
          }).join('') + '</div>';
        } else if (res.descMatch) {
          snippetHtml = `<div class="search-result-snippet" style="font-style:italic; color:#88bbff;">Matched in page description: "${escapeHtml(res.pageDescription)}"</div>`;
        }

        const pageDesc = res.pageDescription ? res.pageDescription.trim() : '';
        li.innerHTML = `
          <div class="search-result-item-header">
            <span class="search-result-page-label">
              <span>📄</span>
              ${pageDesc ? `<strong class="search-result-page-title">${escapeHtml(pageDesc)}</strong><span class="search-result-page-sub">Page ${res.pageNumber}</span>` : `Page ${res.pageNumber}`}
            </span>
            <span class="search-result-matches-count">Jump to Page →</span>
          </div>
          ${snippetHtml}
        `;

        li.onclick = () => {
          state.currentPageId = res.pageId;
          renderAll(false);
          closeSearchResultsModal();
          closeOverlay();
          showToast(`Navigated to Page ${res.pageNumber}${res.pageDescription ? ` (${res.pageDescription})` : ''}`);
        };

        DOM.searchResultsList.appendChild(li);
      });
    }
  }

  DOM.searchResultsModal.classList.remove('hidden');
  setTimeout(() => {
    if (DOM.inputModalSearch) {
      DOM.inputModalSearch.focus();
      DOM.inputModalSearch.select();
    }
  }, 50);
}

function closeSearchResultsModal() {
  if (DOM.searchResultsModal) {
    DOM.searchResultsModal.classList.add('hidden');
  }
}

// ─── MANUSCRIPT READABILITY & ANALYSIS (OFF-THREAD WORKER) ───

async function openAnalysisModal() {
  if (!DOM.analysisModal) return;
  const book = getActiveBook();
  if (!book) return;

  DOM.analysisModal.classList.remove('hidden');
  if (DOM.analysisModalTitle) {
    DOM.analysisModalTitle.textContent = `Analysis: "${book.title}"`;
  }
  if (DOM.analysisFleschScore) DOM.analysisFleschScore.textContent = '...';
  if (DOM.analysisFleschLabel) DOM.analysisFleschLabel.textContent = 'Analyzing off-thread in Web Worker...';

  try {
    const analysis = await TextWorkerBridge.analyzeManuscript(book, state.settings.wordsPerPage || 300);
    renderAnalysisData(analysis);
  } catch (err) {
    console.warn('[Analysis] Error computing analysis via worker, fallback active:', err);
    const fallback = TextWorkerBridge.fallback('ANALYZE_MANUSCRIPT', { book, wordsPerPage: state.settings.wordsPerPage || 300 });
    renderAnalysisData(fallback);
  }
}

function renderAnalysisData(analysis) {
  if (!analysis) return;
  if (DOM.analysisFleschScore) {
    DOM.analysisFleschScore.textContent = analysis.fleschReadingEase;
    DOM.analysisFleschScore.style.color = analysis.readingEaseColor || '#7ee896';
  }
  if (DOM.analysisFleschLabel) {
    DOM.analysisFleschLabel.textContent = analysis.readingEaseLabel || 'Standard';
  }
  if (DOM.analysisGradeLevel) {
    DOM.analysisGradeLevel.textContent = `Grade ${analysis.fleschGradeLevel || 0}`;
  }

  if (DOM.analysisStatWords) DOM.analysisStatWords.textContent = (analysis.totalWords || 0).toLocaleString();
  if (DOM.analysisStatChars) DOM.analysisStatChars.textContent = (analysis.totalCharsWithSpaces || 0).toLocaleString();
  if (DOM.analysisStatSentences) DOM.analysisStatSentences.textContent = (analysis.totalSentences || 0).toLocaleString();
  if (DOM.analysisStatParagraphs) DOM.analysisStatParagraphs.textContent = (analysis.totalParagraphs || 0).toLocaleString();
  if (DOM.analysisStatReadTime) DOM.analysisStatReadTime.textContent = `${analysis.readingTimeMinutes} min (${analysis.readingTimeSeconds}s)`;
  if (DOM.analysisStatSpeakTime) DOM.analysisStatSpeakTime.textContent = `${analysis.speakingTimeMinutes} min (${analysis.speakingTimeSeconds}s)`;
  if (DOM.analysisStatUniqueWords) DOM.analysisStatUniqueWords.textContent = `${(analysis.uniqueWordsCount || 0).toLocaleString()} (${analysis.lexicalDensity}% density)`;
  if (DOM.analysisStatWordsSentence) DOM.analysisStatWordsSentence.textContent = analysis.averageWordsPerSentence;

  if (DOM.analysisPagesCountBadge) {
    DOM.analysisPagesCountBadge.textContent = `${analysis.totalPages || 0} Pages (${analysis.averageWordsPerPage || 0} w/page avg)`;
  }

  if (DOM.analysisPagesBreakdownList) {
    DOM.analysisPagesBreakdownList.innerHTML = '';
    (analysis.pages || []).forEach(p => {
      const li = document.createElement('li');
      li.className = 'backup-inspect-book-row';
      li.style.cursor = 'pointer';
      li.title = 'Click to jump to this page';
      li.onclick = () => {
        state.currentPageId = p.pageId;
        saveStorage();
        renderAll();
        closeAnalysisModal();
      };

      const desc = p.description ? ` "${p.description}"` : '';
      li.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; width:100%;">
          <div>
            <strong style="color:#ffffff;">Page ${p.pageNumber}${desc}</strong>
            <div style="font-size:11px; color:#888; margin-top:2px;">
              ${p.words} words • ${p.characters} chars ${p.locked ? '• 🔒 Locked' : ''}
            </div>
          </div>
          <div style="text-align:right;">
            <span style="font-size:12px; font-weight:700; color:${p.progressPercent >= 100 ? '#7ee896' : '#e5a93b'};">
              ${p.progressPercent}% of target
            </span>
            <div style="font-size:10px; color:#666;">Target: ${p.targetWords}w</div>
          </div>
        </div>
      `;
      DOM.analysisPagesBreakdownList.appendChild(li);
    });
  }
}

function closeAnalysisModal() {
  if (DOM.analysisModal) DOM.analysisModal.classList.add('hidden');
}

function escapeRegExp(string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

let activeTypewriterTimer = null;

function cancelTypewriterAnimation() {
  if (activeTypewriterTimer) {
    clearTimeout(activeTypewriterTimer);
    activeTypewriterTimer = null;
  }
}

function appendChunkToInkStream(chunkItem) {
  if (!DOM.inkStream) return;
  const text = getChunkText(chunkItem);
  const ts = getChunkTimestamp(chunkItem);
  const timeStr = formatChunkTime(ts);
  const showTS = Boolean(state.settings.showTimestamps);

  const anchor = document.getElementById('ink-cursor-anchor');

  if (showTS) {
    const row = document.createElement('div');
    row.className = 'ink-chunk-row new-strike';

    const timeSpan = document.createElement('span');
    timeSpan.className = timeStr ? 'commit-timestamp' : 'commit-timestamp muted';
    timeSpan.textContent = timeStr || '—';
    if (ts) timeSpan.title = `Committed at ${new Date(ts).toLocaleString()}`;
    row.appendChild(timeSpan);

    const textSpan = document.createElement('span');
    textSpan.className = 'ink-chunk';
    textSpan.textContent = text;
    row.appendChild(textSpan);

    if (anchor) DOM.inkStream.insertBefore(row, anchor);
    else DOM.inkStream.appendChild(row);
  } else {
    const span = document.createElement('span');
    span.className = 'ink-chunk new-strike';
    span.textContent = text;

    if (anchor) DOM.inkStream.insertBefore(span, anchor);
    else DOM.inkStream.appendChild(span);
  }

  const ghost = document.getElementById('ink-ghost');
  if (ghost) ghost.textContent = '';
}

function renderActivePage(lastChunkIsNew = false) {
  cancelTypewriterAnimation();
  const book = getActiveBook();
  const page = getCurrentPage();
  if (!page || !book) {
    if (DOM.inkStream) DOM.inkStream.innerHTML = '';
    if (DOM.pageHeaderInfo) DOM.pageHeaderInfo.textContent = '';
    const pageSheetHeader = document.getElementById('page-sheet-header');
    if (pageSheetHeader) pageSheetHeader.remove();
    return;
  }

  const pageChanged = lastRenderedPageId !== page.id;
  lastRenderedPageId = page.id;

  const totalPages = book.pages.length;
  const desc = (page.description && page.description.trim()) ? page.description.trim() : '';
  if (DOM.pageHeaderInfo) {
    if (desc) {
      DOM.pageHeaderInfo.innerHTML = `<span class="page-meta-dominant-title" title="${escapeHtml(desc)}">${escapeHtml(desc)}</span> <span class="page-meta-sub">Page ${page.number}/${totalPages}</span> • ${escapeHtml(book.title)}${page.locked ? ' (Locked)' : ''}`;
    } else {
      DOM.pageHeaderInfo.textContent = `Page ${page.number}/${totalPages} • ${book.title}${page.locked ? ' (Locked)' : ''}`;
    }
  }

  let pageSheetHeader = document.getElementById('page-sheet-header');
  if (!pageSheetHeader && DOM.pageSheet) {
    pageSheetHeader = document.createElement('div');
    pageSheetHeader.id = 'page-sheet-header';
    DOM.pageSheet.insertBefore(pageSheetHeader, DOM.pageSheet.firstChild);
  }
  if (pageSheetHeader) {
    if (desc) {
      pageSheetHeader.className = 'page-sheet-header has-title';
      pageSheetHeader.innerHTML = `<h2 class="page-sheet-title">${escapeHtml(desc)}</h2><div class="page-sheet-subtitle">Page ${page.number}</div>`;
    } else {
      pageSheetHeader.className = 'page-sheet-header';
      pageSheetHeader.innerHTML = `<div class="page-sheet-subtitle">Page ${page.number}</div>`;
    }
  }

  const showTS = Boolean(state.settings.showTimestamps);

  if (DOM.pageSheet) {
    DOM.pageSheet.classList.toggle('is-locked', Boolean(page.locked));
    DOM.pageSheet.classList.toggle('has-timestamps', showTS);
  }

  // Render Previous Page Ghost Context (for continuity in long manuscripts/novels)
  if (DOM.prevPageGhost) {
    const showGhost = Boolean(state.settings.prevPageGhost) && !page.locked && page.number > 1;
    if (showGhost) {
      const prevPage = book.pages.find(p => p.number === page.number - 1);
      if (prevPage && prevPage.chunks && prevPage.chunks.length > 0) {
        const fullPrevText = prevPage.chunks.map(c => getChunkText(c)).join('').trim();
        if (fullPrevText) {
          // Extract the last 1-2 sentences (up to ~180 chars)
          const sentences = fullPrevText.match(/[^.!?]+[.!?]+(?:\s+|$)/g) || [fullPrevText];
          const tail = sentences.slice(-2).join('').trim() || fullPrevText.slice(-180);
          DOM.prevPageGhost.textContent = `... ${tail}`;
          DOM.prevPageGhost.title = `Context from Page ${prevPage.number}`;
          DOM.prevPageGhost.classList.remove('hidden');
        } else {
          DOM.prevPageGhost.classList.add('hidden');
        }
      } else {
        DOM.prevPageGhost.classList.add('hidden');
      }
    } else {
      DOM.prevPageGhost.classList.add('hidden');
    }
  }

  if (DOM.inkStream) {
    DOM.inkStream.innerHTML = '';
    DOM.inkStream.classList.toggle('has-timestamps', showTS);

    const count = page.chunks.length;
    const isAnimated = lastChunkIsNew && Boolean(state.settings.typewriterAnim) && count > 0;
    let animatedTextElem = null;
    let animatedFullText = '';

    page.chunks.forEach((chunkItem, idx) => {
      const text = getChunkText(chunkItem);
      const ts = getChunkTimestamp(chunkItem);
      const timeStr = formatChunkTime(ts);
      const isLastNewChunk = isAnimated && (idx === count - 1);

      if (showTS) {
        const row = document.createElement('div');
        row.className = 'ink-chunk-row';
        if (lastChunkIsNew && idx === count - 1) {
          row.classList.add('new-strike');
        }

        const timeSpan = document.createElement('span');
        timeSpan.className = timeStr ? 'commit-timestamp' : 'commit-timestamp muted';
        timeSpan.textContent = timeStr || '—';
        if (ts) {
          timeSpan.title = `Committed at ${new Date(ts).toLocaleString()}`;
        }
        row.appendChild(timeSpan);

        const textSpan = document.createElement('span');
        textSpan.className = 'ink-chunk';
        if (isLastNewChunk) {
          textSpan.textContent = '';
          animatedTextElem = textSpan;
          animatedFullText = text;
        } else {
          textSpan.textContent = text;
        }
        row.appendChild(textSpan);

        DOM.inkStream.appendChild(row);
      } else {
        const span = document.createElement('span');
        span.className = 'ink-chunk';
        if (lastChunkIsNew && idx === count - 1) {
          span.classList.add('new-strike');
        }
        if (isLastNewChunk) {
          span.textContent = '';
          animatedTextElem = span;
          animatedFullText = text;
        } else {
          span.textContent = text;
        }
        DOM.inkStream.appendChild(span);
      }
    });

    if (!page.locked) {
      const anchor = document.createElement('span');
      anchor.id = 'ink-cursor-anchor';
      DOM.inkStream.appendChild(anchor);

      const ghost = document.createElement('span');
      ghost.id = 'ink-ghost';
      ghost.className = 'ink-ghost';
      ghost.textContent = state.buffer || '';
      DOM.inkStream.appendChild(ghost);

      const cursor = document.createElement('span');
      cursor.className = 'ink-cursor';
      cursor.id = 'ink-cursor';
      DOM.inkStream.appendChild(cursor);
    }

    if (isAnimated && animatedTextElem && animatedFullText) {
      const snapshots = (lastCommittedReplay.snapshots && lastCommittedReplay.snapshots.length > 0)
        ? lastCommittedReplay.snapshots
        : null;
      const wpm = lastCommittedReplay.wpm || 0;
      const replaySpeed = Math.min(10, Math.max(1, parseInt(state.settings.replaySpeed, 10) || 1));

      if (snapshots && snapshots.length > 0) {
        let stepIdx = 0;

        function replayNextSnapshot() {
          if (stepIdx < snapshots.length) {
            const snap = snapshots[stepIdx];
            stepIdx++;
            animatedTextElem.textContent = snap.text;
            playKeyClickSound();

            if (DOM.writingSurface) {
              scrollToPageBottom(false);
            }
            updateDraftInputCursorAlignment();

            const rawDelay = (stepIdx < snapshots.length) ? snapshots[stepIdx].delay : 0;
            const nextDelay = rawDelay > 0 ? Math.max(1, Math.round(rawDelay / replaySpeed)) : 0;
            activeTypewriterTimer = setTimeout(replayNextSnapshot, nextDelay);
          } else {
            activeTypewriterTimer = null;
            animatedTextElem.textContent = animatedFullText;
            updateDraftInputCursorAlignment();
            playCarriageReturnBell();
            if (DOM.writingSurface) {
              scrollToPageBottom(true);
            }
            if (wpm > 0) {
              const speedTag = replaySpeed > 1 ? ` (${replaySpeed}x replay)` : '';
              showToast(`⚡ Committed at ${wpm} WPM!${speedTag}`);
            }
          }
        }

        replayNextSnapshot();
      } else {
        let charIndex = 0;
        const totalChars = animatedFullText.length;

        function typeNextChar() {
          if (charIndex < totalChars) {
            charIndex++;
            animatedTextElem.textContent = animatedFullText.substring(0, charIndex);
            playKeyClickSound();

            if (DOM.writingSurface) {
              scrollToPageBottom(false);
            }
            updateDraftInputCursorAlignment();

            const rawDelay = 35 + Math.floor(Math.random() * 25);
            const delay = Math.max(1, Math.round(rawDelay / replaySpeed));
            activeTypewriterTimer = setTimeout(typeNextChar, delay);
          } else {
            activeTypewriterTimer = null;
            animatedTextElem.textContent = animatedFullText;
            updateDraftInputCursorAlignment();
            playCarriageReturnBell();
            if (DOM.writingSurface) {
              scrollToPageBottom(true);
            }
            if (wpm > 0) {
              const speedTag = replaySpeed > 1 ? ` (${replaySpeed}x replay)` : '';
              showToast(`⚡ Committed at ${wpm} WPM!${speedTag}`);
            }
          }
        }

        typeNextChar();
      }
    }
  }

  if (DOM.writingSurface) {
    requestAnimationFrame(() => {
      if (pageChanged) {
        if (page.locked) {
          DOM.writingSurface.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          scrollToPageBottom(true);
        }
      } else if (lastChunkIsNew && !page.locked) {
        scrollToPageBottom(true);
      }
      updateDraftInputCursorAlignment();
    });
  }

  const draftOverlay = document.getElementById('draft-overlay');
  const lockedOverlay = DOM.lockedPageOverlay || document.getElementById('locked-page-overlay');
  if (page.locked) {
    if (draftOverlay) draftOverlay.classList.add('hidden');
    if (lockedOverlay) {
      lockedOverlay.classList.remove('hidden');
      if (DOM.lockedStatusText) {
        if (desc) {
          DOM.lockedStatusText.innerHTML = `🔒 <strong class="locked-page-title">${escapeHtml(desc)}</strong> <span class="locked-page-sub">(Page ${page.number})</span>`;
        } else {
          DOM.lockedStatusText.textContent = `🔒 Page ${page.number} (Locked)`;
        }
      }
    }
  } else {
    if (draftOverlay) draftOverlay.classList.remove('hidden');
    if (lockedOverlay) lockedOverlay.classList.add('hidden');
  }
}

function syncWriterScrollbarWidth() {
  const ws = DOM.writingSurface || document.getElementById('writing-surface');
  if (!ws) return;
  const sbw = ws.offsetWidth - ws.clientWidth;
  document.documentElement.style.setProperty('--ws-scrollbar-w', `${sbw}px`);
}

function updateDraftInputCursorAlignment() {
  if (!DOM.draftInput) return;

  // On small mobile screens (such as portrait iPhone / phones <= 600px),
  // keep text aligned cleanly without horizontal indent offset to prevent text truncation
  if (window.innerWidth <= 600) {
    DOM.draftInput.style.textIndent = '0px';
    DOM.draftInput.style.paddingLeft = '0px';
    if (DOM.draftInputBackdrop) {
      DOM.draftInputBackdrop.style.textIndent = '0px';
      DOM.draftInputBackdrop.style.paddingLeft = '0px';
    }
    return;
  }

  const inkCursor = document.getElementById('ink-cursor-anchor') || document.getElementById('ink-cursor');
  if (!inkCursor || !DOM.pageSheet || !DOM.draftBox) return;

  const pageRect = DOM.pageSheet.getBoundingClientRect();
  const cursorRect = inkCursor.getBoundingClientRect();
  const draftBoxRect = DOM.draftBox.getBoundingClientRect();

  if (!pageRect.width || !cursorRect.height) return;

  // Measure X position of inkCursor relative to draft box text inner padding (20px)
  const cursorX = cursorRect.left - (draftBoxRect.left + 20);

  const indentPx = Math.max(0, cursorX);

  DOM.draftInput.style.textIndent = `${indentPx}px`;
  DOM.draftInput.style.paddingLeft = '0px';
  if (DOM.draftInputBackdrop) {
    DOM.draftInputBackdrop.style.textIndent = `${indentPx}px`;
    DOM.draftInputBackdrop.style.paddingLeft = '0px';
  }
  setTimeout(() => {
    adjustDraftInputHeight();
  }, 200);
}

function updatePageWordCounter() {
  if (!DOM.pageWordCounter) return;
  const page = getCurrentPage();
  const currentWords = page ? getPageWordCount(page) : 0;
  const targetWords = state.settings.wordsPerPage || 300;
  DOM.pageWordCounter.textContent = `${currentWords} / ${targetWords}`;
}

function updateStats() {
  const book = getActiveBook();
  if (DOM.statTotalWords) DOM.statTotalWords.textContent = getBookTotalWordCount(book);
  if (DOM.statTotalPages) DOM.statTotalPages.textContent = book ? book.pages.length : 0;
  if (DOM.statTotalBooks) DOM.statTotalBooks.textContent = state.books.length;
  updatePageWordCounter();
  updateBookProgressUI();
}

function applyTheme() {
  document.body.className = document.body.className.replace(/\btheme-\S+/g, '');
  document.body.classList.add(`theme-${state.settings.theme}`);
  if (DOM.settingTheme) DOM.settingTheme.value = state.settings.theme;
}

function applyFont() {
  document.body.className = document.body.className.replace(/\bfont-\S+/g, '');
  document.body.classList.add(`font-${state.settings.font}`);
  if (DOM.settingFont) DOM.settingFont.value = state.settings.font;
}

function applySettingsUI() {
  if (DOM.settingMaxChars) DOM.settingMaxChars.value = state.settings.maxChars || 200;
  if (DOM.settingWordsPerPage) DOM.settingWordsPerPage.value = state.settings.wordsPerPage || 300;
  if (DOM.settingTheme) DOM.settingTheme.value = state.settings.theme || 'cream';
  if (DOM.settingFont) DOM.settingFont.value = state.settings.font || 'courier';
  if (DOM.settingCommitKey) DOM.settingCommitKey.value = state.settings.commitKey || 'ctrl-enter';
  if (DOM.settingVolume) DOM.settingVolume.value = (state.settings.volume !== undefined) ? state.settings.volume : 50;
  if (DOM.btnSoundToggle) DOM.btnSoundToggle.textContent = state.settings.soundEnabled ? '🔊' : '🔇';
  if (DOM.settingTypewriterAnim) DOM.settingTypewriterAnim.checked = Boolean(state.settings.typewriterAnim);
  if (DOM.settingReplaySpeed) {
    const spd = Math.min(10, Math.max(1, parseInt(state.settings.replaySpeed, 10) || 1));
    DOM.settingReplaySpeed.value = spd;
    if (DOM.replaySpeedVal) {
      DOM.replaySpeedVal.textContent = `${spd}x${spd === 1 ? ' (Default)' : ''}`;
    }
    document.querySelectorAll('.replay-speed-tick').forEach(tick => {
      tick.classList.toggle('active', parseInt(tick.dataset.speed, 10) === spd);
    });
  }
  if (DOM.settingReplaySpeedRow) {
    DOM.settingReplaySpeedRow.classList.toggle('is-disabled', !Boolean(state.settings.typewriterAnim));
  }
  if (DOM.settingAutoSpace) DOM.settingAutoSpace.checked = Boolean(state.settings.autoAddSpace);
  if (DOM.settingShowTimestamps) DOM.settingShowTimestamps.checked = Boolean(state.settings.showTimestamps);
  if (DOM.btnToggleTimestamps) DOM.btnToggleTimestamps.classList.toggle('active', Boolean(state.settings.showTimestamps));
  if (DOM.settingPrevPageGhost) DOM.settingPrevPageGhost.checked = Boolean(state.settings.prevPageGhost);
  if (DOM.settingShowFinishProjection) DOM.settingShowFinishProjection.checked = Boolean(state.settings.showFinishProjection);
  if (DOM.settingShowGhostRace) DOM.settingShowGhostRace.checked = Boolean(state.settings.showGhostRace);
  if (DOM.settingFocusMode) DOM.settingFocusMode.checked = Boolean(state.settings.focusMode);
  document.body.classList.toggle('focus-mode', Boolean(state.settings.focusMode));
  updateCommitHint();
  updateOfflineModeUI();
}

let toastDismissTimer = null;
let topSyncTimer = null;

function showTopSyncNotification(msg = "Synced with Firestore") {
  if (!DOM.syncToast) return;
  if (DOM.syncToastMsg) DOM.syncToastMsg.textContent = msg;
  DOM.syncToast.classList.add('show');
  if (topSyncTimer) clearTimeout(topSyncTimer);
  topSyncTimer = setTimeout(() => {
    if (DOM.syncToast) DOM.syncToast.classList.remove('show');
  }, 2400);
}

function showToast(msg) {
  if (!DOM.toast) return;
  DOM.toast.textContent = msg;
  DOM.toast.classList.add('show');
  if (toastDismissTimer) clearTimeout(toastDismissTimer);
  toastDismissTimer = setTimeout(() => {
    DOM.toast.classList.remove('show');
  }, 2600);
}

// ─── EXPORT MECHANICS ───────────────────────────────────────

function compileManuscriptText(format = 'txt') {
  const book = getActiveBook();
  if (!book) return '';
  let fullText = `# ${book.title}\n\n`;
  book.pages.forEach(page => {
    const descSuffix = (page.description && page.description.trim()) ? ` (${page.description.trim()})` : '';
    if (format === 'md') fullText += `## Page ${page.number}${descSuffix}\n\n`;
    else fullText += `--- PAGE ${page.number}${descSuffix.toUpperCase()} ---\n\n`;
    const pageText = page.chunks.map(c => getChunkText(c)).join('');
    fullText += pageText + '\n\n';
  });
  return fullText.trim();
}

async function exportManuscript(format) {
  if (format === 'pdf') {
    await exportManuscriptPDF();
    return;
  }
  if (format === 'epub') {
    await exportManuscriptEPUB();
    return;
  }
  if (format === 'docx') {
    await exportBookDOCX();
    if (DOM.exportModal) DOM.exportModal.classList.add('hidden');
    return;
  }
  if (format === 'zip') {
    await exportAllBooksZip();
    return;
  }
  if (format === 'json') {
    exportSingleManuscriptJSON();
    return;
  }

  const book = getActiveBook();
  let content = '';

  if (TextWorkerBridge && TextWorkerBridge.worker) {
    try {
      content = await TextWorkerBridge.compileExport(book, format);
    } catch (e) {
      content = compileManuscriptText(format);
    }
  } else {
    content = compileManuscriptText(format);
  }

  const ext = format === 'md' ? 'md' : 'txt';
  const cleanTitle = (book ? book.title : 'manuscript').replace(/[^a-z0-9]/gi, '_').toLowerCase();
  const filename = `${cleanTitle}_${new Date().toISOString().slice(0, 10)}.${ext}`;

  triggerFileDownload(filename, content, 'text/plain;charset=utf-8');

  if (DOM.exportModal) DOM.exportModal.classList.add('hidden');
  showToast(`Exported ${filename}`);
  playCarriageReturnBell();
}

async function exportManuscriptPDF() {
  const jsPDFClass = (window.jspdf && window.jspdf.jsPDF) || window.jsPDF;
  if (!jsPDFClass) {
    showToast("PDF engine is initializing, please try again in a moment.");
    return;
  }

  const book = getActiveBook();
  const cleanTitle = (book ? book.title : 'manuscript').replace(/[^a-z0-9]/gi, '_').toLowerCase();
  const filename = `${cleanTitle}_${new Date().toISOString().slice(0, 10)}.pdf`;

  if (DOM.exportModal) DOM.exportModal.classList.add('hidden');
  if (DOM.saveDeviceModal) DOM.saveDeviceModal.classList.add('hidden');

  ExportProgress.show(`Exporting PDF: "${book ? book.title : 'Manuscript'}"`, "📄");

  try {
    const doc = new jsPDFClass({
      orientation: 'portrait',
      unit: 'pt',
      format: 'letter'
    });

    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 72; // Standard 1-inch manuscript margin
    const contentWidth = pageWidth - (margin * 2);
    const lineHeight = 18;
    const bottomLimit = pageHeight - margin;
    const showTS = Boolean(state.settings && state.settings.showTimestamps);

    const bookTitle = (book && book.title ? book.title : 'Untitled Book').trim();
    const dateStr = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
    const pages = (book && book.pages && book.pages.length > 0) ? book.pages : [{ number: 1, chunks: [] }];

    let pdfPageCount = 0;
    const totalPages = pages.length;

    function drawRunningHeader(page, isContinuation = false) {
      doc.setFont('courier', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(110, 110, 110);
      const headerTitle = bookTitle.toUpperCase() + (isContinuation ? ' (CONT.)' : '');
      doc.text(headerTitle, margin, 46);

      const headerDesc = (page && page.description && page.description.trim()) ? ` [${page.description.trim().toUpperCase()}]` : '';
      const headerRight = `PAGE ${page ? (page.number || 1) : 1}${headerDesc}`;
      const rightW = doc.getTextWidth(headerRight);
      doc.text(headerRight, pageWidth - margin - rightW, 46);

      doc.setDrawColor(210, 205, 195);
      doc.setLineWidth(0.75);
      doc.line(margin, 54, pageWidth - margin, 54);
    }

    // Process pages in asynchronous batches to prevent main-thread threadlocks
    for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
      const page = pages[pageIdx];
      const progressPercent = (pageIdx / totalPages) * 75;
      ExportProgress.update(progressPercent, `Formatting page ${pageIdx + 1} of ${totalPages}...`);
      await yieldToMain();

      if (pdfPageCount > 0) {
        doc.addPage();
      }
      pdfPageCount++;

      drawRunningHeader(page, false);

      let cursorY = margin + 14;

      // On Page 1, render Manuscript Title Banner
      if (pageIdx === 0) {
        doc.setFont('courier', 'bold');
        doc.setFontSize(18);
        doc.setTextColor(20, 20, 20);
        const titleLines = doc.splitTextToSize(bookTitle, contentWidth);
        titleLines.forEach(tLine => {
          doc.text(tLine, margin, cursorY);
          cursorY += 22;
        });

        doc.setFont('courier', 'normal');
        doc.setFontSize(9);
        doc.setTextColor(130, 125, 120);
        doc.text(`NOTE TO SELF MANUSCRIPT  •  ${dateStr.toUpperCase()}`, margin, cursorY);
        cursorY += 28;

        doc.setDrawColor(225, 220, 210);
        doc.setLineWidth(0.5);
        doc.line(margin, cursorY - 14, pageWidth - margin, cursorY - 14);
      }

      doc.setFont('courier', 'normal');
      doc.setFontSize(11);
      doc.setTextColor(28, 28, 28);

      const chunks = page.chunks || [];
      if (chunks.length === 0) {
        doc.setFont('courier', 'italic');
        doc.setTextColor(160, 160, 160);
        doc.text('[Empty Page]', margin, cursorY);
      } else {
        let lineCounter = 0;
        for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
          const chunkItem = chunks[cIdx];
          const text = getChunkText(chunkItem);
          const ts = getChunkTimestamp(chunkItem);
          const timeStr = formatChunkTime(ts);

          if (showTS && timeStr) {
            doc.setFont('courier', 'italic');
            doc.setFontSize(8.5);
            doc.setTextColor(140, 135, 130);
            if (cursorY + 14 > bottomLimit) {
              doc.addPage();
              pdfPageCount++;
              drawRunningHeader(page, true);
              cursorY = margin + 14;
            }
            doc.text(`[${timeStr}]`, margin, cursorY);
            cursorY += 13;
            doc.setFont('courier', 'normal');
            doc.setFontSize(11);
            doc.setTextColor(28, 28, 28);
          }

          const paragraphs = text.split('\n');
          for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
            const para = paragraphs[pIdx];
            if (para === '') {
              cursorY += lineHeight * 0.7;
              continue;
            }
            const lines = doc.splitTextToSize(para, contentWidth);
            for (let lIdx = 0; lIdx < lines.length; lIdx++) {
              const line = lines[lIdx];
              lineCounter++;
              if (lineCounter % 35 === 0) {
                await yieldToMain();
              }

              if (cursorY + lineHeight > bottomLimit) {
                doc.addPage();
                pdfPageCount++;
                drawRunningHeader(page, true);
                cursorY = margin + 14;
                doc.setFont('courier', 'normal');
                doc.setFontSize(11);
                doc.setTextColor(28, 28, 28);
              }
              doc.text(line, margin, cursorY);
              cursorY += lineHeight;
            }
            if (pIdx < paragraphs.length - 1) {
              cursorY += 4;
            }
          }
        }
      }
    }

    ExportProgress.update(85, "Generating PDF document blob...");
    await yieldToMain();

    const pdfBlob = doc.output('blob');
    ExportProgress.update(100, "Download starting!");

    triggerFileDownload(filename, pdfBlob, 'application/pdf');
    showToast(`Exported ${filename}`);
    playCarriageReturnBell();
    ExportProgress.hide(600);
  } catch (err) {
    console.error('PDF export failed:', err);
    ExportProgress.hide(0);
    showToast('Failed to export PDF: ' + (err.message || 'Unknown error'));
  }
}

function copyManuscriptToClipboard() {
  const content = compileManuscriptText('txt');
  navigator.clipboard.writeText(content).then(() => {
    if (DOM.exportModal) DOM.exportModal.classList.add('hidden');
    showToast("Manuscript copied to clipboard!");
  }).catch(() => {
    showToast("Failed to copy to clipboard.");
  });
}

// ─── CLOUD EXPORT (SHAREABLE DOWNLOAD LINK) ─────────────────
// Uploads the compiled manuscript to Firebase Storage under
// exports/{uid}/, records it in the `exports` Firestore collection,
// and surfaces a download URL anyone can open — no admin request,
// so signed-in writers (human or AI agent) can pull their own books
// out of the app directly. Entries are disposable: deleting one from
// the Admin page removes the file and retires the link.

let cloudExportBusy = false;

async function exportManuscriptToCloud(format) {
  if (cloudExportBusy) return;
  const book = getActiveBook();
  if (!book) {
    showToast('No active book to export.');
    return;
  }
  if (!currentUser || isAnonymousUser()) {
    showToast('Sign in with a verified account to use cloud export.');
    return;
  }
  if (!db || typeof firebase === 'undefined' || !firebase.storage) {
    showToast('Cloud export is unavailable right now.');
    return;
  }
  cloudExportBusy = true;
  const buttons = [DOM.btnCloudExportTxt, DOM.btnCloudExportMd, DOM.btnCloudExportJson].filter(Boolean);
  buttons.forEach(btn => { btn.disabled = true; });
  showToast('Uploading manuscript…');
  try {
    let content = '';
    if (format === 'json') {
      // Import-ready single_manuscript JSON (same payload the device
      // JSON export produces), so the recipient can import it straight
      // back into the app with pages, chunks and timestamps intact.
      content = JSON.stringify(buildSingleManuscriptExport(book), null, 2);
    } else if (TextWorkerBridge && TextWorkerBridge.worker) {
      try {
        content = await TextWorkerBridge.compileExport(book, format);
      } catch (e) {
        content = compileManuscriptText(format);
      }
    } else {
      content = compileManuscriptText(format);
    }
    const ext = format === 'json' ? 'json' : (format === 'md' ? 'md' : 'txt');
    const cleanTitle = (book.title || 'manuscript').replace(/[^a-z0-9]/gi, '_').toLowerCase();
    const fileName = `${cleanTitle}_${new Date().toISOString().slice(0, 10)}.${ext}`;
    const storagePath = `exports/${currentUser.uid}/${Date.now()}-${fileName}`;
    const blob = new Blob([content], { type: ext === 'json' ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8' });
    const storageRef = firebase.storage().ref().child(storagePath);
    await storageRef.put(blob);
    const downloadUrl = await storageRef.getDownloadURL();
    await db.collection('exports').add({
      ownerUid: currentUser.uid,
      bookId: book.id || '',
      bookTitle: book.title || 'Untitled',
      format: ext,
      fileName: fileName,
      sizeBytes: blob.size,
      storagePath: storagePath,
      downloadUrl: downloadUrl,
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    if (DOM.cloudExportResult) DOM.cloudExportResult.classList.remove('hidden');
    if (DOM.cloudExportLink) {
      DOM.cloudExportLink.value = downloadUrl;
      DOM.cloudExportLink.select();
    }
    try { await navigator.clipboard.writeText(downloadUrl); } catch (e) { /* link stays visible for manual copy */ }
    showToast('Cloud export ready — download link copied!');
    playCarriageReturnBell();
    // Keep the "Your stored exports" list current without a modal reopen.
    if (DOM.myCloudExportsList) loadMyCloudExports();
  } catch (err) {
    console.error('Cloud export failed:', err);
    showToast('Cloud export failed: ' + (err.message || 'Unknown error'));
  } finally {
    cloudExportBusy = false;
    buttons.forEach(btn => { btn.disabled = false; });
  }
}

function copyCloudExportLink() {
  const link = DOM.cloudExportLink ? DOM.cloudExportLink.value : '';
  if (!link) {
    showToast('No cloud export link yet.');
    return;
  }
  if (DOM.cloudExportLink) DOM.cloudExportLink.select();
  navigator.clipboard.writeText(link).then(() => {
    showToast('Download link copied!');
  }).catch(() => {
    showToast('Copy failed — select the link and copy it manually.');
  });
}

// Build the import-ready single_manuscript payload for a book: the same
// shape the device JSON export downloads, so any recipient can import
// the file straight back into the app (pages, chunks and per-chunk
// timestamps preserved). Used by the cloud JSON export.
function buildSingleManuscriptExport(book) {
  const migrated = migrateSingleBook(book);
  return {
    type: 'single_manuscript',
    version: CURRENT_SCHEMA_VERSION,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    book: migrated
  };
}

// "Your stored exports": lets a signed-in writer see the cloud exports
// they own, re-grab a download link, or delete one (which removes the
// Storage file and the /exports record, retiring the link). Rules only
// ever let a writer read/delete their own records; the Admin page is
// the all-users view for station admins.
let myCloudExportsUnsubscribe = null;

function loadMyCloudExports() {
  const list = DOM.myCloudExportsList;
  if (!list) return;
  if (myCloudExportsUnsubscribe) {
    myCloudExportsUnsubscribe();
    myCloudExportsUnsubscribe = null;
  }
  list.textContent = '';
  if (!currentUser || isAnonymousUser() || !db) {
    const note = document.createElement('p');
    note.className = 'station-admin-empty';
    note.textContent = 'Sign in with a verified account to see your stored cloud exports.';
    list.appendChild(note);
    return;
  }
  const loading = document.createElement('p');
  loading.className = 'station-admin-empty';
  loading.textContent = 'Loading your stored exports…';
  list.appendChild(loading);

  // Note: where + orderBy on different fields would need a composite
  // index; exports per writer are few, so sort client-side instead.
  myCloudExportsUnsubscribe = db.collection('exports')
    .where('ownerUid', '==', currentUser.uid)
    .limit(100)
    .onSnapshot(snapshot => {
      list.textContent = '';
      if (snapshot.empty) {
        const empty = document.createElement('p');
        empty.className = 'station-admin-empty';
        empty.textContent = 'No cloud exports yet. Upload one above and it will appear here.';
        list.appendChild(empty);
        return;
      }
      const rows = snapshot.docs.slice().sort((a, b) => {
        const ta = a.data().createdAt && a.data().createdAt.toMillis ? a.data().createdAt.toMillis() : 0;
        const tb = b.data().createdAt && b.data().createdAt.toMillis ? b.data().createdAt.toMillis() : 0;
        return tb - ta;
      });
      rows.forEach(doc => {
        const data = doc.data();
        const row = document.createElement('div');
        row.className = 'station-admin-row';
        const info = document.createElement('div');
        info.className = 'station-admin-row-info';
        const identity = document.createElement('strong');
        identity.textContent = data.fileName || data.bookTitle || 'Untitled export';
        const meta = document.createElement('span');
        const sizeKb = typeof data.sizeBytes === 'number' ? `${(data.sizeBytes / 1024).toFixed(1)} KB` : 'unknown size';
        meta.textContent = `${data.bookTitle || 'Untitled'} · .${data.format || 'txt'} · ${sizeKb} · ${formatStationDate(data.createdAt)}`;
        info.append(identity, meta);
        const actions = document.createElement('div');
        actions.className = 'station-admin-actions';
        const download = document.createElement('a');
        download.href = data.downloadUrl || '#';
        download.textContent = 'Download';
        download.target = '_blank';
        download.rel = 'noopener';
        const copyLink = document.createElement('button');
        copyLink.type = 'button';
        copyLink.textContent = 'Copy link';
        copyLink.onclick = () => {
          if (!data.downloadUrl) return;
          navigator.clipboard.writeText(data.downloadUrl).then(() => showToast('Download link copied!')).catch(() => showToast('Copy failed.'));
        };
        const del = document.createElement('button');
        del.type = 'button';
        del.textContent = 'Delete';
        del.onclick = async () => {
          if (!confirm(`Delete cloud export "${data.fileName || data.bookTitle || 'Untitled'}"? The download link will stop working.`)) return;
          try {
            if (data.storagePath && typeof firebase !== 'undefined' && firebase.storage) {
              await firebase.storage().ref().child(data.storagePath).delete();
            }
            await doc.ref.delete();
            showToast('Cloud export deleted.');
          } catch (err) {
            console.error('Cloud export delete failed:', err);
            showToast('Delete failed: ' + (err.message || 'Unknown error'));
          }
        };
        actions.append(download, copyLink, del);
        row.append(info, actions);
        list.appendChild(row);
      });
    }, err => {
      console.error('My cloud exports load failed:', err);
      list.textContent = '';
      const note = document.createElement('p');
      note.className = 'station-admin-empty';
      note.textContent = 'Could not load your stored exports.';
      list.appendChild(note);
    });
}

// ─── GOOGLE DRIVE REST API INTEGRATION ───────────────────────

async function uploadToGoogleDrive({ name, content, mimeType = 'text/plain', isDoc = false }) {
    if (isAnonymousUser()) {
      showToast('Google Drive is unavailable in guest mode.');
      return null;
    }
  const token = await getGoogleDriveToken();
  showToast(isDoc ? "Creating Google Doc..." : "Uploading to Google Drive...");

  const metadata = {
    name: name,
    mimeType: isDoc ? 'application/vnd.google-apps.document' : mimeType,
    description: 'Created by Note to Self'
  };

  const boundary = '-------314159265358979323846';
  const delimiter = "\r\n--" + boundary + "\r\n";
  const closeDelim = "\r\n--" + boundary + "--";

  const body =
    delimiter +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    JSON.stringify(metadata) +
    delimiter +
    'Content-Type: ' + (isDoc ? 'text/plain; charset=UTF-8' : mimeType) + '\r\n\r\n' +
    content +
    closeDelim;

  const response = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink,createdTime', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`
    },
    body: body
  });

  if (!response.ok) {
    if (response.status === 401) {
      googleAccessToken = null;
      setSafeSessionItem('google_drive_access_token', null);
      renderUserUI();
    }
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error?.message || `Google Drive error (${response.status})`);
  }

  return await response.json();
}

async function saveCurrentBookToDrive(asDoc = false) {
  const book = getActiveBook();
  if (!book) return;

  try {
    const rawContent = compileManuscriptText(asDoc ? 'txt' : 'txt');
    const cleanTitle = (book.title || 'manuscript').replace(/[^a-z0-9]/gi, '_');
    const fileName = asDoc 
      ? `${book.title} (Manuscript)`
      : `${cleanTitle}_${new Date().toISOString().slice(0, 10)}.txt`;

    const result = await uploadToGoogleDrive({
      name: fileName,
      content: rawContent,
      mimeType: 'text/plain',
      isDoc: asDoc
    });

    if (DOM.exportModal) DOM.exportModal.classList.add('hidden');
    showToast(`Saved "${result.name}" to Google Drive!`);
    
    // If open in new tab link is available, notify
    if (result.webViewLink) {
      console.log("Drive document created:", result.webViewLink);
    }
  } catch (err) {
    console.error("Save to Drive error:", err);
    showToast(`Google Drive: ${err.message || 'Failed to save.'}`);
  }
}

async function saveBackupToDrive() {
  try {
    const { books: migratedBooks } = migrateBooksSchema(state.books);
    const migratedSettings = migrateSettingsSchema(state.settings);

    const backupData = JSON.stringify({
      version: CURRENT_SCHEMA_VERSION,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      exportDate: new Date().toISOString(),
      sessionType: 'full_session_instance',
      books: migratedBooks,
      settings: migratedSettings
    }, null, 2);

    const fileName = `typewriter_full_session_${new Date().toISOString().slice(0, 10)}.json`;

    const result = await uploadToGoogleDrive({
      name: fileName,
      content: backupData,
      mimeType: 'application/json',
      isDoc: false
    });

    showToast(`Full session/instance backup saved to Google Drive as "${result.name}"!`);
  } catch (err) {
    console.error("Drive backup error:", err);
    showToast(`Google Drive backup: ${err.message || 'Failed to save.'}`);
  }
}

async function fetchDriveFiles() {
  const token = await getGoogleDriveToken();
  const url = `https://www.googleapis.com/drive/v3/files?spaces=drive&fields=files(id,name,mimeType,modifiedTime,size,webViewLink)&orderBy=modifiedTime%20desc&pageSize=50`;

  const response = await fetch(url, {
    headers: { 'Authorization': `Bearer ${token}` }
  });

  if (!response.ok) {
    if (response.status === 401) {
      googleAccessToken = null;
      setSafeSessionItem('google_drive_access_token', null);
      renderUserUI();
    }
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error?.message || `Failed to fetch files (${response.status})`);
  }

  const data = await response.json();
  return data.files || [];
}

let lastFetchedDriveFiles = [];

async function downloadDriveFileText(fileId, mimeType = '') {
  const token = await getGoogleDriveToken();
  const isDoc = mimeType === 'application/vnd.google-apps.document';
  const url = isDoc
    ? `https://www.googleapis.com/drive/v3/files/${fileId}/export?mimeType=text/plain`
    : `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`;

  const response = await fetch(url, {
    headers: { 'Authorization': `Bearer ${token}` }
  });

  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error?.message || `Failed to download file (${response.status})`);
  }

  return await response.text();
}

async function downloadDriveFileBinary(fileId) {
  const token = await getGoogleDriveToken();
  const response = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
    headers: { 'Authorization': `Bearer ${token}` }
  });

  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error?.message || `Failed to download binary file (${response.status})`);
  }

  return await response.arrayBuffer();
}

async function downloadDriveFile(fileId) {
  return await downloadDriveFileText(fileId);
}

async function deleteDriveFile(fileId, fileName) {
  if (!confirm(`Delete "${fileName}" from your Google Drive?`)) return;

  try {
    const token = await getGoogleDriveToken();
    const response = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${token}` }
    });

    if (response.ok || response.status === 204) {
      showToast(`Deleted "${fileName}" from Google Drive.`);
      refreshDriveFiles();
    } else {
      throw new Error(`Delete failed (${response.status})`);
    }
  } catch (err) {
    showToast(`Could not delete: ${err.message}`);
  }
}

async function restoreDriveBackup(fileId) {
  try {
    showToast("Downloading backup from Google Drive...");
    const raw = await downloadDriveFileText(fileId);
    const importedData = JSON.parse(raw);

    if (importedData && importedData.books && importedData.books.length > 0) {
      closeDriveModal();
      openBackupInspectModal(importedData, 'Google Drive');
    } else {
      showToast("Selected file is not a valid studio backup JSON.");
    }
  } catch (err) {
    console.error("Restore error:", err);
    showToast(`Failed to inspect backup: ${err.message}`);
  }
}

async function importDriveFileToSession(file) {
  if (!file || !file.id) return;

  try {
    showToast(`Importing "${file.name}" from Google Drive...`);
    
    const isEpub = /\.epub$/i.test(file.name) || file.mimeType === 'application/epub+zip';
    const isDoc = file.mimeType === 'application/vnd.google-apps.document';
    const isJson = file.name.endsWith('.json') || file.mimeType === 'application/json';

    if (isEpub) {
      const buffer = await downloadDriveFileBinary(file.id);
      const parsedBook = await parseEpubFile(buffer, file.name);
      addSingleManuscriptToSession(parsedBook, file.name);
      closeDriveModal();
      closeImportManuscriptModal();
      return;
    }

    const rawText = await downloadDriveFileText(file.id, file.mimeType);

    if (isJson) {
      const result = parseManuscriptFile(rawText, file.name);
      if (result.type === 'single') {
        addSingleManuscriptToSession(result.book, file.name);
        closeDriveModal();
        closeImportManuscriptModal();
      } else if (result.type === 'multiple') {
        closeDriveModal();
        showImportManuscriptPicker(result.books, file.name);
      }
      return;
    }

    // Google Doc, Plain Text (.txt), or Markdown (.md)
    const result = parseManuscriptFile(rawText, file.name);
    addSingleManuscriptToSession(result.book, file.name);
    closeDriveModal();
    closeImportManuscriptModal();
  } catch (err) {
    console.error("Import from Drive failed:", err);
    showToast(`Could not import: ${err.message || 'Unknown error'}`);
    alert(`Could not import "${file.name}" from Google Drive: ${err.message || 'Invalid format.'}`);
  }
}

function showDriveFilesImportPicker(files) {
  if (!DOM.importManuscriptModal) return;
  DOM.importManuscriptModal.classList.remove('hidden');

  if (DOM.importManuscriptTitle) {
    DOM.importManuscriptTitle.textContent = "Import from Google Drive";
  }
  if (DOM.importManuscriptDesc) {
    DOM.importManuscriptDesc.textContent = `Select a manuscript, document, or eBook from your Google Drive to add as a new book to your session:`;
  }
  if (DOM.btnImportAllToSession) {
    DOM.btnImportAllToSession.classList.add('hidden');
  }

  if (DOM.importManuscriptList) {
    DOM.importManuscriptList.innerHTML = '';
    files.forEach((f) => {
      const isDoc = f.mimeType === 'application/vnd.google-apps.document';
      const isEpub = f.name.endsWith('.epub') || f.mimeType === 'application/epub+zip';
      const isJson = f.name.endsWith('.json') || f.mimeType === 'application/json';
      const isBackup = isJson && (f.name.includes('session') || f.name.includes('backup'));
      const isMd = f.name.endsWith('.md') || f.mimeType === 'text/markdown';
      const icon = isDoc ? '📄' : isEpub ? '📚' : isBackup ? '💾' : isMd ? '📝' : isJson ? '📋' : '📄';
      const typeLabel = isDoc ? 'Google Doc' : isEpub ? 'EPUB eBook' : isBackup ? 'Session Backup' : isMd ? 'Markdown' : isJson ? 'JSON Manuscript' : 'Text File';
      const dateStr = f.modifiedTime ? new Date(f.modifiedTime).toLocaleDateString() : '';

      const li = document.createElement('li');
      li.className = 'backup-inspect-book-item';
      li.style.display = 'flex';
      li.style.justifyContent = 'space-between';
      li.style.alignItems = 'center';
      li.style.padding = '10px 14px';

      li.innerHTML = `
        <div class="backup-inspect-book-main">
          <span style="font-size:18px; margin-right:8px;">${icon}</span>
          <div>
            <strong class="backup-inspect-book-title" style="display:block; font-size:13px; color:#e0e0e0;">${f.name}</strong>
            <span class="backup-inspect-book-meta" style="font-size:11px; color:#888;">${typeLabel} • ${dateStr}</span>
          </div>
        </div>
        <div style="display:flex; gap:6px;">
          ${isBackup ? `<button class="btn-drive-action primary btn-pick-restore" style="padding:6px 12px; font-size:11px;">📂 Restore Session</button>` : ''}
          <button class="btn-drive-action import btn-pick-import" style="padding:6px 12px; font-size:11px; font-weight:600;">
            ${isBackup ? '📥 Pick Book...' : '➕ Import to Session'}
          </button>
        </div>
      `;

      const btnPick = li.querySelector('.btn-pick-import');
      if (btnPick) {
        btnPick.onclick = () => importDriveFileToSession(f);
      }

      const btnRestore = li.querySelector('.btn-pick-restore');
      if (btnRestore) {
        btnRestore.onclick = () => {
          closeImportManuscriptModal();
          restoreDriveBackup(f.id);
        };
      }

      DOM.importManuscriptList.appendChild(li);
    });
  }
}

async function handleQuickImportFromDrive() {
  try {
    if (!lastFetchedDriveFiles || lastFetchedDriveFiles.length === 0) {
      showToast("Fetching files from Google Drive...");
      await refreshDriveFiles();
    }

    const files = lastFetchedDriveFiles || [];
    const importable = files.filter(f => {
      const isDoc = f.mimeType === 'application/vnd.google-apps.document';
      const isEpub = f.name.endsWith('.epub') || f.mimeType === 'application/epub+zip';
      const isJson = f.name.endsWith('.json') || f.mimeType === 'application/json';
      const isMd = f.name.endsWith('.md') || f.mimeType === 'text/markdown';
      const isTxt = f.name.endsWith('.txt') || f.mimeType === 'text/plain';
      return isDoc || isEpub || isJson || isMd || isTxt;
    });

    if (importable.length === 0) {
      showToast("No compatible manuscripts or documents found on Google Drive.");
      return;
    }

    showDriveFilesImportPicker(importable);
  } catch (err) {
    console.error("Drive import error:", err);
    showToast(`Google Drive: ${err.message}`);
  }
}

async function handleQuickRestoreFromDrive() {
  try {
    if (!lastFetchedDriveFiles || lastFetchedDriveFiles.length === 0) {
      showToast("Fetching files from Google Drive...");
      await refreshDriveFiles();
    }

    const files = lastFetchedDriveFiles || [];
    const backupFiles = files.filter(f => {
      return f.name.endsWith('.json') || f.mimeType === 'application/json';
    });

    if (backupFiles.length === 0) {
      showToast("No session backup files (.json) found on your Google Drive.");
      return;
    }

    if (backupFiles.length === 1) {
      restoreDriveBackup(backupFiles[0].id);
      return;
    }

    showDriveFilesImportPicker(backupFiles);
  } catch (err) {
    console.error("Drive restore error:", err);
    showToast(`Google Drive: ${err.message}`);
  }
}

function openDriveModal() {
  if (DOM.driveModal) DOM.driveModal.classList.remove('hidden');
  refreshDriveFiles();
}

function closeDriveModal() {
  if (DOM.driveModal) DOM.driveModal.classList.add('hidden');
}

async function refreshDriveFiles() {
  if (!DOM.driveFilesList || !DOM.driveLoadingIndicator || !DOM.driveEmptyMessage) return;

  DOM.driveLoadingIndicator.classList.remove('hidden');
  DOM.driveFilesList.classList.add('hidden');
  DOM.driveEmptyMessage.classList.add('hidden');

  try {
    const files = await fetchDriveFiles();
    DOM.driveLoadingIndicator.classList.add('hidden');

    if (!files || files.length === 0) {
      lastFetchedDriveFiles = [];
      DOM.driveEmptyMessage.classList.remove('hidden');
      return;
    }

    renderDriveFilesList(files);
  } catch (err) {
    DOM.driveLoadingIndicator.classList.add('hidden');
    DOM.driveEmptyMessage.textContent = `Could not load Google Drive files: ${err.message}`;
    DOM.driveEmptyMessage.classList.remove('hidden');
  }
}

function renderDriveFilesList(files) {
  if (!DOM.driveFilesList) return;
  lastFetchedDriveFiles = files || [];
  DOM.driveFilesList.innerHTML = '';
  DOM.driveFilesList.classList.remove('hidden');

  files.forEach(file => {
    const li = document.createElement('li');
    li.className = 'drive-file-item';

    const isDoc = file.mimeType === 'application/vnd.google-apps.document';
    const isEpub = file.name.endsWith('.epub') || file.mimeType === 'application/epub+zip';
    const isJson = file.name.endsWith('.json') || file.mimeType === 'application/json';
    const isBackup = isJson && (file.name.includes('session') || file.name.includes('backup'));
    const isMd = file.name.endsWith('.md') || file.mimeType === 'text/markdown';
    const isTxt = file.name.endsWith('.txt') || file.mimeType === 'text/plain';

    const icon = isDoc ? '📄' : isEpub ? '📚' : isBackup ? '💾' : isMd ? '📝' : isJson ? '📋' : '📄';
    const typeLabel = isDoc ? 'Google Doc' : isEpub ? 'EPUB eBook' : isBackup ? 'Full Session Backup' : isMd ? 'Markdown' : isJson ? 'JSON Manuscript' : 'Text File';
    const dateStr = file.modifiedTime ? new Date(file.modifiedTime).toLocaleString() : '';

    li.innerHTML = `
      <div class="drive-file-main">
        <span class="drive-file-icon">${icon}</span>
        <div class="drive-file-details">
          <span class="drive-file-name" title="${file.name}">${file.name}</span>
          <span class="drive-file-subtext">${typeLabel} • ${dateStr}</span>
        </div>
      </div>
      <div class="drive-file-actions">
        ${(isDoc || isEpub || isMd || isTxt || (isJson && !isBackup)) ? `<button class="btn-drive-action import btn-import-item" title="Import this manuscript into your current session as a new book">📥 Import</button>` : ''}
        ${isBackup ? `<button class="btn-drive-action import btn-import-item" title="Pick an individual book from this backup to add to your session">📥 Import Book...</button>` : ''}
        ${isJson ? `<button class="btn-drive-action primary btn-restore-item" title="Inspect and restore this full session backup">📂 Restore</button>` : ''}
        ${file.webViewLink ? `<a href="${file.webViewLink}" target="_blank" rel="noopener noreferrer" class="btn-drive-action" title="Open file in Google Drive">Open ↗</a>` : ''}
        <button class="btn-drive-action btn-delete-item" title="Delete file">🗑️</button>
      </div>
    `;

    const btnImport = li.querySelector('.btn-import-item');
    if (btnImport) {
      btnImport.onclick = () => importDriveFileToSession(file);
    }

    const btnRestore = li.querySelector('.btn-restore-item');
    if (btnRestore) {
      btnRestore.onclick = () => restoreDriveBackup(file.id);
    }

    const btnDel = li.querySelector('.btn-delete-item');
    if (btnDel) {
      btnDel.onclick = () => deleteDriveFile(file.id, file.name);
    }

    DOM.driveFilesList.appendChild(li);
  });
}

// ─── EVENT LISTENERS ────────────────────────────────────────

function handleFocusModeOutsideTap(e) {
  if (!state.settings.focusMode) return;

  if (DOM.escOverlay && !DOM.escOverlay.classList.contains('hidden')) return;
  if (DOM.exportModal && !DOM.exportModal.classList.contains('hidden')) return;
  if (DOM.backupInspectModal && !DOM.backupInspectModal.classList.contains('hidden')) return;
  if (DOM.pageDescModal && !DOM.pageDescModal.classList.contains('hidden')) return;
  if (DOM.searchModal && !DOM.searchModal.classList.contains('hidden')) return;

  const target = e.target;
  if (target.closest('#draft-box')) return;
  if (target.closest('button') || target.closest('input') || target.closest('select') || target.closest('a') || target.closest('.modal') || target.closest('#panel-left') || target.closest('#panel-right') || target.closest('.book-dropdown-wrap')) return;

  const isDraftFocused = DOM.draftInput && (document.activeElement === DOM.draftInput);
  if (isDraftFocused) {
    DOM.draftInput.blur();
    e.preventDefault();
    e.stopPropagation();
    return;
  }

  if (DOM.escOverlay && DOM.escOverlay.classList.contains('hidden')) {
    openOverlay();
    e.preventDefault();
    e.stopPropagation();
  }
}

function setupEventListeners() {
  let touchStartX = 0;
  let touchStartY = 0;
  let touchMoved = false;

  document.addEventListener('touchstart', (e) => {
    if (!state.settings.focusMode) return;
    if (e.touches && e.touches.length > 0) {
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
      touchMoved = false;
    }
  }, { passive: true });

  document.addEventListener('touchmove', (e) => {
    if (!state.settings.focusMode) return;
    if (e.touches && e.touches.length > 0) {
      const dx = e.touches[0].clientX - touchStartX;
      const dy = e.touches[0].clientY - touchStartY;
      if (Math.hypot(dx, dy) > 10) {
        touchMoved = true;
      }
    }
  }, { passive: true });

  document.addEventListener('touchend', (e) => {
    if (!state.settings.focusMode) return;
    if (touchMoved) return;
    handleFocusModeOutsideTap(e);
  });

  let mouseDownX = 0;
  let mouseDownY = 0;

  document.addEventListener('mousedown', (e) => {
    if (!state.settings.focusMode) return;
    mouseDownX = e.clientX;
    mouseDownY = e.clientY;
  });

  document.addEventListener('mouseup', (e) => {
    if (!state.settings.focusMode) return;
    const dx = e.clientX - mouseDownX;
    const dy = e.clientY - mouseDownY;
    if (Math.hypot(dx, dy) > 5) return;
    if (window.getSelection && window.getSelection().toString().trim().length > 0) return;
    handleFocusModeOutsideTap(e);
  });

  // ESC Key Listener & Global Keyboard Shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (DOM.pageDescModal && !DOM.pageDescModal.classList.contains('hidden')) {
        closePageDescModal();
        return;
      }
      if (DOM.searchResultsModal && !DOM.searchResultsModal.classList.contains('hidden')) {
        closeSearchResultsModal();
        return;
      }
      if (DOM.backupInspectModal && !DOM.backupInspectModal.classList.contains('hidden')) {
        closeBackupInspectModal();
        return;
      }
      if (DOM.importManuscriptModal && !DOM.importManuscriptModal.classList.contains('hidden')) {
        closeImportManuscriptModal();
        return;
      }
      if (DOM.driveModal && !DOM.driveModal.classList.contains('hidden')) {
        DOM.driveModal.classList.add('hidden');
        return;
      }
      if (DOM.iosInstallModal && !DOM.iosInstallModal.classList.contains('hidden')) {
        DOM.iosInstallModal.classList.add('hidden');
        return;
      }
      if (DOM.exportModal && !DOM.exportModal.classList.contains('hidden')) {
        DOM.exportModal.classList.add('hidden');
        return;
      }
      if (overlayOpen) closeOverlay();
      else openOverlay();
      return;
    }

    if (!overlayOpen && document.activeElement === DOM.draftInput) {
      if (e.key === 'PageUp' || e.key === 'PageDown') {
        e.preventDefault();
        const pageStep = DOM.writingSurface.clientHeight * 0.75;
        if (e.key === 'PageUp') {
          DOM.writingSurface.scrollBy({ top: -pageStep, behavior: 'smooth' });
        } else {
          DOM.writingSurface.scrollBy({ top: pageStep, behavior: 'smooth' });
        }
        return;
      }

      if (e.key === 'Tab') {
        e.preventDefault();
        const start = DOM.draftInput.selectionStart;
        const end = DOM.draftInput.selectionEnd;
        const val = DOM.draftInput.value;
        const tabChar = '\t';

        DOM.draftInput.value = val.substring(0, start) + tabChar + val.substring(end);
        DOM.draftInput.selectionStart = DOM.draftInput.selectionEnd = start + tabChar.length;
        state.buffer = DOM.draftInput.value;
        recordKeystroke(state.buffer);
        playKeyClickSound();

        updateCharCounter();
        const ghost = document.getElementById('ink-ghost');
        if (ghost) ghost.textContent = state.buffer;
        return;
      }

      const isCtrlMode = state.settings.commitKey === 'ctrl-enter';
      const isTouch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
      const commitTriggered = isTouch
        ? (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey)
        : (isCtrlMode
          ? (e.key === 'Enter' && (e.ctrlKey || e.metaKey))
          : (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey));

      if (commitTriggered) {
        e.preventDefault();
        commitDraft();
      }
    }
  });

  // ESC Menu Button Click
  if (DOM.escHint) {
    DOM.escHint.onclick = () => {
      if (overlayOpen) closeOverlay();
      else openOverlay();
    };
  }

  // Locked Page Floating ESC Menu Button Click
  if (DOM.btnLockedEsc) {
    DOM.btnLockedEsc.onclick = (e) => {
      e.stopPropagation();
      if (overlayOpen) closeOverlay();
      else openOverlay();
    };
  }

  if (DOM.lockedPageOverlay) {
    DOM.lockedPageOverlay.onclick = (e) => {
      if (e.target.tagName !== 'BUTTON' && !e.target.closest('button')) {
        if (!overlayOpen) openOverlay();
      }
    };
  }

  // Overlay Backdrop Click to close
  if (DOM.escOverlay) {
    DOM.escOverlay.onclick = (e) => {
      if (e.target === DOM.escOverlay) closeOverlay();
    };
  }

  if (DOM.btnResume) DOM.btnResume.onclick = closeOverlay;

  // Window Resize & Cursor Alignment
  window.addEventListener('resize', () => {
    syncWriterScrollbarWidth();
    updateDraftInputCursorAlignment();
  });
  if (window.ResizeObserver && DOM.writingSurface) {
    new ResizeObserver(() => {
      syncWriterScrollbarWidth();
    }).observe(DOM.writingSurface);
  }

  // Mobile Visual Viewport Adjustment for Keyboard
  if (window.visualViewport) {
    const adjustForKeyboard = () => {
      const draftOverlay = document.getElementById('draft-overlay');
      if (draftOverlay) {
        const layoutHeight = window.innerHeight;
        const visualHeight = window.visualViewport.height;
        const offsetTop = window.visualViewport.offsetTop;
        const diff = layoutHeight - visualHeight - offsetTop;
        const isMobile = window.innerWidth <= 600;
        const baseBottom = isMobile ? 10 : 24;
        draftOverlay.style.bottom = Math.max(baseBottom, diff + baseBottom) + 'px';
      }
    };
    window.visualViewport.addEventListener('resize', adjustForKeyboard);
    window.visualViewport.addEventListener('scroll', adjustForKeyboard);
    adjustForKeyboard();
  }

  // Mobile / Touchscreen Quick Tap-to-Commit & Tap-to-Focus
  if (DOM.writingSurface) {
    let touchStartX = 0;
    let touchStartY = 0;
    let touchStartTime = 0;
    let touchMoved = false;
    let lastTouchCommitTime = 0;

    const startTouch = (clientX, clientY) => {
      touchStartX = clientX;
      touchStartY = clientY;
      touchStartTime = Date.now();
      touchMoved = false;
    };

    const moveTouch = (clientX, clientY) => {
      if (touchMoved) return;
      const dx = clientX - touchStartX;
      const dy = clientY - touchStartY;
      // If moved more than 12px, treat as an intentional scroll/swipe gesture
      if (Math.hypot(dx, dy) > 12) {
        touchMoved = true;
      }
    };

    const endTouch = (target) => {
      if (Date.now() - lastTouchCommitTime < 400) return;
      if (touchMoved) return;

      const duration = Date.now() - touchStartTime;
      // Strict quick tap threshold: must be released in under 350ms
      if (duration >= 350) return;

      // Do not trigger if overlay, menus, or modals are active
      if (overlayOpen || (DOM.writingSurface && DOM.writingSurface.classList.contains('blurred'))) {
        return;
      }

      // Ignore if user tapped inside the draft box or interactive controls
      if (!target || target.closest('#draft-overlay') || target.closest('#locked-page-overlay') || target.closest('button, select, input, textarea, a, .modal-backdrop, #esc-overlay')) {
        return;
      }

      // If text selection is active, do not interrupt text selection
      if (window.getSelection && window.getSelection().toString().trim().length > 0) {
        return;
      }

      const page = getCurrentPage();
      if (page && page.locked) {
        lastTouchCommitTime = Date.now();
        openOverlay();
        return;
      }

      const rawText = DOM.draftInput ? DOM.draftInput.value : '';
      if (rawText && rawText.trim().length > 0) {
        lastTouchCommitTime = Date.now();
        commitDraft();
      } else {
        if (page && !page.locked && DOM.draftInput) {
          DOM.draftInput.focus();
        }
      }
    };

    // Standard Touch Events (iOS, Android, PWAs)
    DOM.writingSurface.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) {
        touchMoved = true;
        return;
      }
      startTouch(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });

    DOM.writingSurface.addEventListener('touchmove', (e) => {
      if (touchMoved || e.touches.length !== 1) return;
      moveTouch(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });

    DOM.writingSurface.addEventListener('touchcancel', () => {
      touchMoved = true;
    }, { passive: true });

    DOM.writingSurface.addEventListener('touchend', (e) => {
      endTouch(e.target);
    });

    // Pointer Events for touch/pen input on hybrid and desktop touchscreen devices
    DOM.writingSurface.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || e.pointerType === 'pen') {
        startTouch(e.clientX, e.clientY);
      }
    }, { passive: true });

    DOM.writingSurface.addEventListener('pointermove', (e) => {
      if ((e.pointerType === 'touch' || e.pointerType === 'pen') && !touchMoved) {
        moveTouch(e.clientX, e.clientY);
      }
    }, { passive: true });

    DOM.writingSurface.addEventListener('pointercancel', (e) => {
      if (e.pointerType === 'touch' || e.pointerType === 'pen') {
        touchMoved = true;
      }
    }, { passive: true });

    DOM.writingSurface.addEventListener('pointerup', (e) => {
      if (e.pointerType === 'touch' || e.pointerType === 'pen') {
        endTouch(e.target);
      }
    });

    // Fallback click listener (e.g. desktop mouse click to focus input or open menu on locked page)
    DOM.writingSurface.addEventListener('click', (e) => {
      // Suppress synthetic clicks that immediately follow a touch tap commit or open
      if (Date.now() - lastTouchCommitTime < 500) return;
      if (e.target.tagName === 'BUTTON' || e.target.closest('button')) return;
      if (e.target.closest('#draft-overlay') || e.target.closest('#locked-page-overlay')) return;
      if (overlayOpen || (DOM.writingSurface && DOM.writingSurface.classList.contains('blurred'))) return;

      if (window.getSelection && window.getSelection().toString().trim().length > 0) {
        return;
      }

      const page = getCurrentPage();
      if (page && page.locked) {
        openOverlay();
        return;
      }

      if (page && !page.locked && DOM.draftInput) {
        DOM.draftInput.focus();
      }
    });
  }

  // Draft Input events
  if (DOM.draftInput) {
    DOM.draftInput.addEventListener('focus', () => {
      updateDraftInputCursorAlignment();
    });

    DOM.draftInput.addEventListener('scroll', () => {
      if (DOM.draftInputBackdrop) {
        DOM.draftInputBackdrop.scrollTop = DOM.draftInput.scrollTop;
      }
    });

    DOM.draftInput.oninput = (e) => {
      state.buffer = e.target.value;
      recordKeystroke(state.buffer);
      playKeyClickSound();
      updateCharCounter();
      const ghost = document.getElementById('ink-ghost');
      if (ghost) {
        ghost.textContent = state.buffer;
        // Auto-scroll to ensure ghost text stays visible above the input box as it grows
        requestAnimationFrame(() => {
          scrollToPageBottom(false);
        });
      }
      scheduleStationDraftPush();
    };
  }

  // Window resize & orientation handlers to maintain visibility
  window.addEventListener('resize', () => {
    updateWritingSurfacePadding();
    scrollToPageBottom(false);
  });
  window.addEventListener('orientationchange', () => {
    setTimeout(() => {
      updateWritingSurfacePadding();
      scrollToPageBottom(false);
    }, 100);
  });

  if (DOM.btnCommit) DOM.btnCommit.onclick = commitDraft;
  if (DOM.btnNewline) DOM.btnNewline.onclick = () => {
    if (!DOM.draftInput) return;
    const start = DOM.draftInput.selectionStart;
    const end = DOM.draftInput.selectionEnd;
    const value = DOM.draftInput.value;
    DOM.draftInput.value = value.slice(0, start) + '\n' + value.slice(end);
    DOM.draftInput.selectionStart = DOM.draftInput.selectionEnd = start + 1;
    DOM.draftInput.dispatchEvent(new Event('input', { bubbles: true }));
    DOM.draftInput.focus();
  };

  // Book selectors
  if (DOM.selectBookSlot) {
    DOM.selectBookSlot.onchange = (e) => {
      state.activeBookId = e.target.value;
      const book = getActiveBook();
      if (book && book.pages.length > 0) {
        state.currentPageId = book.pages[book.pages.length - 1].id;
      }
      saveStorage();
      renderAll();
      showToast(`Switched to "${book.title}"`);
    };
  }

  if (DOM.btnNewBook) DOM.btnNewBook.onclick = () => createNewBook();
  if (DOM.btnRenameBook) DOM.btnRenameBook.onclick = () => renameCurrentBook();
  if (DOM.btnDeleteBook) DOM.btnDeleteBook.onclick = () => deleteCurrentBook();
  if (DOM.btnPublishStation) DOM.btnPublishStation.onclick = () => {
    const book = getActiveBook();
    if (book && book.stationPublished) unpublishActiveBook();
    else publishActiveBook();
  };
  if (DOM.btnToggleLive) DOM.btnToggleLive.onclick = toggleStationLive;
  if (DOM.btnUpdateStation) DOM.btnUpdateStation.onclick = updateStationSnapshot;
  if (DOM.stationName) {
    DOM.stationName.onchange = () => {
      const book = getActiveBook();
      if (!book) return;
      book.stationName = DOM.stationName.value.trim().slice(0, 40);
      DOM.stationName.value = book.stationName;
      saveStorage();
      updateStationControls();
    };
  }
  if (DOM.btnCloseStationShare) DOM.btnCloseStationShare.onclick = closeStationShareConfirmation;
  if (DOM.btnCloseStationShareSecondary) DOM.btnCloseStationShareSecondary.onclick = closeStationShareConfirmation;
  if (DOM.btnCopyStationLink) DOM.btnCopyStationLink.onclick = copyStationLink;
  if (DOM.stationShareModal) {
    DOM.stationShareModal.onclick = (event) => {
      if (event.target === DOM.stationShareModal) closeStationShareConfirmation();
    };
  }
  if (DOM.inAppDialog) {
    DOM.inAppDialog.onclick = (event) => {
      if (event.target === DOM.inAppDialog && inAppDialogSession) {
        closeInAppDialog(inAppDialogCancelValue(inAppDialogSession.mode));
      }
    };
    DOM.inAppDialog.addEventListener('keydown', onInAppDialogKeydown);
  }
  if (DOM.inAppDialogConfirm) {
    DOM.inAppDialogConfirm.onclick = () => {
      if (!inAppDialogSession) return;
      if (inAppDialogSession.mode === 'prompt') closeInAppDialog(DOM.inAppDialogInput.value);
      else closeInAppDialog(true);
    };
  }
  if (DOM.inAppDialogCancel) {
    DOM.inAppDialogCancel.onclick = () => {
      if (inAppDialogSession) closeInAppDialog(inAppDialogCancelValue(inAppDialogSession.mode));
    };
  }
  if (DOM.inAppDialogMerge) DOM.inAppDialogMerge.onclick = () => closeInAppDialog('merge');
  if (DOM.inAppDialogReplace) DOM.inAppDialogReplace.onclick = () => closeInAppDialog('replace');
  if (DOM.bookWordTarget) {
    DOM.bookWordTarget.onchange = (e) => {
      const book = getActiveBook();
      if (!book) return;
      book.wordTarget = Math.max(1, parseInt(e.target.value, 10) || 80000);
      FinishProjectionCache.invalidate(book.id);
      saveStorage();
      updateBookProgressUI();
    };
  }

  // Pages
  if (DOM.btnNewPage) {
    DOM.btnNewPage.onclick = () => {
      createNewPage();
      closeOverlay();
    };
  }

  // Auth & Cloud
  if (DOM.btnGoogleSignIn) DOM.btnGoogleSignIn.onclick = handleGoogleSignIn;
  if (DOM.btnGuestSignIn) DOM.btnGuestSignIn.onclick = handleGuestSignIn;
  if (DOM.btnEmailSignIn) DOM.btnEmailSignIn.onclick = () => handleEmailAuth('signin');
  if (DOM.btnEmailSignUp) DOM.btnEmailSignUp.onclick = () => handleEmailAuth('signup');
  if (DOM.btnResendVerification) DOM.btnResendVerification.onclick = resendEmailVerification;
  if (DOM.btnCheckVerification) DOM.btnCheckVerification.onclick = checkEmailVerification;
  if (DOM.btnCreateAccount) DOM.btnCreateAccount.onclick = showGuestUpgradeForm;
  if (DOM.btnResetPassword) DOM.btnResetPassword.onclick = resetPasswordForCurrentUser;
  if (DOM.btnChangeEmail) DOM.btnChangeEmail.onclick = changeEmailForCurrentUser;
  if (DOM.btnLogout) DOM.btnLogout.onclick = handleSignOut;

  if (DOM.btnBackupCloud) DOM.btnBackupCloud.onclick = exportBackupFile;
  if (DOM.btnRestoreCloud) DOM.btnRestoreCloud.onclick = () => DOM.fileInputRestore && DOM.fileInputRestore.click();
  if (DOM.fileInputRestore) DOM.fileInputRestore.onchange = importBackupFile;

  // Save to / Load from Device Event Listeners
  if (DOM.btnSaveToDevice) DOM.btnSaveToDevice.onclick = openSaveDeviceModal;
  if (DOM.btnLoadFromDevice) DOM.btnLoadFromDevice.onclick = triggerLoadFromDevice;
  if (DOM.fileInputLoadDevice) {
    DOM.fileInputLoadDevice.onchange = (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) handleFileLoadedFromDevice(file);
    };
  }
  if (DOM.btnCloseSaveDeviceModal) DOM.btnCloseSaveDeviceModal.onclick = closeSaveDeviceModal;
  if (DOM.saveDeviceModal) {
    DOM.saveDeviceModal.onclick = (e) => {
      if (e.target === DOM.saveDeviceModal) closeSaveDeviceModal();
    };
  }
  if (DOM.btnDeviceSaveTxt) DOM.btnDeviceSaveTxt.onclick = () => saveActiveBookToDevice('txt');
  if (DOM.btnDeviceSaveMd) DOM.btnDeviceSaveMd.onclick = () => saveActiveBookToDevice('md');
  if (DOM.btnDeviceSavePdf) DOM.btnDeviceSavePdf.onclick = () => saveActiveBookToDevice('pdf');
  if (DOM.btnDeviceSaveEpub) DOM.btnDeviceSaveEpub.onclick = () => saveActiveBookToDevice('epub');
  if (DOM.btnDeviceSaveJson) DOM.btnDeviceSaveJson.onclick = () => saveActiveBookToDevice('json');
  if (DOM.btnDeviceSaveZip) DOM.btnDeviceSaveZip.onclick = () => saveActiveBookToDevice('zip');
  if (DOM.btnDeviceSaveSession) DOM.btnDeviceSaveSession.onclick = () => saveActiveBookToDevice('session');

  // Import Single Manuscript / Book
  if (DOM.btnImportManuscript) {
    DOM.btnImportManuscript.onclick = () => DOM.fileInputImportManuscript && DOM.fileInputImportManuscript.click();
  }
  if (DOM.btnImportBookQuick) {
    DOM.btnImportBookQuick.onclick = () => DOM.fileInputImportManuscript && DOM.fileInputImportManuscript.click();
  }
  if (DOM.fileInputImportManuscript) {
    DOM.fileInputImportManuscript.onchange = importSingleManuscriptFile;
  }

  // Google Drive buttons
  if (DOM.btnDriveBackup) DOM.btnDriveBackup.onclick = saveBackupToDrive;
  if (DOM.btnDriveImport) DOM.btnDriveImport.onclick = () => {
    openDriveModal();
    handleQuickImportFromDrive();
  };
  if (DOM.btnDriveManager) DOM.btnDriveManager.onclick = openDriveModal;
  if (DOM.btnQuickBackupDrive) DOM.btnQuickBackupDrive.onclick = saveBackupToDrive;
  if (DOM.btnQuickExportDrive) DOM.btnQuickExportDrive.onclick = () => saveCurrentBookToDrive(true);
  if (DOM.btnQuickImportDrive) DOM.btnQuickImportDrive.onclick = handleQuickImportFromDrive;
  if (DOM.btnQuickRestoreDrive) DOM.btnQuickRestoreDrive.onclick = handleQuickRestoreFromDrive;
  if (DOM.btnRefreshDrive) DOM.btnRefreshDrive.onclick = refreshDriveFiles;
  if (DOM.btnCloseDriveModal) DOM.btnCloseDriveModal.onclick = closeDriveModal;

  // Nested Menu Accordion Handlers for Data & Storage
  const nestedGroupHeaders = document.querySelectorAll('.nested-group-header');
  nestedGroupHeaders.forEach(hdr => {
    hdr.onclick = () => {
      const parent = hdr.closest('.nested-group');
      if (parent) {
        const isOpen = parent.classList.toggle('open');
        hdr.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        updateToggleAllButtonText();
      }
    };
  });

  function updateToggleAllButtonText() {
    if (!DOM.btnToggleAllGroups) return;
    const groups = document.querySelectorAll('.nested-group');
    const allOpen = Array.from(groups).every(g => g.classList.contains('open'));
    DOM.btnToggleAllGroups.textContent = allOpen ? 'Collapse all' : 'Expand all';
  }

  if (DOM.btnToggleAllGroups) {
    DOM.btnToggleAllGroups.onclick = () => {
      const groups = document.querySelectorAll('.nested-group');
      const anyOpen = Array.from(groups).some(g => g.classList.contains('open'));
      groups.forEach(g => {
        g.classList.toggle('open', !anyOpen);
        const btn = g.querySelector('.nested-group-header');
        if (btn) btn.setAttribute('aria-expanded', !anyOpen ? 'true' : 'false');
      });
      DOM.btnToggleAllGroups.textContent = anyOpen ? 'Expand all' : 'Collapse all';
    };
  }

  // Keyboard accessibility for nested items
  document.querySelectorAll('.nested-item[role="button"]').forEach(item => {
    item.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        item.click();
      }
    });
  });

  if (DOM.btnDriveRestoreQuick) {
    DOM.btnDriveRestoreQuick.onclick = () => {
      openDriveModal();
      handleQuickRestoreFromDrive();
    };
  }
  if (DOM.btnQuickExportDoc) {
    DOM.btnQuickExportDoc.onclick = () => saveCurrentBookToDrive(true);
  }
  if (DOM.btnQuickCopyClip) {
    DOM.btnQuickCopyClip.onclick = copyManuscriptToClipboard;
  }

  // PWA Install buttons & modals
  if (DOM.btnInstallPwa) DOM.btnInstallPwa.onclick = handleInstallPrompt;
  if (DOM.btnPwaInstallLeft) DOM.btnPwaInstallLeft.onclick = handleInstallPrompt;
  if (DOM.btnCloseIosModal) DOM.btnCloseIosModal.onclick = () => DOM.iosInstallModal && DOM.iosInstallModal.classList.add('hidden');
  if (DOM.btnCloseIosModalBtn) DOM.btnCloseIosModalBtn.onclick = () => DOM.iosInstallModal && DOM.iosInstallModal.classList.add('hidden');

  if (DOM.iosInstallModal) {
    DOM.iosInstallModal.onclick = (e) => {
      if (e.target === DOM.iosInstallModal) DOM.iosInstallModal.classList.add('hidden');
    };
  }

  // Network Online / Offline Events
  window.addEventListener('online', () => {
    updateNetworkStatus(true);
    if (firestoreSession) syncToFirestore();
    retryStationWrites();
    showToast("Back online.");
  });
  window.addEventListener('offline', () => {
    updateNetworkStatus(false);
    if (firestoreSession) {
      firestoreSession.ready = false;
      setSyncStatus('☁️ Offline — saved locally');
    }
    showToast("Offline mode. Auto-saving to local disk.");
  });

  // PWA Prompt Listeners
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    checkPwaInstallState();
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    isAppInstalled = true;
    checkPwaInstallState();
    showToast("Note to Self installed to desktop!");
  });

  if (DOM.driveModal) {
    DOM.driveModal.onclick = (e) => {
      if (e.target === DOM.driveModal) closeDriveModal();
    };
  }

  // Safety Archive Modal
  if (DOM.btnSafetyArchive) DOM.btnSafetyArchive.onclick = openSafetyArchiveModal;
  if (DOM.btnCloseArchiveModal) DOM.btnCloseArchiveModal.onclick = closeSafetyArchiveModal;
  if (DOM.btnClearSafetyArchive) DOM.btnClearSafetyArchive.onclick = clearSafetyArchive;
  if (DOM.safetyArchiveModal) {
    DOM.safetyArchiveModal.onclick = (e) => {
      if (e.target === DOM.safetyArchiveModal) closeSafetyArchiveModal();
    };
  }

  // Clear all
  if (DOM.btnClearAll) {
    DOM.btnClearAll.onclick = async () => {
      if (confirm("Reset all books, pages, and preferences?\n\n(An automatic safety backup of ALL your manuscripts will be created and downloaded first in case this was an accident.)")) {
        // Automatically back up all manuscripts before resetting
        createSafetyBackupForReset(state.books, state.settings, 'Full Studio Reset');

        // Retain safety archive and reset other items
        const preservedArchive = [...memorySafetyArchive];
        SafeStorage.clear();
        endStationStreams(state.books);

        if (firestoreSyncTimeout) {
          clearTimeout(firestoreSyncTimeout);
          firestoreSyncTimeout = null;
        }
        if (idbSaveTimer) {
          clearTimeout(idbSaveTimer);
          idbSaveTimer = null;
        }
        idbSavePending = false;

        state.books = [];
        state.activeBookId = null;
        state.currentPageId = null;
        state.buffer = '';
        state.settings = {
          maxChars: 200,
          wordsPerPage: 300,
          theme: 'cream',
          font: 'courier',
          commitKey: 'ctrl-enter',
          soundEnabled: false,
          volume: 50,
          showTimestamps: false,
          prevPageGhost: false,
          showFinishProjection: false,
          showGhostRace: false,
          typewriterAnim: false,
          replaySpeed: 1,
          autoAddSpace: false,
          focusMode: false,
          focusModeHintShown: false,
          settingsVersion: CURRENT_SETTINGS_VERSION,
          schemaVersion: CURRENT_SCHEMA_VERSION
        };
        applyTheme();
        applyFont();
        applySettingsUI();
        saveSafetyArchive(preservedArchive);

        // Clear local storage and IndexedDB
        SafeStorage.setItem(getStorageKey('typewriter_books'), []);
        try {
          await idbSet(getStorageKey('typewriter_books'), []);
        } catch (e) {
          console.warn("[Reset] IndexedDB clear failed:", e);
        }

        // Explicitly clear cloud books via userIntentReset flag (bypasses empty guard)
        if (db && currentUser && !isAnonymousUser()) {
          try {
            await executeFirestoreSync(true /* userIntentReset */);
          } catch (e) {
            console.warn("[Reset] Cloud reset sync failed:", e);
          }
        }

        // Create and load a fresh default book immediately after reset
        createNewBook("first note", false, false);

        renderAll();
        closeSafetyArchiveModal();
        closeOverlay();
        showToast("Studio data reset. Safety backup of all books was saved & downloaded.");
      }
    };
  }

  // Settings
  if (DOM.settingMaxChars) {
    DOM.settingMaxChars.onchange = (e) => {
      state.settings.maxChars = Math.max(20, parseInt(e.target.value, 10) || 200);
      saveStorage();
      renderAll();
    };
    DOM.settingMaxChars.oninput = (e) => {
      const v = parseInt(e.target.value, 10);
      if (v && v >= 20) {
        state.settings.maxChars = v;
        saveStorage();
        updateCharCounter();
      }
    };
  }

  if (DOM.settingWordsPerPage) {
    DOM.settingWordsPerPage.onchange = (e) => {
      state.settings.wordsPerPage = Math.max(50, parseInt(e.target.value, 10) || 300);
      saveStorage();
      renderAll();
    };
    DOM.settingWordsPerPage.oninput = (e) => {
      const v = parseInt(e.target.value, 10);
      if (v && v >= 50) {
        state.settings.wordsPerPage = v;
        saveStorage();
        updatePageWordCounter();
      }
    };
  }

  if (DOM.settingTheme) {
    DOM.settingTheme.onchange = (e) => {
      state.settings.theme = e.target.value;
      applyTheme();
      saveStorage();
    };
  }

  if (DOM.settingFont) {
    DOM.settingFont.onchange = (e) => {
      state.settings.font = e.target.value;
      applyFont();
      saveStorage();
    };
  }

  if (DOM.settingCommitKey) {
    DOM.settingCommitKey.onchange = (e) => {
      state.settings.commitKey = e.target.value;
      updateCommitHint();
      saveStorage();
    };
  }

  if (DOM.settingVolume) {
    DOM.settingVolume.oninput = (e) => {
      state.settings.volume = parseInt(e.target.value, 10);
      saveStorage();
    };
  }

  if (DOM.btnSoundToggle) {
    DOM.btnSoundToggle.onclick = () => {
      state.settings.soundEnabled = !state.settings.soundEnabled;
      DOM.btnSoundToggle.textContent = state.settings.soundEnabled ? '🔊' : '🔇';
      saveStorage();
      showToast(state.settings.soundEnabled ? 'Sound ON' : 'Sound Muted');
    };
  }

  if (DOM.settingTypewriterAnim) {
    DOM.settingTypewriterAnim.onchange = (e) => {
      state.settings.typewriterAnim = e.target.checked;
      saveStorage();
      if (DOM.settingReplaySpeedRow) {
        DOM.settingReplaySpeedRow.classList.toggle('is-disabled', !Boolean(state.settings.typewriterAnim));
      }
      showToast(state.settings.typewriterAnim ? "Replay keystrokes ON" : "Replay keystrokes OFF");
    };
  }

  if (DOM.settingReplaySpeed) {
    DOM.settingReplaySpeed.oninput = (e) => {
      const spd = Math.min(10, Math.max(1, parseInt(e.target.value, 10) || 1));
      if (DOM.replaySpeedVal) {
        DOM.replaySpeedVal.textContent = `${spd}x${spd === 1 ? ' (Default)' : ''}`;
      }
      document.querySelectorAll('.replay-speed-tick').forEach(tick => {
        tick.classList.toggle('active', parseInt(tick.dataset.speed, 10) === spd);
      });
    };
    DOM.settingReplaySpeed.onchange = (e) => {
      const spd = Math.min(10, Math.max(1, parseInt(e.target.value, 10) || 1));
      state.settings.replaySpeed = spd;
      saveStorage();
      if (DOM.replaySpeedVal) {
        DOM.replaySpeedVal.textContent = `${spd}x${spd === 1 ? ' (Default)' : ''}`;
      }
      document.querySelectorAll('.replay-speed-tick').forEach(tick => {
        tick.classList.toggle('active', parseInt(tick.dataset.speed, 10) === spd);
      });
      showToast(`Replay speed set to ${spd}x`);
    };
  }

  document.querySelectorAll('.replay-speed-tick').forEach(tick => {
    tick.onclick = () => {
      const spd = parseInt(tick.dataset.speed, 10);
      if (spd >= 1 && spd <= 10) {
        state.settings.replaySpeed = spd;
        if (DOM.settingReplaySpeed) DOM.settingReplaySpeed.value = spd;
        if (DOM.replaySpeedVal) {
          DOM.replaySpeedVal.textContent = `${spd}x${spd === 1 ? ' (Default)' : ''}`;
        }
        document.querySelectorAll('.replay-speed-tick').forEach(t => {
          t.classList.toggle('active', parseInt(t.dataset.speed, 10) === spd);
        });
        saveStorage();
        showToast(`Replay speed set to ${spd}x`);
      }
    };
  });

  if (DOM.settingAutoSpace) {
    DOM.settingAutoSpace.onchange = (e) => {
      state.settings.autoAddSpace = e.target.checked;
      saveStorage();
      showToast(state.settings.autoAddSpace ? "Auto-space after commit ON" : "Auto-space after commit OFF");
    };
  }

  if (DOM.settingOfflineMode) {
    DOM.settingOfflineMode.onchange = (e) => {
      state.settings.offlineMode = e.target.checked;
      saveStorage();
      applySettingsUI();
      renderAll();
      showToast(state.settings.offlineMode ? "Offline mode enabled. Writing stays on this device." : "Offline mode disabled. Signed-out state restored.");
    };
  }

  const offlineCard = document.getElementById('offline-mode-card');
  if (offlineCard && DOM.settingOfflineMode) {
    offlineCard.onclick = () => {
      DOM.settingOfflineMode.checked = !DOM.settingOfflineMode.checked;
      DOM.settingOfflineMode.dispatchEvent(new Event('change'));
    };
  }

  if (DOM.btnMenuSave) {
    DOM.btnMenuSave.onclick = saveActiveBookJSON;
  }

  if (DOM.btnMenuLoad) {
    DOM.btnMenuLoad.onclick = triggerLoadFromDevice;
  }

  if (DOM.btnToggleTimestamps) {
    DOM.btnToggleTimestamps.onclick = () => {
      state.settings.showTimestamps = !state.settings.showTimestamps;
      saveStorage();
      applySettingsUI();
      renderAll();
      showToast(state.settings.showTimestamps ? "Left margin timestamps enabled" : "Left margin timestamps hidden");
    };
  }

  if (DOM.settingShowTimestamps) {
    DOM.settingShowTimestamps.onchange = (e) => {
      state.settings.showTimestamps = e.target.checked;
      saveStorage();
      applySettingsUI();
      renderAll();
    };
  }

  if (DOM.settingPrevPageGhost) {
    DOM.settingPrevPageGhost.onchange = (e) => {
      state.settings.prevPageGhost = e.target.checked;
      saveStorage();
      applySettingsUI();
      renderActivePage(false);
      showToast(state.settings.prevPageGhost ? "Previous page context ON" : "Previous page context OFF");
    };
  }

  if (DOM.settingShowFinishProjection) {
    DOM.settingShowFinishProjection.onchange = (e) => {
      state.settings.showFinishProjection = e.target.checked;
      saveStorage();
      updateBookProgressUI();
    };
  }

  if (DOM.settingShowGhostRace) {
    DOM.settingShowGhostRace.onchange = (e) => {
      state.settings.showGhostRace = e.target.checked;
      saveStorage();
      updateBookProgressUI();
    };
  }

  if (DOM.settingFocusMode) {
    DOM.settingFocusMode.onchange = (e) => {
      state.settings.focusMode = e.target.checked;
      saveStorage();
      applySettingsUI();
      if (state.settings.focusMode && !state.settings.focusModeHintShown) {
        state.settings.focusModeHintShown = true;
        saveStorage();
        showToast("Focus mode on — tap outside the draft box to open the menu.");
      } else {
        showToast(state.settings.focusMode ? "Focus mode enabled" : "Focus mode disabled");
      }
    };
  }

  // Export Modal
  if (DOM.btnExportModalToggle) {
    DOM.btnExportModalToggle.onclick = () => {
      if (DOM.exportModal) DOM.exportModal.classList.remove('hidden');
      loadMyCloudExports();
    };
  }

  if (DOM.btnCloseExportModal) {
    DOM.btnCloseExportModal.onclick = () => {
      if (DOM.exportModal) DOM.exportModal.classList.add('hidden');
    };
  }

  if (DOM.exportModal) {
    DOM.exportModal.onclick = (e) => {
      if (e.target === DOM.exportModal) {
        DOM.exportModal.classList.add('hidden');
      }
    };
  }

  if (DOM.btnExportDriveDoc) DOM.btnExportDriveDoc.onclick = () => saveCurrentBookToDrive(true);
  if (DOM.btnExportDriveTxt) DOM.btnExportDriveTxt.onclick = () => saveCurrentBookToDrive(false);
  if (DOM.btnExportTxt) DOM.btnExportTxt.onclick = () => exportManuscript('txt');
  if (DOM.btnExportMd) DOM.btnExportMd.onclick = () => exportManuscript('md');
  if (DOM.btnExportPdf) DOM.btnExportPdf.onclick = () => exportManuscript('pdf');
  if (DOM.btnExportEpub) DOM.btnExportEpub.onclick = () => exportManuscript('epub');
  if (DOM.btnExportDocx) DOM.btnExportDocx.onclick = () => exportManuscript('docx');
  if (DOM.btnExportJson) DOM.btnExportJson.onclick = () => exportManuscript('json');
  if (DOM.btnExportZip) DOM.btnExportZip.onclick = () => exportManuscript('zip');
  if (DOM.btnCopyAll) DOM.btnCopyAll.onclick = copyManuscriptToClipboard;
  if (DOM.btnCloudExportTxt) DOM.btnCloudExportTxt.onclick = () => exportManuscriptToCloud('txt');
  if (DOM.btnCloudExportMd) DOM.btnCloudExportMd.onclick = () => exportManuscriptToCloud('md');
  if (DOM.btnCloudExportJson) DOM.btnCloudExportJson.onclick = () => exportManuscriptToCloud('json');
  if (DOM.btnCopyCloudLink) DOM.btnCopyCloudLink.onclick = copyCloudExportLink;

  // Import Manuscript Picker Modal
  if (DOM.btnCloseImportManuscript) DOM.btnCloseImportManuscript.onclick = closeImportManuscriptModal;
  if (DOM.btnCancelImportManuscript) DOM.btnCancelImportManuscript.onclick = closeImportManuscriptModal;
  if (DOM.btnImportAllToSession) DOM.btnImportAllToSession.onclick = importAllPendingBooksToSession;
  if (DOM.importManuscriptModal) {
    DOM.importManuscriptModal.onclick = (e) => {
      if (e.target === DOM.importManuscriptModal) closeImportManuscriptModal();
    };
  }

  // Backup Inspection & Safety Restore Modal
  if (DOM.btnCloseBackupInspect) DOM.btnCloseBackupInspect.onclick = closeBackupInspectModal;
  if (DOM.btnCancelBackupInspect) DOM.btnCancelBackupInspect.onclick = closeBackupInspectModal;
  if (DOM.btnConfirmBackupRestore) DOM.btnConfirmBackupRestore.onclick = () => executeBackupRestore(true);
  if (DOM.btnMergeBackupInspect) DOM.btnMergeBackupInspect.onclick = () => executeBackupRestore(false);
  if (DOM.backupInspectModal) {
    DOM.backupInspectModal.onclick = (e) => {
      if (e.target === DOM.backupInspectModal) closeBackupInspectModal();
    };
  }

  // Page Description Modal Event Listeners
  if (DOM.btnClosePageDesc) DOM.btnClosePageDesc.onclick = closePageDescModal;
  if (DOM.btnCancelPageDesc) DOM.btnCancelPageDesc.onclick = closePageDescModal;
  if (DOM.btnClearPageDesc) DOM.btnClearPageDesc.onclick = clearPageDescModal;
  if (DOM.btnSavePageDesc) DOM.btnSavePageDesc.onclick = savePageDescModal;
  if (DOM.inputPageDesc) {
    DOM.inputPageDesc.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        savePageDescModal();
      }
    });
  }
  if (DOM.pageDescModal) {
    DOM.pageDescModal.onclick = (e) => {
      if (e.target === DOM.pageDescModal) closePageDescModal();
    };
  }

  // Manuscript Search Event Listeners
  if (DOM.inputBookSearch) {
    DOM.inputBookSearch.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        performBookSearch(DOM.inputBookSearch.value);
      }
    });
    DOM.inputBookSearch.addEventListener('input', () => {
      const hasVal = Boolean(DOM.inputBookSearch.value.trim());
      if (DOM.btnClearBookSearch) {
        DOM.btnClearBookSearch.classList.toggle('hidden', !hasVal);
      }
    });
  }

  if (DOM.btnClearBookSearch) {
    DOM.btnClearBookSearch.onclick = () => {
      if (DOM.inputBookSearch) {
        DOM.inputBookSearch.value = '';
        DOM.inputBookSearch.focus();
      }
      DOM.btnClearBookSearch.classList.add('hidden');
    };
  }

  if (DOM.inputModalSearch) {
    DOM.inputModalSearch.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        performBookSearch(DOM.inputModalSearch.value);
      }
    });
  }

  if (DOM.btnCloseSearchModal) DOM.btnCloseSearchModal.onclick = closeSearchResultsModal;
  if (DOM.btnDismissSearchModal) DOM.btnDismissSearchModal.onclick = closeSearchResultsModal;
  if (DOM.searchResultsModal) {
    DOM.searchResultsModal.onclick = (e) => {
      if (e.target === DOM.searchResultsModal) closeSearchResultsModal();
    };
  }

  // Manuscript Readability & Analysis Modal Listeners
  if (DOM.btnOpenAnalysis) DOM.btnOpenAnalysis.onclick = openAnalysisModal;
  if (DOM.btnCloseAnalysisModal) DOM.btnCloseAnalysisModal.onclick = closeAnalysisModal;
  if (DOM.btnDismissAnalysisModal) DOM.btnDismissAnalysisModal.onclick = closeAnalysisModal;
  if (DOM.analysisModal) {
    DOM.analysisModal.onclick = (e) => {
      if (e.target === DOM.analysisModal) closeAnalysisModal();
    };
  }
}

// ─── INITIALIZATION ─────────────────────────────────────────

function init() {
  initDOM();
  if (getStationRoute() || getAdminRoute()) {
    initFirebase();
    if (getAdminRoute()) initStationAdminPage();
    else initStationPage();
    return;
  }
  if (getChatRoute()) {
    initFirebase();
    initChatPage();
    window.addEventListener('hashchange', handleHashRouteChange);
    return;
  }
  TextWorkerBridge.init();
  loadStorage();
  setupEventListeners();
  writerRouteInitialized = true;
  window.addEventListener('hashchange', handleHashRouteChange);
  applySettingsUI();
  initFirebase();
  renderAll();
  syncWriterScrollbarWidth();
  updateSafetyArchiveBadge();
  checkPwaInstallState();
  updateNetworkStatus(navigator.onLine);

  // Register PWA Service Worker with in-app update notification listeners
  initServiceWorkerLifecycle();

  // beforeunload is cancellable. Wait for pagehide to end live streams.
  window.addEventListener('pagehide', () => {
    clearTimeout(stationPushTimeout);
    clearTimeout(stationDraftTimeout);
    endStationStreams(state.books);
    saveStorage(false, Boolean(firestoreSession));
  });

  // Focus drafting input on start
  setTimeout(() => {
    if (DOM.draftInput) DOM.draftInput.focus();
  }, 150);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}

// ─── CHAT ROOM ───────────────────────────────────────────────

let chatRouteActive = false;
let chatUnsubscribe = null;
let currentChatRoomId = 'main';
let chatPresenceUnsubscribe = null;
let currentPresenceUserUid = null;
let chatTypingUnsubscribe = null;
let currentTypingEntries = {};
let typingExpiryInterval = null;
let lastTypingWriteTime = 0;

function initChatPage() {
  chatRouteActive = true;
  document.body.classList.add('chat-mode');
  const chatRoot = document.getElementById('chat-root');
  if (chatRoot) chatRoot.classList.remove('hidden');
  document.title = 'Chat Room — Note to Self';

  // Wire up input
  const chatInput = document.getElementById('chat-input');
  if (chatInput) {
    chatInput.removeEventListener('keydown', handleChatKeydown);
    chatInput.removeEventListener('input', onChatInput);
    chatInput.addEventListener('keydown', handleChatKeydown);
    chatInput.addEventListener('input', onChatInput);
    chatInput.focus();
  }

  const sendBtn = document.getElementById('chat-send-btn');
  if (sendBtn) sendBtn.onclick = sendChatMessage;

  // Initialize RTDB if not yet initialized
  if (!rtdb && typeof firebase !== 'undefined' && firebase.database) {
    try {
      rtdb = getDatabase(firebase.app(), RTDB_URL);
    } catch (e) {
      console.warn('[Chat] RTDB Init error:', e);
    }
  }

  subscribeToChatMessages();
  setupChatPresence();
  setupChatTypingListener();
}

function handleChatKeydown(e) {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendChatMessage();
  }
}

function onChatInput() {
  const chatInput = document.getElementById('chat-input');
  if (!chatInput) return;
  // Auto-resize
  chatInput.style.height = 'auto';
  chatInput.style.height = Math.min(chatInput.scrollHeight, 140) + 'px';
  // Update ghost preview
  renderChatGhost();
  // Update typing presence in RTDB
  handleChatTypingWrite();
}

function renderChatAuthState() {
  const chatMessages = document.getElementById('chat-messages');
  const chatDraftBox = document.getElementById('chat-draft-box');
  const chatInput = document.getElementById('chat-input');

  if (!currentUser || isAnonymousUser()) {
    // Show auth-wall placeholder
    if (chatMessages) {
      chatMessages.innerHTML = '<div class="chat-auth-wall"><p>Sign in to use the chat room.</p><p><a href="#/" style="color: var(--accent); text-decoration: underline;">← Go back to writer</a></p></div>';
    }
    if (chatDraftBox) chatDraftBox.style.opacity = '0.4';
    if (chatInput) chatInput.disabled = true;
    return;
  }
  if (chatDraftBox) chatDraftBox.style.opacity = '';
  if (chatInput) { chatInput.disabled = false; chatInput.focus(); }
}

function subscribeToChatMessages() {
  if (!db || !currentUser || isAnonymousUser()) {
    renderChatAuthState();
    return;
  }

  if (chatUnsubscribe) {
    chatUnsubscribe();
    chatUnsubscribe = null;
  }

  renderChatAuthState();

  chatUnsubscribe = db.collection('chatrooms').doc('main').collection('messages')
    .orderBy('createdAt', 'asc')
    .limitToLast(200)
    .onSnapshot((snapshot) => {
      if (!chatRouteActive) return;
      const msgs = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
      renderChatMessages(msgs);
    }, (err) => {
      console.warn('[Chat] Snapshot error:', err);
    });
}

function renderChatMessages(messages) {
  const container = document.getElementById('chat-messages');
  if (!container) return;

  const uid = currentUser ? currentUser.uid : null;
  container.innerHTML = '';

  messages.forEach((msg) => {
    const isMine = msg.senderUid === uid;

    const row = document.createElement('div');
    row.className = 'chat-msg-row ' + (isMine ? 'mine' : 'theirs');

    const col = document.createElement('div');
    col.className = 'chat-msg-col ' + (isMine ? 'chat-mine' : 'chat-theirs');

    if (!isMine) {
      const nameEl = document.createElement('div');
      nameEl.className = 'chat-sender-name';
      nameEl.textContent = msg.senderName || 'Someone';
      col.appendChild(nameEl);
    }

    const bubble = document.createElement('div');
    bubble.className = 'chat-bubble';
    bubble.textContent = msg.text || '';
    col.appendChild(bubble);

    row.appendChild(col);
    container.appendChild(row);
  });

  // Re-render ghost on top of new messages
  renderChatGhost();
  scrollChatToBottom();
}

function renderChatGhost() {
  const container = document.getElementById('chat-messages');
  if (!container) return;

  // Remove old ghost
  const old = container.querySelector('.chat-ghost-row');
  if (old) old.remove();

  const chatInput = document.getElementById('chat-input');
  const text = chatInput ? chatInput.value : '';
  if (!text) return;

  const ghost = document.createElement('div');
  ghost.className = 'chat-msg-row mine chat-ghost-row';

  const col = document.createElement('div');
  col.className = 'chat-msg-col chat-mine';

  const bubble = document.createElement('div');
  bubble.className = 'chat-bubble';
  bubble.textContent = text;
  col.appendChild(bubble);
  ghost.appendChild(col);
  container.appendChild(ghost);

  scrollChatToBottom();
}

function scrollChatToBottom() {
  const surface = document.getElementById('chat-surface');
  if (surface) {
    requestAnimationFrame(() => {
      surface.scrollTop = surface.scrollHeight;
    });
  }
}

// ─── RTDB PRESENCE ──────────────────────────────────────────

function setupChatPresence() {
  if (!rtdb && typeof firebase !== 'undefined' && firebase.database) {
    try {
      rtdb = getDatabase(firebase.app(), RTDB_URL);
    } catch (e) {}
  }
  if (!rtdb) return;

  const roomId = currentChatRoomId || 'main';

  if (chatPresenceUnsubscribe) {
    chatPresenceUnsubscribe();
    chatPresenceUnsubscribe = null;
  }

  // Subscribe to live online presence count
  const presenceRoomRef = ref(rtdb, `presence/${roomId}`);
  chatPresenceUnsubscribe = onValue(presenceRoomRef, (snapshot) => {
    if (!chatRouteActive) return;
    const data = snapshot.val() || {};
    const count = Object.keys(data).length;
    updateChatPresenceHeader(count);
  }, (err) => {
    console.warn('[Presence] RTDB error:', err);
  });

  // Write presence if signed in
  if (currentUser && !isAnonymousUser(currentUser)) {
    const uid = currentUser.uid;
    currentPresenceUserUid = uid;
    const userPresenceRef = ref(rtdb, `presence/${roomId}/${uid}`);
    const name = currentUser.displayName || (currentUser.email ? currentUser.email.split('@')[0] : 'Writer');

    set(userPresenceRef, {
      name: name,
      ts: serverTimestamp(),
      at: serverTimestamp()
    }).catch(err => console.warn('[Presence] Set error:', err));

    onDisconnect(userPresenceRef).remove().catch(err => console.warn('[Presence] onDisconnect error:', err));
  }
}

function updateChatPresenceHeader(count) {
  const el = document.getElementById('chat-online-count');
  if (el) {
    el.textContent = `${count} online`;
  }
}

function clearChatPresence() {
  const roomId = currentChatRoomId || 'main';
  if (rtdb && currentPresenceUserUid) {
    const userPresenceRef = ref(rtdb, `presence/${roomId}/${currentPresenceUserUid}`);
    set(userPresenceRef, null).catch(() => {});
    try {
      onDisconnect(userPresenceRef).cancel();
    } catch (e) {}
    currentPresenceUserUid = null;
  }
  if (chatPresenceUnsubscribe) {
    chatPresenceUnsubscribe();
    chatPresenceUnsubscribe = null;
  }
  updateChatPresenceHeader(0);
}

// ─── RTDB TYPING ────────────────────────────────────────────

function handleChatTypingWrite() {
  if (!rtdb || !currentUser || isAnonymousUser(currentUser)) return;
  const chatInput = document.getElementById('chat-input');
  if (!chatInput) return;

  const text = chatInput.value.trim();
  const roomId = currentChatRoomId || 'main';
  const uid = currentUser.uid;
  const typingRef = ref(rtdb, `typing/${roomId}/${uid}`);

  if (!text) {
    set(typingRef, null).catch(() => {});
    return;
  }

  const now = Date.now();
  if (now - lastTypingWriteTime >= 3000) {
    lastTypingWriteTime = now;
    const name = currentUser.displayName || (currentUser.email ? currentUser.email.split('@')[0] : 'Writer');
    set(typingRef, {
      name: name,
      ts: serverTimestamp(),
      at: serverTimestamp()
    }).catch(err => console.warn('[Typing] Write error:', err));

    onDisconnect(typingRef).remove().catch(err => console.warn('[Typing] onDisconnect error:', err));
  }
}

function clearChatTypingStatus() {
  if (!rtdb || !currentUser || isAnonymousUser(currentUser)) return;
  const roomId = currentChatRoomId || 'main';
  const uid = currentUser.uid;
  const typingRef = ref(rtdb, `typing/${roomId}/${uid}`);
  lastTypingWriteTime = 0;
  set(typingRef, null).catch(() => {});
}

function setupChatTypingListener() {
  if (!rtdb && typeof firebase !== 'undefined' && firebase.database) {
    try {
      rtdb = getDatabase(firebase.app(), RTDB_URL);
    } catch (e) {}
  }
  if (!rtdb) return;

  const roomId = currentChatRoomId || 'main';

  if (chatTypingUnsubscribe) {
    chatTypingUnsubscribe();
    chatTypingUnsubscribe = null;
  }

  const roomTypingRef = ref(rtdb, `typing/${roomId}`);
  chatTypingUnsubscribe = onValue(roomTypingRef, (snapshot) => {
    if (!chatRouteActive) return;
    currentTypingEntries = snapshot.val() || {};
    renderTypingIndicator();
  }, (err) => {
    console.warn('[Typing] RTDB error:', err);
  });

  if (typingExpiryInterval) {
    clearInterval(typingExpiryInterval);
  }
  // Expire entries older than 5 seconds client-side
  typingExpiryInterval = setInterval(() => {
    if (!chatRouteActive) return;
    renderTypingIndicator();
  }, 1000);
}

function teardownChatTypingListener() {
  if (chatTypingUnsubscribe) {
    chatTypingUnsubscribe();
    chatTypingUnsubscribe = null;
  }
  if (typingExpiryInterval) {
    clearInterval(typingExpiryInterval);
    typingExpiryInterval = null;
  }
  currentTypingEntries = {};
  renderTypingIndicator();
}

function renderTypingIndicator() {
  const container = document.getElementById('chat-typing-indicator');
  if (!container) return;

  const now = Date.now();
  const currentUid = currentUser ? currentUser.uid : null;
  const activeTypers = [];

  for (const [uid, entry] of Object.entries(currentTypingEntries || {})) {
    if (currentUid && uid === currentUid) continue;
    if (!entry || !entry.name) continue;

    const rawTime = entry.ts !== undefined ? entry.ts : entry.at;
    const timeVal = typeof rawTime === 'number' ? rawTime : (rawTime && rawTime.toMillis ? rawTime.toMillis() : 0);
    if (now - timeVal <= 5000) {
      activeTypers.push(entry.name);
    }
  }

  if (activeTypers.length === 0) {
    container.textContent = '';
    container.classList.remove('active');
    return;
  }

  let text = '';
  if (activeTypers.length === 1) {
    text = `${activeTypers[0]} is typing…`;
  } else if (activeTypers.length === 2) {
    text = `${activeTypers[0]} and ${activeTypers[1]} are typing…`;
  } else {
    text = `${activeTypers[0]} and ${activeTypers.length - 1} others are typing…`;
  }

  container.textContent = text;
  container.classList.add('active');
}

// ─── CHAT MESSAGES & SIGNALS ────────────────────────────────

function sendChatMessage() {
  if (!db || !currentUser || isAnonymousUser()) return;

  const chatInput = document.getElementById('chat-input');
  if (!chatInput) return;

  const text = chatInput.value.trim();
  if (!text) return;

  const senderName = isAnonymousUser()
    ? 'Guest'
    : (currentUser.displayName || (currentUser.email ? currentUser.email.split('@')[0] : 'Writer'));

  // Clear input and ghost immediately
  chatInput.value = '';
  chatInput.style.height = '28px';
  const container = document.getElementById('chat-messages');
  if (container) {
    const ghost = container.querySelector('.chat-ghost-row');
    if (ghost) ghost.remove();
  }

  // Clear typing state in RTDB immediately upon send
  clearChatTypingStatus();

  const roomId = currentChatRoomId || 'main';

  db.collection('chatrooms').doc('main').collection('messages').add({
    text: text,
    senderUid: currentUser.uid,
    senderName: senderName,
    createdAt: firebase.firestore.FieldValue.serverTimestamp()
  }).then((docRef) => {
    // 4. Signals: push to signals/main = {msgId, uid, ts}
    if (rtdb && docRef && docRef.id) {
      push(ref(rtdb, `signals/${roomId}`), {
        msgId: docRef.id,
        mid: docRef.id,
        uid: currentUser.uid,
        ts: serverTimestamp(),
        at: serverTimestamp()
      }).catch(err => console.warn('[RTDB Signal] Push error:', err));
    }
  }).catch(err => console.warn('[Chat] Send error:', err));

  chatInput.focus();
}

function exitChatPage() {
  if (!chatRouteActive) return;
  chatRouteActive = false;
  document.body.classList.remove('chat-mode');
  const chatRoot = document.getElementById('chat-root');
  if (chatRoot) chatRoot.classList.add('hidden');
  if (chatUnsubscribe) {
    chatUnsubscribe();
    chatUnsubscribe = null;
  }
  clearChatPresence();
  clearChatTypingStatus();
  teardownChatTypingListener();
  // Remove listeners to avoid accumulation
  const chatInput = document.getElementById('chat-input');
  if (chatInput) {
    chatInput.removeEventListener('keydown', handleChatKeydown);
    chatInput.removeEventListener('input', onChatInput);
    chatInput.value = '';
    chatInput.style.height = '28px';
  }
  document.title = 'Note to Self';
}
