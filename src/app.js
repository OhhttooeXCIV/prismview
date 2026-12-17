// PrismView Studio — Main Application Controller (ES Module)
import {
  GATE_KEY, BATCH_SIZE, MAX_LRU_URLS, STUDIO_PRESETS,
  IDB_SESSIONS, DRIVE_CLIENT_KEY, DRIVE_LAST_KEY, DRIVE_CURATION_FILE, DRIVE_DEFAULT_CLIENT_ID
} from "./config.js";
import {
  clamp, normPath, fmtBytes, fmtSec, detectType,
  extractFolderKey, extractSeriesStem, extractYearMonth,
  rgbToHex, resizeDriveThumb, parseDriveFolderId
} from "./utils.js";
import {
  computeRotatedDims, computeFitAndFillScales, computePanBounds,
  clampPan, computeCursorAnchoredZoom, computeLoupeSourcePoint, computeLockedCropRect
} from "./zoomMath.js";
import { buildZipBlob, dedupeFilename } from "./zipWriter.js";
import {
  hamming64, computeDHashFromSource, extractColorsAndMood,
  paletteHarmonyScore, clusterByHamming
} from "./vision.js";
import {
  loadPrefs, savePrefs, loadFavs, saveFavsToStorage,
  openHandleDB, saveLastDirHandle, loadLastDirHandle,
  hydrateCurationMap, persistCurationBatch,
  hydrateMetaMap, persistMetaBatch,
  saveCustomSoundRecord, loadCustomSoundRecords, deleteCustomSoundRecord
} from "./storage.js";
import { loadSmartPlaylists, saveCustomSmartPlaylists, runSmartPlaylist } from "./smartPlaylists.js";
import { renderCollageCanvas } from "./collage.js";
import { readExifFromFile } from "./exif.js";
import { AmbientSoundscape } from "./ambientAudio.js";
import { createVaultRecord, verifyPinAgainstRecord, loadVaultRecord, saveVaultRecord, isValidPin } from "./vault.js";
import {
  createNativeDialogController,
  installDialogClosedByFallback,
  installInvokerCommandsFallback
} from "./nativeDialogs.js";
import { createBlockingLoaderController, nextPaint } from "./overlayInert.js";

const soundscape = new AmbientSoundscape();
let smartPlaylists = loadSmartPlaylists();
let vaultRecord = loadVaultRecord();

const $ = (id) => document.getElementById(id);

// ---------- Dialog closedby & Invoker Commands fallbacks (Sankofa Native Primitives) ----------
installDialogClosedByFallback(document);
installInvokerCommandsFallback(document);

  const prefs = loadPrefs();
const favorites = loadFavs();
function saveFavs() {
  saveFavsToStorage(favorites);
  $("favCountSetting").textContent = `${favorites.size.toLocaleString()} saved favorite${favorites.size === 1 ? "" : "s"}`;
}
const curationMap = new Map();
const metaMap = new Map();
const NAT_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const EMPTY_CUR = Object.freeze({ path: "", rating: 0, tags: Object.freeze([]), albums: Object.freeze([]), note: "", hidden: false });

function peekCur(relPath) {
  return curationMap.get(relPath) || EMPTY_CUR;
}
function getCur(relPath) {
  const rec = curationMap.get(relPath);
  return rec ? rec : { path: relPath, rating: 0, tags: [], albums: [], note: "", hidden: false };
}
async function putCur(rec) {
  const [res] = await persistCurationBatch(curationMap, [rec]);
  return res;
}
const putCurBatch = (records) => persistCurationBatch(curationMap, records);
const hydrateCurationFromDB = () => hydrateCurationMap(curationMap);
const hydrateMetaFromDB = () => hydrateMetaMap(metaMap);
const putMetaBatch = (records) => persistMetaBatch(metaMap, records);

// ---------- DOM Elements ----------
const appRoot = $("appRoot");
const nativeDialogs = createNativeDialogController({
  dialog: $("appPromptDialog"),
  form: $("appPromptForm"),
  titleEl: $("appPromptTitle"),
  messageEl: $("appPromptMsg"),
  inputWrap: $("appPromptInputWrap"),
  inputEl: $("appPromptInput"),
  cancelBtn: $("appPromptCancelBtn"),
  confirmBtn: $("appPromptConfirmBtn")
});
const appSub = $("appSub");
const screenHome = $("screenHome");
const screenGallery = $("screenGallery");
const screenViewer = $("screenViewer");
const tabHome = $("tabHome");
const tabGallery = $("tabGallery");
const tabViewer = $("tabViewer");

const scanProgress = $("scanProgress");
const scanStatusText = $("scanStatusText");
const scanPctText = $("scanPctText");
const progressBar = $("progressBar");

const galleryScroll = $("galleryScroll");
const mediaGrid = $("mediaGrid");
const gallerySentinel = $("gallerySentinel");
const galleryStats = $("galleryStats");
const galleryEmpty = $("galleryEmpty");
const galleryEmptyMsg = $("galleryEmptyMsg");
const searchInput = $("searchInput");
const searchClear = $("searchClear");
const sortSelect = $("sortSelect");
const activeGroupLabel = $("activeGroupLabel");
const backToTopBtn = $("backToTopBtn");

const viewer = $("viewer");
const ambientBg = $("ambientBg");
const stage = $("stage");
const slideTrack = $("slideTrack");
const viewerStatus = $("viewerStatus");
const mediaWrap = $("mediaWrap");
const swipePill = $("swipePill");
const vTitle = $("vTitle");
const vSub = $("vSub");
const jumpToItem = $("jumpToItem");
const filmstrip = $("filmstrip");
const minimap = $("minimap");
const minimapImg = $("minimapImg");
const minimapRect = $("minimapRect");
const minimapBadge = $("minimapBadge");
const zoomSlider = $("zoomSlider");
const zoomReadout = $("zoomReadout");
const slideProgress = $("slideProgress");
const slideProgressFill = $("slideProgressFill");
const videoTools = $("videoTools");
const speedBtn = $("speedBtn");
const favBtn = $("favBtn");
const favIcon = $("favIcon");

function viewerPopover(element, trigger, highlight = false) {
  const native = typeof element.showPopover === "function";
  function syncTrigger(visible) {
    trigger.setAttribute("aria-expanded", String(visible));
    if (highlight) trigger.classList.toggle("active", visible);
  }
  if (native) {
    element.addEventListener("toggle", () => syncTrigger(element.matches(":popover-open")));
  }
  return {
    get open() {
      return native ? element.matches(":popover-open") : element.classList.contains("show");
    },
    set open(visible) {
      if (this.open === visible) return;
      const restoreFocus = !visible && element.contains(document.activeElement);
      if (native) {
        if (visible) element.showPopover({ source: trigger });
        else element.hidePopover();
      } else {
        element.classList.toggle("show", visible);
      }
      syncTrigger(visible);
      if (restoreFocus) trigger.focus({ preventScroll: true });
    },
  };
}

const infoPanel = viewerPopover($("infoPanel"), $("infoBtn"));
const infoList = $("infoList");
const adjustPanel = viewerPopover($("adjustPanel"), $("adjustBtn"));
const twinsRail = viewerPopover($("twinsRail"), $("twinsBtn"), true);

const groupsDialog = $("groupsDialog");
const settingsDialog = $("settingsDialog");
const shortcutsDialog = $("shortcutsDialog");
const gateDialog = $("gateDialog");
const privacyCurtain = $("privacyCurtain");
const dropOverlay = $("dropOverlay");
const toastEl = $("toast");
const fallbackDir = $("fallbackDir");

// ---------- Application State ----------
const state = {
  screen: "home",
  folderName: "",
  items: [], // { id, name, relPath, lower, type, ext, size, mtime, handle, file, folderKey, seriesKey, url, w, h }
  hasSubfolders: false,
  groups: [], // { key, label, indices[], isVirtual }
  activeGroupKey: "__ALL__",
  activeFilter: "all", // all | image | gif | video | fav
  searchQuery: "",
  sortMode: "name-asc",
  activeList: [], // indices into state.items
  renderedCount: 0,
  masonryCols: [],
  masonryHeights: [],
  idx: 0,

  // Viewer transform (center-anchored!)
  scale: 1,
  fitScale: 1,
  fillScale: 1,
  tx: 0,
  ty: 0,
  rot: 0,
  flipX: false,
  naturalW: 0,
  naturalH: 0,
  baseW: 0,
  baseH: 0,
  cinemaMode: false,

  // Animations & physics
  animRaf: 0,
  inertiaRaf: 0,
  vx: 0,
  vy: 0,
  kenBurnsRaf: 0,

  // Slideshow
  slideOn: false,
  slideStartTime: 0,
  slideRaf: 0,

  // Video
  videoMuted: false,
  videoSpeed: 1,

  // Visual filters & Crop Studio
  adj: { bright: 100, contrast: 100, sat: 100, warm: 0, hue: 0, vig: 0, straight: 0 },
  crop: { active: false, ratio: 0, x: 0, y: 0, w: 0, h: 0 },
  dateFilter: "",
  pendingSession: null,

  // Reconnect handle & root handle (for readwrite disk delete)
  savedDirHandle: null,
  rootDirHandle: null,

  // Private Streaming Server (Tailscale / LAN)
  serverOnline: false,
  serverFolderName: "",
  serverActive: false,

  // Wave 1: Curation filters, Multi-Select, Compare, Delete
  ratingFilter: 0, // 0=any, 1..5=min, -1=unrated
  tagFilter: "",
  moodFilter: "", // "" | warm | cool | vibrant | dark | mono
  selectMode: false,
  selectedIds: new Set(),
  lastSelectListIdx: -1,
  pendingDeleteItems: [],
  loupe: { active: false, zoom: 4, hex: "#000000", x: 0, y: 0 },
  abLoop: { a: null, b: null },
  dupScan: { running: false, cancel: false, clusters: [] },
  compare: {
    open: false,
    mode: "dual", // dual | curtain
    sync: true,
    splitPct: 50,
    idA: -1,
    idB: -1,
    a: { scale: 1, fit: 1, tx: 0, ty: 0, w: 0, h: 0 },
    b: { scale: 1, fit: 1, tx: 0, ty: 0, w: 0, h: 0 }
  },

  // Render token to avoid stale async image loads
  viewerLoadToken: 0
};

// ---------- Toast & Blocking Busy Loader ----------
let toastTimer = null;
function ping(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), 1900);
}

const busyLoader = createBlockingLoaderController({
  overlayEl: $("busyOverlay"),
  titleEl: $("busyTitle"),
  subEl: $("busySub"),
  inertTarget: appRoot,
  extraCoverageCheck: () => (
    privacyCurtain.classList.contains("show") ||
    $("livingWall").classList.contains("show") ||
    $("triageOverlay").classList.contains("show")
  )
});
const syncAppRootInert = () => busyLoader.syncInert();
const showBusyLoader = (title = "Working…", sub = "Please wait a moment") => busyLoader.show(title, sub);
const updateBusyLoader = (title, sub) => busyLoader.update(title, sub);
const hideBusyLoader = (force = false) => busyLoader.hide(force);
const runWithLoader = (title, sub, fn) => busyLoader.run(title, sub, () => fn(updateBusyLoader));

// ---------- LRU Blob URL Pool (keeps RAM tiny even with 20,000+ files!) ----------
const urlLRU = new Map(); // itemId -> { item, url }
const pinnedIds = new Set();

function refreshPinnedIds() {
  pinnedIds.clear();
  if (!state.activeList.length) return;
  const n = state.activeList.length;
  for (let d = -3; d <= 3; d++) {
    const i = (state.idx + d + n) % n;
    const it = state.items[state.activeList[i]];
    if (it) pinnedIds.add(it.id);
  }
}

function evictLRUIfNeeded() {
  if (urlLRU.size <= MAX_LRU_URLS) return;
  for (const [id, entry] of urlLRU) {
    if (urlLRU.size <= MAX_LRU_URLS - 30) break;
    if (pinnedIds.has(id)) continue;
    if (entry.url && entry.url.startsWith("blob:")) {
      try { URL.revokeObjectURL(entry.url); } catch {}
    }
    entry.item.url = null;
    urlLRU.delete(id);
  }
}

async function ensureItemFile(item) {
  if (item.file) return item.file;
  if (item.handle) {
    const f = await item.handle.getFile();
    item.size = f.size;
    item.mtime = f.lastModified;
    return f;
  }
  if (item.source === "server" && item.serverUrl) {
    const resp = await fetch(item.serverUrl);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    return new File([blob], item.name, { type: blob.type || item.mimeType || "application/octet-stream", lastModified: item.mtime || Date.now() });
  }
  if (item.source === "gdrive" && item.driveId) {
    const blob = await fetchDriveMediaBlob(item);
    if (!blob) return null;
    return new File([blob], item.name, { type: blob.type || item.mimeType || "application/octet-stream", lastModified: item.mtime || Date.now() });
  }
  return null;
}

// ---------- Fast Local Thumbnail Generator (4-way worker queue for >300KB local images) ----------
const localThumbLRU = new Map(); // itemId -> blobUrl
const MAX_LOCAL_THUMBS = 320;
let activeLocalThumbJobs = 0;
const localThumbQueue = [];

function runNextLocalThumb() {
  while (activeLocalThumbJobs < 4 && localThumbQueue.length) {
    const job = localThumbQueue.shift();
    activeLocalThumbJobs++;
    (async () => {
      try {
        const f = await ensureItemFile(job.item);
        if (!f) { job.resolve(null); return; }
        if (f.size < 300 * 1024 || typeof createImageBitmap !== "function") {
          job.resolve(await getItemUrl(job.item));
          return;
        }
        const bmp = await createImageBitmap(f, { resizeWidth: 420, resizeQuality: "medium" });
        let blob = null;
        if (typeof OffscreenCanvas !== "undefined") {
          const oc = new OffscreenCanvas(bmp.width, bmp.height);
          oc.getContext("2d").drawImage(bmp, 0, 0);
          blob = await oc.convertToBlob({ type: "image/jpeg", quality: 0.78 });
        } else {
          const c = document.createElement("canvas");
          c.width = bmp.width;
          c.height = bmp.height;
          c.getContext("2d").drawImage(bmp, 0, 0);
          blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.78));
        }
        bmp.close?.();
        if (!blob) { job.resolve(await getItemUrl(job.item)); return; }
        const url = URL.createObjectURL(blob);
        localThumbLRU.set(job.item.id, url);
        if (localThumbLRU.size > MAX_LOCAL_THUMBS) {
          const firstKey = localThumbLRU.keys().next().value;
          const oldUrl = localThumbLRU.get(firstKey);
          localThumbLRU.delete(firstKey);
          try { URL.revokeObjectURL(oldUrl); } catch {}
        }
        job.resolve(url);
      } catch {
        job.resolve(await getItemUrl(job.item));
      } finally {
        activeLocalThumbJobs--;
        runNextLocalThumb();
      }
    })();
  }
}

function getLocalDownscaledThumb(item) {
  if (localThumbLRU.has(item.id)) {
    const u = localThumbLRU.get(item.id);
    localThumbLRU.delete(item.id);
    localThumbLRU.set(item.id, u);
    return Promise.resolve(u);
  }
  if (item._thumbPromise) return item._thumbPromise;
  item._thumbPromise = new Promise((resolve) => {
    localThumbQueue.push({ item, resolve });
    runNextLocalThumb();
  }).finally(() => { item._thumbPromise = null; });
  return item._thumbPromise;
}

async function getItemThumbUrl(item) {
  if (!item) return null;
  if (item.source === "server") {
    if (item.type === "image" && item.serverThumbUrl) return item.serverThumbUrl;
    if (item.serverUrl) return item.serverUrl;
  }
  if (item.source === "gdrive") {
    if (item.url && urlLRU.has(item.id)) return item.url;
    if (prefs.dataSaver && item.driveThumb) {
      return resizeDriveThumb(item.driveThumb, 360);
    }
    if (item.driveThumb && item.type === "video") {
      return resizeDriveThumb(item.driveThumb, 420);
    }
  }
  if (item.source === "local" && item.type === "image" && !(item.url && urlLRU.has(item.id))) {
    return getLocalDownscaledThumb(item);
  }
  return getItemUrl(item);
}

async function getItemUrl(item, opts = {}) {
  if (!item) return null;
  if (item.source === "server" && item.serverUrl) {
    return item.serverUrl;
  }
  const wantFull = !!opts.fullRes;

  // For Google Drive photos in Data-Saver mode, serve crisp ~150KB screen preview until user zooms in!
  if (item.source === "gdrive" && !wantFull && prefs.dataSaver && item.type === "image" && item.driveThumb && !(item.url && urlLRU.has(item.id))) {
    return resizeDriveThumb(item.driveThumb, 1600);
  }

  if (item.url && urlLRU.has(item.id)) {
    const entry = urlLRU.get(item.id);
    urlLRU.delete(item.id);
    urlLRU.set(item.id, entry);
    return item.url;
  }
  if (item._urlPromise) return item._urlPromise;

  item._urlPromise = (async () => {
    try {
      if (item.source === "gdrive" && item.driveId) {
        if (item.type === "video" && prefs.dataSaver && item.size > 150 * 1024 * 1024 && !item._confirmedLarge) {
          const ok = await nativeDialogs.confirm({
            title: "Stream Large Video?",
            message: `"${item.name}" is ${fmtBytes(item.size)}. Stream full video over network?`,
            confirmLabel: "Stream Video"
          });
          if (!ok) return null;
          item._confirmedLarge = true;
        }
        const blob = await fetchDriveMediaBlob(item);
        if (!blob) return null;
        const url = URL.createObjectURL(blob);
        item.url = url;
        urlLRU.set(item.id, { item, url });
        evictLRUIfNeeded();
        return url;
      }
      const f = await ensureItemFile(item);
      if (!f) return null;
      const url = URL.createObjectURL(f);
      item.url = url;
      urlLRU.set(item.id, { item, url });
      evictLRUIfNeeded();
      return url;
    } catch {
      return null;
    } finally {
      item._urlPromise = null;
    }
  })();
  return item._urlPromise;
}

function revokeAllUrls() {
  for (const { item, url } of urlLRU.values()) {
    if (url && url.startsWith("blob:")) {
      try { URL.revokeObjectURL(url); } catch {}
    }
    item.url = null;
  }
  urlLRU.clear();
  for (const u of localThumbLRU.values()) {
    if (u && u.startsWith("blob:")) {
      try { URL.revokeObjectURL(u); } catch {}
    }
  }
  localThumbLRU.clear();
}

// ---------- Apply Preferences ----------
let lastCols = 0;
function computeCols(width = appRoot?.clientWidth || window.innerWidth) {
  const w = width || window.innerWidth;
  let base = 2;
  if (w >= 1450) base = 6;
  else if (w >= 1120) base = 5;
  else if (w >= 820) base = 4;
  else if (w >= 540) base = 3;
  else base = 2;

  if (prefs.density === 0) base = Math.min(8, base + 1);
  if (prefs.density === 2) base = Math.max(2, base - 1);
  return base;
}

function syncResponsiveCols(force = false) {
  const nextCols = computeCols();
  if (force || nextCols !== lastCols) {
    lastCols = nextCols;
    document.documentElement.style.setProperty("--cols", String(nextCols));
    if (prefs.layout === "masonry" && state.activeList.length) {
      resetAndRenderGallery();
    }
  }
}

function applyPrefsToUI() {
  document.documentElement.dataset.theme = prefs.theme;
  syncResponsiveCols(true);
  document.documentElement.style.setProperty("--grid-ratio", prefs.gridRatio);

  $("optTheme").value = prefs.theme;
  $("optSwipeMode").value = prefs.swipeMode;
  $("optSlideSec").value = String(prefs.slideMs);
  $("optAmbient").checked = !!prefs.ambient;
  $("optKenBurns").checked = !!prefs.kenBurns;
  $("optVideoAuto").checked = !!prefs.videoAuto;
  $("optAutoBlur").checked = !!prefs.autoBlur;
  $("optDataSaver").checked = !!prefs.dataSaver;
  $("driveDataSaverChk").checked = !!prefs.dataSaver;
  $("optGridRatio").value = prefs.gridRatio;

  filmstrip.classList.toggle("hidden", !prefs.filmstrip);
  $("filmstripToggleBtn").classList.toggle("active", !!prefs.filmstrip);
  $("groupModeSelect").value = prefs.groupMode;

  if (!prefs.ambient) ambientBg.classList.remove("on");
  updateLayoutIcon();
  saveFavs();
}

function updateLayoutIcon() {
  const isMasonry = prefs.layout === "masonry";
  $("layoutToggleBtn").classList.toggle("active", isMasonry);
  $("layoutIcon").innerHTML = isMasonry
    ? '<rect x="3" y="3" width="7" height="11" rx="1"/><rect x="14" y="3" width="7" height="6" rx="1"/><rect x="14" y="13" width="7" height="8" rx="1"/><rect x="3" y="17" width="7" height="4" rx="1"/>'
    : '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>';
}

// ---------- View Transitions + Navigation ----------
function showScreen(name, useTransition = true) {
  const prev = state.screen;
  if (prev === name && name !== "viewer") return;

  const applyDom = () => {
    if (prev === "viewer" && name !== "viewer") {
      state.viewerLoadToken++;
      pauseActiveVideo();
      stopSlideshow();
      if (state.loupe.active) setLoupeActive(false);
      infoPanel.open = false;
      adjustPanel.open = false;
      twinsRail.open = false;
      if (state.crop.active) setCropActive(false);
    }
    state.screen = name;
    [screenHome, screenGallery, screenViewer].forEach((s) => s.classList.remove("active"));
    [tabHome, tabGallery, tabViewer].forEach((t) => t.classList.remove("active"));

    appRoot.classList.toggle("viewer-mode", name === "viewer");

    if (name === "home") {
      screenHome.classList.add("active");
      tabHome.classList.add("active");
    } else if (name === "gallery") {
      screenGallery.classList.add("active");
      tabGallery.classList.add("active");
      highlightCurrentTile();
    } else if (name === "viewer") {
      screenViewer.classList.add("active");
      tabViewer.classList.add("active");
    }
    updateBatchBar();
  };

  const routeFocus = () => {
    if (state.screen !== name) return;
    const target = name === "home" ? screenHome : name === "gallery" ? screenGallery : screenViewer;
    target.focus({ preventScroll: true });
  };

  // A transition snapshot can intercept the first tap on the viewer toolbar.
  const touchViewer = name === "viewer" && window.matchMedia("(any-pointer: coarse)").matches;
  if (useTransition && !touchViewer && document.startViewTransition && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const vt = document.startViewTransition(applyDom);
    // Resizing or rotating while navigating can skip the animation.
    vt.ready.catch(() => {});
    vt.finished.catch(() => {}).finally(routeFocus);
  } else {
    applyDom();
    routeFocus();
  }
}

// ---------- Smart Grouping Engine ----------
function buildGroups() {
  const useFolder = prefs.groupMode === "folder" && state.hasSubfolders;
  const map = new Map();
  const albumMap = new Map();
  const allIndices = [];

  for (let i = 0; i < state.items.length; i++) {
    const it = state.items[i];
    if (it.deleted) continue;
    allIndices.push(i);
    const cur = peekCur(it.relPath);
    for (const alb of cur.albums) {
      const ak = "album:" + alb.toLowerCase();
      if (!albumMap.has(ak)) albumMap.set(ak, { key: ak, label: alb, indices: [], isAlbum: true });
      albumMap.get(ak).indices.push(i);
    }
  }

  if (useFolder) {
    for (const i of allIndices) {
      const k = state.items[i].folderKey;
      if (!map.has(k)) map.set(k, { key: k, label: k, indices: [] });
      map.get(k).indices.push(i);
    }
  } else {
    const rawBuckets = new Map();
    const misc = [];

    for (const i of allIndices) {
      const it = state.items[i];
      const stem = it.seriesKey;
      if (!stem) {
        misc.push(i);
        continue;
      }
      const normKey = stem.toLowerCase();
      if (!rawBuckets.has(normKey)) {
        rawBuckets.set(normKey, { key: "series:" + normKey, label: stem, indices: [] });
      }
      rawBuckets.get(normKey).indices.push(i);
    }

    for (const bucket of rawBuckets.values()) {
      if (bucket.indices.length >= 3) {
        map.set(bucket.key, bucket);
      } else {
        for (const idx of bucket.indices) misc.push(idx);
      }
    }

    if (misc.length) {
      map.set("__MISC__", { key: "__MISC__", label: "Misc / Single Files", indices: misc });
    }
  }

  const albumGroups = [...albumMap.values()].sort((a, b) => NAT_COLLATOR.compare(a.label, b.label));
  const smartGroups = smartPlaylists.map((sp) => ({
    key: `smart:${sp.id}`,
    label: `⚡ ${sp.name}`,
    indices: runSmartPlaylist(state.items, sp, { getCur: peekCur, favorites, metaMap }),
    isSmart: true,
    smartId: sp.id
  }));
  const customGroups = [...map.values()];

  state.groups = [
    { key: "__ALL__", label: "All Media", indices: allIndices, isVirtual: true },
    ...smartGroups,
    ...albumGroups,
    ...customGroups
  ];

  if (!state.groups.some((g) => g.key === state.activeGroupKey)) {
    state.activeGroupKey = "__ALL__";
  }
  refreshTagAndAlbumSelectors();
}

function updateFilterCounts() {
  const group = state.groups.find((g) => g.key === state.activeGroupKey);
  const pool = group ? group.indices : [];
  const counts = emptyCounts();
  for (const idx of pool) {
    const it = state.items[idx];
    if (it && !it.deleted) countItem(counts, it, peekCur(it.relPath));
  }
  displayCounts(counts);
}

function emptyCounts() {
  return { visibleTotal: 0, img: 0, gif: 0, vid: 0, fav: 0, rated: 0, hidden: 0 };
}

function countItem(counts, it, cur) {
  if (cur.hidden) { counts.hidden++; return false; }
  counts.visibleTotal++;
  if (it.type === "video") counts.vid++;
  else if (it.type === "gif") counts.gif++;
  else counts.img++;
  if (cur.rating > 0) counts.rated++;
  const favorite = favorites.has(it.relPath);
  if (favorite) counts.fav++;
  return favorite;
}

function displayCounts(counts) {
  $("cntAll").textContent = counts.visibleTotal.toLocaleString();
  $("cntImg").textContent = counts.img.toLocaleString();
  $("cntGif").textContent = counts.gif.toLocaleString();
  $("cntVid").textContent = counts.vid.toLocaleString();
  $("cntFav").textContent = counts.fav.toLocaleString();
  $("cntRated").textContent = counts.rated.toLocaleString();
  $("cntHidden").textContent = counts.hidden.toLocaleString();
}

function rebuildActiveList(preserveCurrentItem = false) {
  const prevItem = preserveCurrentItem ? currentItem() : null;
  const group = state.groups.find((g) => g.key === state.activeGroupKey);
  const pool = group ? group.indices : [];
  const q = state.searchQuery.trim().toLowerCase();
  const f = state.activeFilter;
  const rf = state.ratingFilter;
  const tf = state.tagFilter;

  // Count the whole group before filtering, using the same metadata read.
  const counts = emptyCounts();
  const byType = state.sortMode === "type" ? { video: [], gif: [], image: [] } : null;
  const ratings = state.sortMode === "rating-desc" ? new Float64Array(state.items.length) : null;
  const out = [];
  for (let i = 0; i < pool.length; i++) {
    const idx = pool[i];
    const it = state.items[idx];
    if (!it || it.deleted) continue;
    const cur = peekCur(it.relPath);
    const favorite = countItem(counts, it, cur);
    if (f === "hidden") {
      if (!cur.hidden) continue;
    } else {
      if (cur.hidden) continue;
      if (f === "image" && it.type !== "image") continue;
      if (f === "gif" && it.type !== "gif") continue;
      if (f === "video" && it.type !== "video") continue;
      if (f === "fav" && !favorite) continue;
      if (f === "rated" && cur.rating <= 0) continue;
    }
    if (rf === -1 && cur.rating !== 0) continue;
    if (rf > 0 && cur.rating < rf) continue;
    if (tf && !cur.tags.includes(tf)) continue;
    if (state.moodFilter) {
      const mm = metaMap.get(it.relPath);
      if (!mm || mm.mood !== state.moodFilter) continue;
    }
    if (state.dateFilter && it.ym !== state.dateFilter) continue;
    if (q) {
      const hitName = it.lower.includes(q);
      const hitTag = !hitName && cur.tags.length > 0 && cur.tags.some((t) => t.toLowerCase().includes(q));
      const hitNote = !hitName && !hitTag && cur.note && cur.note.toLowerCase().includes(q);
      if (!hitName && !hitTag && !hitNote) continue;
    }
    if (byType) { byType[it.type].push(idx); continue; }
    if (ratings) ratings[idx] = cur.rating;
    out.push(idx);
  }

  // state.items is pre-sorted in natural name-asc order at load time — integer sort is ~1000x faster than localeCompare!
  if (state.sortMode === "name-asc") {
    // pool is already in ascending id order for all standard groups; ensure ascending safely in O(n) or fast int sort
    let sorted = true;
    for (let i = 1; i < out.length; i++) {
      if (out[i] < out[i - 1]) { sorted = false; break; }
    }
    if (!sorted) out.sort((a, b) => a - b);
  } else if (state.sortMode === "name-desc") {
    let sorted = true;
    for (let i = 1; i < out.length; i++) {
      if (out[i] < out[i - 1]) { sorted = false; break; }
    }
    if (sorted) out.reverse();
    else out.sort((a, b) => b - a);
  } else if (state.sortMode === "rating-desc") {
    out.sort((a, b) => {
      const d = ratings[b] - ratings[a];
      return d !== 0 ? d : a - b;
    });
  } else if (byType) {
    // Smart playlists may arrive out of order. Preserve the ascending id tie-break.
    for (const bucket of [byType.video, byType.gif, byType.image]) {
      bucket.sort((a, b) => a - b);
      for (const id of bucket) out.push(id);
    }
  } else if (state.sortMode === "shuffle") {
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
  }

  state.activeList = out;
  if (prevItem) {
    const found = out.indexOf(prevItem.id);
    state.idx = found >= 0 ? found : clamp(state.idx, 0, Math.max(0, out.length - 1));
  } else {
    state.idx = 0;
  }

  // Prune any selections no longer in the active filtered list
  if (state.selectedIds.size) {
    const visibleSet = new Set(out);
    for (const id of [...state.selectedIds]) {
      if (!visibleSet.has(id)) state.selectedIds.delete(id);
    }
    updateBatchBar();
  }

  filmstripWindowStart = -1;
  activeGroupLabel.textContent = group ? group.label : "All Media";
  displayCounts(counts);
  resetAndRenderGallery();
}

// ---------- Lazy-Loading Virtualized Chunked Gallery ----------
const tileObserver = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    const tile = entry.target;
    const itemId = Number(tile.dataset.itemId);
    const item = state.items[itemId];
    if (!item) continue;
    hydrateTile(tile, item);
  }
}, { root: galleryScroll, rootMargin: "260px 0px" });

const sentinelObserver = new IntersectionObserver((entries) => {
  if (entries.some((e) => e.isIntersecting)) {
    appendGalleryBatch();
  }
}, { root: galleryScroll, rootMargin: "600px 0px" });

sentinelObserver.observe(gallerySentinel);

async function hydrateTile(tile, item) {
  const mediaEl = tile.querySelector("img, video");
  if (!mediaEl) return;
  if (mediaEl.dataset.hydrated === "1") {
    tileObserver.unobserve(tile);
    return;
  }

  // On Private Server, don't let gallery video tiles steal HTTP sockets from images while scrolling!
  if (item.type === "video" && item.source === "server") {
    mediaEl.preload = "none";
    mediaEl.dataset.lazyVideoUrl = item.serverUrl || "";
    mediaEl.dataset.hydrated = "1";
    tile.classList.add("loaded");
    tileObserver.unobserve(tile);
    return;
  }

  const url = await getItemThumbUrl(item);
  if (!url || !tile.isConnected) return;
  if (mediaEl.dataset.loadedUrl === url) {
    tileObserver.unobserve(tile);
    return;
  }

  mediaEl.dataset.loadedUrl = url;
  mediaEl.dataset.hydrated = "1";
  if (item.type === "video") {
    if (item.source === "gdrive" && url.startsWith("http")) {
      mediaEl.poster = url;
      tile.classList.add("loaded");
    } else {
      if (mediaEl.src !== url) mediaEl.src = url;
      tile.classList.add("loaded");
    }
    tileObserver.unobserve(tile);
  } else {
    mediaEl.referrerPolicy = "no-referrer";
    mediaEl.loading = "lazy";
    mediaEl.onerror = async () => {
      if (item.source === "server" && !mediaEl.dataset.fbTried && item.serverUrl && mediaEl.src !== item.serverUrl) {
        mediaEl.dataset.fbTried = "1";
        mediaEl.src = item.serverUrl;
        return;
      }
      if (item.source === "gdrive" && !mediaEl.dataset.fbTried) {
        mediaEl.dataset.fbTried = "1";
        const fb = await getItemUrl(item, { fullRes: true });
        if (fb && mediaEl.isConnected) mediaEl.src = fb;
      }
    };
    mediaEl.onload = () => {
      if ((item.source !== "gdrive" || !prefs.dataSaver) && item.source !== "server") {
        item.w = mediaEl.naturalWidth || item.w;
        item.h = mediaEl.naturalHeight || item.h;
      }
      tile.classList.add("loaded");
      tileObserver.unobserve(tile);
    };
    if (mediaEl.src !== url) mediaEl.src = url;
    if (mediaEl.complete && mediaEl.naturalWidth) {
      tile.classList.add("loaded");
      tileObserver.unobserve(tile);
    }
  }
}

function createTileElement(item, listIndex) {
  const cur = getCur(item.relPath);
  const tile = document.createElement("div");
  tile.className = "tile"
    + (listIndex === state.idx && state.screen !== "home" ? " is-current" : "")
    + (state.selectedIds.has(item.id) ? " is-selected" : "")
    + (cur.hidden ? " is-hidden-item" : "");
  tile.dataset.itemId = String(item.id);
  tile.dataset.listIdx = String(listIndex);
  tile.tabIndex = 0;
  tile.title = item.relPath;

  const skel = document.createElement("div");
  skel.className = "tile-skeleton";
  tile.appendChild(skel);

  const chk = document.createElement("div");
  chk.className = "tile-check";
  chk.textContent = "✓";
  tile.appendChild(chk);

  if (item.type === "video") {
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.loop = true;
    v.preload = "metadata";
    tile.appendChild(v);

    tile.addEventListener("pointerenter", () => {
      if (!v.src && v.dataset.lazyVideoUrl) {
        v.preload = "metadata";
        v.src = v.dataset.lazyVideoUrl;
      }
      if (v.src) v.play().catch(() => {});
    });
    tile.addEventListener("pointerleave", () => {
      if (!v.paused) v.pause();
    });

    const badge = document.createElement("span");
    badge.className = "tile-badge vid";
    badge.textContent = "VID";
    tile.appendChild(badge);
  } else {
    const img = document.createElement("img");
    img.alt = item.name;
    img.decoding = "async";
    tile.appendChild(img);

    if (item.type === "gif") {
      const badge = document.createElement("span");
      badge.className = "tile-badge gif";
      badge.textContent = "GIF";
      tile.appendChild(badge);
    }
  }

  const fav = document.createElement("button");
  fav.type = "button";
  fav.className = "tile-fav" + (favorites.has(item.relPath) ? " on" : "");
  fav.setAttribute("aria-label", "Toggle favorite");
  fav.innerHTML = '<svg class="ic sm" viewBox="0 0 24 24"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>';
  if (favorites.has(item.relPath)) fav.querySelector("svg").classList.add("filled");
  fav.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleFavorite(item, fav);
  });
  tile.appendChild(fav);

  if (cur.rating > 0) {
    const stars = document.createElement("div");
    stars.className = "tile-stars";
    stars.textContent = `★${cur.rating}`;
    tile.appendChild(stars);
  }

  const cap = document.createElement("div");
  cap.className = "tile-caption";
  cap.textContent = item.name;
  tile.appendChild(cap);

  const open = (e) => {
    if (state.selectMode || (e && (e.ctrlKey || e.metaKey || e.shiftKey))) {
      if (!state.selectMode) setSelectMode(true);
      toggleTileSelection(item.id, listIndex, !!(e && e.shiftKey));
      return;
    }
    state.idx = listIndex;
    showScreen("viewer");
    renderViewer();
  };
  tile.addEventListener("click", (e) => open(e));
  tile.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(e); }
  });

  tileObserver.observe(tile);
  return tile;
}

function resetAndRenderGallery() {
  tileObserver.disconnect();
  mediaGrid.replaceChildren();
  state.renderedCount = 0;
  state.masonryCols = [];
  state.masonryHeights = [];
  galleryScroll.scrollTop = 0;

  const isMasonry = prefs.layout === "masonry";
  mediaGrid.classList.toggle("masonry-mode", isMasonry);

  if (!state.activeList.length) {
    galleryEmpty.style.display = "block";
    galleryEmptyMsg.textContent = state.activeFilter === "fav"
      ? "Tap the heart icon on any photo or video to save favorites."
      : "Try clearing your search or switching groups.";
    gallerySentinel.textContent = "";
    galleryStats.textContent = "0 items";
    return;
  }

  galleryEmpty.style.display = "none";

  if (isMasonry) {
    const colCount = computeCols();
    for (let c = 0; c < colCount; c++) {
      const col = document.createElement("div");
      col.className = "masonry-col";
      mediaGrid.appendChild(col);
      state.masonryCols.push(col);
      state.masonryHeights.push(0);
    }
  }

  appendGalleryBatch();
}

function appendGalleryBatch() {
  const total = state.activeList.length;
  if (state.renderedCount >= total) {
    gallerySentinel.textContent = total > 0 ? `All ${total.toLocaleString()} items shown` : "";
    return;
  }

  const end = Math.min(total, state.renderedCount + BATCH_SIZE);
  const isMasonry = prefs.layout === "masonry";

  if (isMasonry) {
    for (let i = state.renderedCount; i < end; i++) {
      const item = state.items[state.activeList[i]];
      const tile = createTileElement(item, i);
      // Append to shortest column (using actual height when available, fallback to balanced count)
      let bestCol = 0;
      let minH = Infinity;
      for (let c = 0; c < state.masonryCols.length; c++) {
        const h = state.masonryCols[c].offsetHeight || state.masonryHeights[c];
        if (h < minH) { minH = h; bestCol = c; }
      }
      state.masonryCols[bestCol].appendChild(tile);
      state.masonryHeights[bestCol] += 220;
    }
  } else {
    const frag = document.createDocumentFragment();
    for (let i = state.renderedCount; i < end; i++) {
      const item = state.items[state.activeList[i]];
      frag.appendChild(createTileElement(item, i));
    }
    mediaGrid.appendChild(frag);
  }

  state.renderedCount = end;
  const strong = document.createElement("strong");
  strong.textContent = total.toLocaleString();
  galleryStats.replaceChildren(strong, ` item${total === 1 ? "" : "s"} • Showing ${state.renderedCount.toLocaleString()}`);

  gallerySentinel.textContent = state.renderedCount < total
    ? `Loading more… (${state.renderedCount.toLocaleString()} / ${total.toLocaleString()})`
    : `End of collection • ${total.toLocaleString()} items`;
}

function highlightCurrentTile() {
  const prev = mediaGrid.querySelector(".tile.is-current");
  if (prev) prev.classList.remove("is-current");
  const cur = mediaGrid.querySelector(`.tile[data-list-idx="${state.idx}"]`);
  if (cur) {
    cur.classList.add("is-current");
    cur.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
}

function toggleFavorite(item, tileBtn = null) {
  if (!item) return;
  const isFav = favorites.has(item.relPath);
  if (isFav) favorites.delete(item.relPath);
  else favorites.add(item.relPath);
  saveFavs();
  updateFilterCounts();

  const nowOn = !isFav;
  if (tileBtn) {
    tileBtn.classList.toggle("on", nowOn);
    tileBtn.querySelector("svg").classList.toggle("filled", nowOn);
  } else {
    const tb = mediaGrid.querySelector(`.tile[data-item-id="${item.id}"] .tile-fav`);
    if (tb) {
      tb.classList.toggle("on", nowOn);
      tb.querySelector("svg").classList.toggle("filled", nowOn);
    }
  }

  const cur = currentItem();
  if (cur && cur.id === item.id) syncViewerFavBtn();
  ping(nowOn ? "Added to Favorites ♥" : "Removed from Favorites");

  if (state.activeFilter === "fav" && !nowOn) {
    rebuildActiveList(true);
  }
}

function syncViewerFavBtn() {
  const it = currentItem();
  const on = !!(it && favorites.has(it.relPath));
  favBtn.classList.toggle("heart-on", on);
  favIcon.classList.toggle("filled", on);
}

// ---------- Groups Dialog Rendering ----------
function renderGroupsDialog() {
  const list = $("groupList");
  list.replaceChildren();
  const q = $("groupSearchInput").value.trim().toLowerCase();
  const sortBy = $("groupSortSelect").value;

  $("groupsDialogSub").textContent = `${state.folderName || "Library"} • ${state.items.length.toLocaleString()} files • ${state.groups.length.toLocaleString()} groups`;

  const virtuals = state.groups.filter((g) => g.isVirtual);
  let others = state.groups.filter((g) => !g.isVirtual);

  if (q) {
    others = others.filter((g) => g.label.toLowerCase().includes(q));
  }

  if (sortBy === "count") {
    others.sort((a, b) => b.indices.length - a.indices.length);
  } else {
    others.sort((a, b) => NAT_COLLATOR.compare(a.label, b.label));
  }

  const shown = [...(q ? [] : virtuals), ...others.slice(0, 250)];
  const frag = document.createDocumentFragment();

  for (const g of shown) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "group-row" + (g.key === state.activeGroupKey ? " active" : "");

    const main = document.createElement("div");
    main.className = "group-row-main";
    const nm = document.createElement("div");
    nm.className = "group-row-name";
    nm.textContent = g.label;
    const sub = document.createElement("div");
    sub.className = "group-row-sub";
    sub.textContent = g.isVirtual
      ? "Complete library"
      : g.isSmart
        ? "Smart Dynamic Playlist"
        : g.isAlbum
          ? "Custom Album"
          : (prefs.groupMode === "folder" && state.hasSubfolders ? "Folder" : "Auto-detected series");
    main.append(nm, sub);

    const cnt = document.createElement("span");
    cnt.className = "group-count";
    cnt.textContent = g.indices.length.toLocaleString();

    btn.append(main, cnt);
    btn.addEventListener("click", () => {
      state.activeGroupKey = g.key;
      groupsDialog.close();
      runWithLoader(`Opening ${g.label}…`, `${g.indices.length.toLocaleString()} items`, () => {
        rebuildActiveList(false);
        ping(`Opened: ${g.label}`);
      });
    });
    frag.appendChild(btn);
  }

  if (others.length > 250) {
    const note = document.createElement("p");
    note.style.cssText = "text-align:center;font-size:12px;color:var(--muted);margin:8px 0 0;";
    note.textContent = `Showing top 250 of ${others.length.toLocaleString()} groups — use the filter box above to narrow down.`;
    frag.appendChild(note);
  }

  list.appendChild(frag);
}

// ============================================================
// IMMERSIVE VIEWER + PRECISION ZOOM / PAN PHYSICS ENGINE
// ============================================================
function currentItem() {
  if (!state.activeList.length) return null;
  const id = state.activeList[state.idx];
  return state.items[id] || null;
}

function getRotatedDims() {
  const w0 = state.baseW || state.naturalW || stage.clientWidth * 0.85 || 800;
  const h0 = state.baseH || state.naturalH || stage.clientHeight * 0.85 || 600;
  return computeRotatedDims(w0, h0, state.rot);
}

function sizeVideoToViewport(vid) {
  if (!vid || !state.naturalW || !state.naturalH) return;
  const padding = state.cinemaMode ? 0 : 16;
  const vw = Math.max(1, (stage.clientWidth || window.innerWidth) - padding);
  const vh = Math.max(1, (stage.clientHeight || window.innerHeight) - padding);
  const rot90 = ((state.rot % 180) + 180) % 180 === 90;
  const nw = rot90 ? state.naturalH : state.naturalW;
  const nh = rot90 ? state.naturalW : state.naturalH;
  const s = Math.min(vw / nw, vh / nh, 1.5);
  const bw = Math.max(1, Math.round(state.naturalW * s));
  const bh = Math.max(1, Math.round(state.naturalH * s));
  vid.style.width = `${bw}px`;
  vid.style.height = `${bh}px`;
  state.baseW = bw;
  state.baseH = bh;
}

function computeFitAndFill() {
  const vw = stage.clientWidth || window.innerWidth;
  const vh = stage.clientHeight || window.innerHeight;
  const { rw, rh } = getRotatedDims();
  const { fitScale, fillScale } = computeFitAndFillScales(vw, vh, rw, rh, state.cinemaMode ? 0 : 16);
  state.fitScale = fitScale;
  state.fillScale = fillScale;
}

  function getMinMaxScale() {
  const minS = Math.min(state.fitScale * 0.65, 0.15);
  const maxS = Math.max(state.fitScale * 14, 12);
  return { minS, maxS };
}

function getPanBounds(scale = state.scale) {
  const vw = stage.clientWidth || window.innerWidth;
  const vh = stage.clientHeight || window.innerHeight;
  const { rw, rh } = getRotatedDims();
  return computePanBounds(vw, vh, rw, rh, scale);
}

function clampPanValues(tx, ty, scale = state.scale) {
  const vw = stage.clientWidth || window.innerWidth;
  const vh = stage.clientHeight || window.innerHeight;
  const { rw, rh } = getRotatedDims();
  return clampPan(tx, ty, vw, vh, rw, rh, scale);
}

  function stopMotion() {
  if (state.animRaf) { cancelAnimationFrame(state.animRaf); state.animRaf = 0; }
  if (state.inertiaRaf) { cancelAnimationFrame(state.inertiaRaf); state.inertiaRaf = 0; }
}

function applyTransform() {
  const totalRot = state.rot + (state.adj.straight || 0);
  mediaWrap.style.transform =
    `translate(-50%, -50%) translate3d(${state.tx}px, ${state.ty}px, 0) scale(${state.scale}) rotate(${totalRot}deg) scaleX(${state.flipX ? -1 : 1})`;

  const trueScale = (state.baseW && state.naturalW) ? (state.scale * (state.baseW / state.naturalW)) : state.scale;
  const truePct = Math.round(trueScale * 100);
  zoomReadout.textContent = `${truePct}%`;
  minimapBadge.textContent = `${truePct}%`;

  // Sync slider logarithmically between fitScale and maxS
  const { maxS } = getMinMaxScale();
  const lo = state.fitScale || 0.1;
  if (state.scale <= lo * 1.001) {
    zoomSlider.value = "0";
  } else {
    const t = Math.log(state.scale / lo) / Math.log(maxS / lo);
    zoomSlider.value = String(clamp(t * 100, 0, 100));
  }

  updateMinimap();
  updateViewerMeta();

  // Auto-upgrade Google Drive Data-Saver preview to full lossless original when zooming in!
  const curIt = currentItem();
  if (
    curIt && curIt.source === "gdrive" && curIt.type === "image" &&
    prefs.dataSaver && !curIt._hdUpgrading && !(curIt.url && urlLRU.has(curIt.id)) &&
    state.scale > state.fitScale * 1.65
  ) {
    upgradeCurrentDriveImageToFullRes(curIt);
  }
}

function animateTransformTo(targetScale, targetTx, targetTy, duration = 230) {
  stopMotion();
  const clamped = clampPanValues(targetTx, targetTy, targetScale);
  const s0 = state.scale, x0 = state.tx, y0 = state.ty;
  const ds = targetScale - s0, dx = clamped.tx - x0, dy = clamped.ty - y0;
  if (Math.abs(ds) < 0.0005 && Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) {
    state.scale = targetScale; state.tx = clamped.tx; state.ty = clamped.ty;
    applyTransform();
    return;
  }

  const start = performance.now();
  const tick = (now) => {
    const p = clamp((now - start) / duration, 0, 1);
    const e = 1 - Math.pow(1 - p, 3); // cubic ease-out
    state.scale = s0 + ds * e;
    state.tx = x0 + dx * e;
    state.ty = y0 + dy * e;
    applyTransform();
    if (p < 1) state.animRaf = requestAnimationFrame(tick);
    else state.animRaf = 0;
  };
  state.animRaf = requestAnimationFrame(tick);
}

function fitToScreen(animate = false) {
  const vid = mediaWrap.querySelector("video");
  if (vid && state.naturalW && state.naturalH) sizeVideoToViewport(vid);
  computeFitAndFill();
  if (animate) animateTransformTo(state.fitScale, 0, 0, 220);
  else {
    stopMotion();
    state.scale = state.fitScale;
    state.tx = 0;
    state.ty = 0;
    applyTransform();
  }
}

function fillScreen(animate = true) {
  computeFitAndFill();
  if (animate) animateTransformTo(state.fillScale, 0, 0, 220);
  else {
    stopMotion();
    state.scale = state.fillScale;
    state.tx = 0;
    state.ty = 0;
    applyTransform();
  }
}

function oneToOne(animate = true) {
  const ratio = (state.baseW && state.naturalW) ? (state.naturalW / state.baseW) : 1;
  if (animate) animateTransformTo(ratio, 0, 0, 220);
  else {
    stopMotion();
    state.scale = ratio;
    state.tx = 0;
    state.ty = 0;
    applyTransform();
  }
}

// Exact cursor-anchored zoom!
function zoomAtPoint(nextScale, clientX, clientY, animate = false) {
  const { minS, maxS } = getMinMaxScale();
  const clampedS = clamp(nextScale, minS, maxS);
  const rect = stage.getBoundingClientRect();
  const px = clientX - rect.left - rect.width / 2;
  const py = clientY - rect.top - rect.height / 2;

  const { tx: ntx, ty: nty } = computeCursorAnchoredZoom({ tx: state.tx, ty: state.ty, prevScale: state.scale, nextScale: clampedS, px, py });

  if (animate) {
    animateTransformTo(clampedS, ntx, nty, 220);
  } else {
    stopMotion();
    const b = clampPanValues(ntx, nty, clampedS);
    state.scale = clampedS;
    state.tx = b.tx;
    state.ty = b.ty;
    applyTransform();
  }
}

function zoomCenter(factor) {
  const rect = stage.getBoundingClientRect();
  zoomAtPoint(state.scale * factor, rect.left + rect.width / 2, rect.top + rect.height / 2, true);
}

// ---------- Zoom Minimap ----------
function updateMinimap() {
  const it = currentItem();
  const show = !!(it && it.type !== "video" && state.naturalW > 0 && state.scale > state.fitScale * 1.18 && !state.cinemaMode);
  minimap.classList.toggle("show", show);
  if (!show) return;

  const { rw, rh } = getRotatedDims();
  const vw = stage.clientWidth || window.innerWidth;
  const vh = stage.clientHeight || window.innerHeight;

  const mw = minimap.clientWidth || 120;
  const mh = minimap.clientHeight || 90;

  // Fit image box inside minimap
  const ms = Math.min(mw / rw, mh / rh);
  const dispW = rw * ms;
  const dispH = rh * ms;
  const offX = (mw - dispW) / 2;
  const offY = (mh - dispH) / 2;

  const scaledW = rw * state.scale;
  const scaledH = rh * state.scale;

  const fracW = clamp(vw / scaledW, 0.06, 1);
  const fracH = clamp(vh / scaledH, 0.06, 1);
  const rectW = dispW * fracW;
  const rectH = dispH * fracH;

  // Center of visible viewport in normalized image coords [-0.5, 0.5]
  const normX = -state.tx / scaledW;
  const normY = -state.ty / scaledH;

  const rx = offX + (0.5 + normX) * dispW - rectW / 2;
  const ry = offY + (0.5 + normY) * dispH - rectH / 2;

  minimapRect.style.left = `${clamp(rx, offX, offX + dispW - rectW)}px`;
  minimapRect.style.top = `${clamp(ry, offY, offY + dispH - rectH)}px`;
  minimapRect.style.width = `${rectW}px`;
  minimapRect.style.height = `${rectH}px`;
}

// Interactive Minimap dragging!
let minimapDragging = false;
function panFromMinimap(e) {
  const rect = minimap.getBoundingClientRect();
  const { rw, rh } = getRotatedDims();
  const ms = Math.min(rect.width / rw, rect.height / rh);
  const dispW = rw * ms;
  const dispH = rh * ms;
  const offX = (rect.width - dispW) / 2;
  const offY = (rect.height - dispH) / 2;

  const nx = clamp((e.clientX - rect.left - offX) / dispW, 0, 1) - 0.5;
  const ny = clamp((e.clientY - rect.top - offY) / dispH, 0, 1) - 0.5;

  const scaledW = rw * state.scale;
  const scaledH = rh * state.scale;
  const clamped = clampPanValues(-nx * scaledW, -ny * scaledH, state.scale);
  stopMotion();
  state.tx = clamped.tx;
  state.ty = clamped.ty;
  applyTransform();
}
minimap.addEventListener("pointerdown", (e) => {
  e.stopPropagation();
  minimapDragging = true;
  minimap.setPointerCapture(e.pointerId);
  panFromMinimap(e);
});
minimap.addEventListener("pointermove", (e) => {
  if (!minimapDragging) return;
  e.stopPropagation();
  panFromMinimap(e);
});
minimap.addEventListener("pointerup", () => { minimapDragging = false; });
minimap.addEventListener("pointercancel", () => { minimapDragging = false; });

// ---------- Stage Pointer / Pinch / Swipe / Double-Tap / Wheel ----------
const activePointers = new Map();
let gestureMode = "none"; // none | pan | swipe | pinch
let dragStart = { x: 0, y: 0, tx: 0, ty: 0, time: 0 };
let lastPtr = { x: 0, y: 0, time: 0 };
let pinchState = { dist: 0, midX: 0, midY: 0 };
let tapTimer = null;
let lastTapTime = 0;
let lastTapPos = { x: 0, y: 0 };
let swipeAxis = null; // 'x' | 'y'
let swipeOffset = { x: 0, y: 0 };

function isVideoControlArea(e) {
  const vid = mediaWrap.querySelector("video");
  if (!vid) return false;
  const r = vid.getBoundingClientRect();
  // Native controls sit along the bottom ~62px of the video
  return e.clientY >= r.bottom - 64 && e.clientY <= r.bottom + 8 && e.clientX >= r.left && e.clientX <= r.right;
}

stage.addEventListener("pointerdown", (e) => {
  if (!currentItem()) return;
  if (e.button !== 0 && e.pointerType === "mouse") return;
  if (isVideoControlArea(e)) return;

  stopMotion();
  stage.setPointerCapture(e.pointerId);
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

  if (activePointers.size === 1) {
    dragStart = { x: e.clientX, y: e.clientY, tx: state.tx, ty: state.ty, time: performance.now() };
    lastPtr = { x: e.clientX, y: e.clientY, time: performance.now() };
    state.vx = 0;
    state.vy = 0;
    swipeAxis = null;
    swipeOffset = { x: 0, y: 0 };
    gestureMode = state.scale > state.fitScale * 1.03 ? "pan" : "swipe";
    stage.classList.add("is-dragging");
  } else if (activePointers.size === 2) {
    gestureMode = "pinch";
    slideTrack.style.transition = "";
    slideTrack.style.transform = "";
    swipePill.classList.remove("show");
    const [p1, p2] = [...activePointers.values()];
    pinchState.dist = Math.hypot(p1.x - p2.x, p1.y - p2.y) || 1;
    pinchState.midX = (p1.x + p2.x) / 2;
    pinchState.midY = (p1.y + p2.y) / 2;
  }
});

stage.addEventListener("pointermove", (e) => {
  if (!activePointers.has(e.pointerId)) return;
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

  const now = performance.now();

  if (activePointers.size === 2 && gestureMode === "pinch") {
    const [p1, p2] = [...activePointers.values()];
    const dist = Math.hypot(p1.x - p2.x, p1.y - p2.y) || 1;
    const midX = (p1.x + p2.x) / 2;
    const midY = (p1.y + p2.y) / 2;

    const factor = dist / pinchState.dist;
    const dMidX = midX - pinchState.midX;
    const dMidY = midY - pinchState.midY;

    // Pan by midpoint delta AND zoom around midpoint simultaneously!
    const { minS, maxS } = getMinMaxScale();
    const nextS = clamp(state.scale * factor, minS, maxS);
    const rect = stage.getBoundingClientRect();
    const px = midX - rect.left - rect.width / 2;
    const py = midY - rect.top - rect.height / 2;

    const ratio = nextS / (state.scale || 1);
    state.tx = px - (px - (state.tx + dMidX)) * ratio;
    state.ty = py - (py - (state.ty + dMidY)) * ratio;
    state.scale = nextS;
    applyTransform();

    pinchState.dist = dist;
    pinchState.midX = midX;
    pinchState.midY = midY;
    return;
  }

  if (activePointers.size === 1) {
    const dxTotal = e.clientX - dragStart.x;
    const dyTotal = e.clientY - dragStart.y;
    const dt = Math.max(4, now - lastPtr.time);
    state.vx = (e.clientX - lastPtr.x) / dt;
    state.vy = (e.clientY - lastPtr.y) / dt;
    lastPtr = { x: e.clientX, y: e.clientY, time: now };

    if (gestureMode === "pan") {
      const { maxTx, maxTy } = getPanBounds(state.scale);
      let nx = dragStart.tx + dxTotal;
      let ny = dragStart.ty + dyTotal;
      // Soft rubber-band past edges
      if (nx > maxTx) nx = maxTx + (nx - maxTx) * 0.28;
      if (nx < -maxTx) nx = -maxTx + (nx + maxTx) * 0.28;
      if (ny > maxTy) ny = maxTy + (ny - maxTy) * 0.28;
      if (ny < -maxTy) ny = -maxTy + (ny + maxTy) * 0.28;
      state.tx = nx;
      state.ty = ny;
      applyTransform();
    } else if (gestureMode === "swipe") {
      if (!swipeAxis && (Math.abs(dxTotal) > 10 || Math.abs(dyTotal) > 10)) {
        if (prefs.swipeMode === "horizontal") swipeAxis = "x";
        else if (prefs.swipeMode === "vertical") swipeAxis = "y";
        else swipeAxis = Math.abs(dxTotal) >= Math.abs(dyTotal) ? "x" : "y";
      }
      if (swipeAxis === "x") {
        swipeOffset.x = dxTotal;
        swipeOffset.y = 0;
        const fade = clamp(1 - Math.abs(dxTotal) / (stage.clientWidth * 0.9), 0.35, 1);
        slideTrack.style.transition = "none";
        slideTrack.style.transform = `translate3d(${dxTotal}px, 0, 0)`;
        slideTrack.style.opacity = String(fade);
        if (Math.abs(dxTotal) > 48) {
          swipePill.textContent = dxTotal < 0 ? "Next →" : "← Previous";
          swipePill.classList.add("show");
        } else {
          swipePill.classList.remove("show");
        }
      } else if (swipeAxis === "y") {
        swipeOffset.x = 0;
        swipeOffset.y = dyTotal;
        const fade = clamp(1 - Math.abs(dyTotal) / (stage.clientHeight * 0.9), 0.35, 1);
        slideTrack.style.transition = "none";
        slideTrack.style.transform = `translate3d(0, ${dyTotal}px, 0)`;
        slideTrack.style.opacity = String(fade);
        if (Math.abs(dyTotal) > 48) {
          swipePill.textContent = dyTotal < 0 ? "Next ↑" : "↓ Previous";
          swipePill.classList.add("show");
        } else {
          swipePill.classList.remove("show");
        }
      }
    }
  }
});

function startPanInertia() {
  let vx = state.vx * 16; // px per frame
  let vy = state.vy * 16;
  const { maxTx, maxTy } = getPanBounds(state.scale);

  // If already out of bounds, spring back cleanly
  if (Math.abs(state.tx) > maxTx + 0.5 || Math.abs(state.ty) > maxTy + 0.5) {
    animateTransformTo(state.scale, state.tx, state.ty, 220);
    return;
  }

  if (Math.hypot(vx, vy) < 1.2) return;

  const stepInertia = () => {
    vx *= 0.91;
    vy *= 0.91;
    state.tx += vx;
    state.ty += vy;

    const b = clampPanValues(state.tx, state.ty, state.scale);
    if (b.tx !== state.tx) { state.tx = b.tx; vx = 0; }
    if (b.ty !== state.ty) { state.ty = b.ty; vy = 0; }
    applyTransform();

    if (Math.hypot(vx, vy) > 0.35) {
      state.inertiaRaf = requestAnimationFrame(stepInertia);
    } else {
      state.inertiaRaf = 0;
    }
  };
  state.inertiaRaf = requestAnimationFrame(stepInertia);
}

function finishPointer(e, cancelled = false) {
  if (!activePointers.has(e.pointerId)) return;
  activePointers.delete(e.pointerId);

  if (activePointers.size === 0) {
    stage.classList.remove("is-dragging");
    swipePill.classList.remove("show");

    const moved = Math.hypot(e.clientX - dragStart.x, e.clientY - dragStart.y);
    const elapsed = performance.now() - dragStart.time;

    if (!cancelled && gestureMode === "pinch") {
      // Snap back to fitScale if pinched smaller than fit
      if (state.scale < state.fitScale) {
        fitToScreen(true);
      } else {
        const b = clampPanValues(state.tx, state.ty, state.scale);
        if (Math.abs(b.tx - state.tx) > 1 || Math.abs(b.ty - state.ty) > 1) {
          animateTransformTo(state.scale, b.tx, b.ty, 200);
        }
      }
    } else if (!cancelled && gestureMode === "pan") {
      if (moved < 8 && elapsed < 260) {
        handleStageTap(e.clientX, e.clientY);
      } else {
        startPanInertia();
      }
    } else if (!cancelled && gestureMode === "swipe") {
      if (moved < 10 && elapsed < 280) {
        resetSlideTrack();
        handleStageTap(e.clientX, e.clientY);
      } else if (swipeAxis === "x") {
        const triggered = Math.abs(swipeOffset.x) > 68 || Math.abs(state.vx) > 0.45;
        if (triggered && state.activeList.length > 1) {
          const dir = swipeOffset.x < 0 ? 1 : -1;
          animateSwipeTransition(dir, "x");
        } else {
          resetSlideTrack(true);
        }
      } else if (swipeAxis === "y") {
        const triggered = Math.abs(swipeOffset.y) > 68 || Math.abs(state.vy) > 0.45;
        if (triggered && state.activeList.length > 1) {
          const dir = swipeOffset.y < 0 ? 1 : -1;
          animateSwipeTransition(dir, "y");
        } else {
          resetSlideTrack(true);
        }
      } else {
        resetSlideTrack(true);
      }
    } else {
      resetSlideTrack(true);
    }

    gestureMode = "none";
    swipeAxis = null;
  } else if (activePointers.size === 1) {
    // Transition cleanly from 2-finger pinch to 1-finger pan
    const rem = [...activePointers.values()][0];
    dragStart = { x: rem.x, y: rem.y, tx: state.tx, ty: state.ty, time: performance.now() };
    lastPtr = { x: rem.x, y: rem.y, time: performance.now() };
    gestureMode = "pan";
  }
}

stage.addEventListener("pointerup", (e) => finishPointer(e, false));
stage.addEventListener("pointercancel", (e) => finishPointer(e, true));

function resetSlideTrack(animated = false) {
  slideTrack.style.transition = animated ? "transform 0.22s var(--ease-out), opacity 0.22s ease" : "none";
  slideTrack.style.transform = "translate3d(0, 0, 0)";
  slideTrack.style.opacity = "1";
}

function animateSwipeTransition(dir, axis) {
  const outDist = axis === "x" ? -dir * Math.min(stage.clientWidth * 0.36, 260) : -dir * Math.min(stage.clientHeight * 0.36, 260);
  slideTrack.style.transition = "transform 0.14s ease-out, opacity 0.14s ease-out";
  slideTrack.style.transform = axis === "x" ? `translate3d(${outDist}px, 0, 0)` : `translate3d(0, ${outDist}px, 0)`;
  slideTrack.style.opacity = "0";

  setTimeout(() => {
    step(dir, false);
    const inDist = -outDist * 0.55;
    slideTrack.style.transition = "none";
    slideTrack.style.transform = axis === "x" ? `translate3d(${inDist}px, 0, 0)` : `translate3d(0, ${inDist}px, 0)`;
    slideTrack.style.opacity = "0";
    requestAnimationFrame(() => {
      slideTrack.style.transition = "transform 0.22s var(--ease-out), opacity 0.2s ease";
      slideTrack.style.transform = "translate3d(0, 0, 0)";
      slideTrack.style.opacity = "1";
    });
  }, 135);
}

function handleStageTap(cx, cy) {
  const now = performance.now();
  const isDouble = (now - lastTapTime < 280) && Math.hypot(cx - lastTapPos.x, cy - lastTapPos.y) < 36;
  lastTapTime = now;
  lastTapPos = { x: cx, y: cy };

  if (isDouble) {
    clearTimeout(tapTimer);
    tapTimer = null;
    // Double-tap / double-click: toggle between Fit and 2.5× (or 1:1 if larger) centered on tap point!
    if (state.scale > state.fitScale * 1.15) {
      fitToScreen(true);
    } else {
      const target = Math.max(state.fitScale * 2.5, 1.0);
      zoomAtPoint(target, cx, cy, true);
    }
    return;
  }

  // Single tap toggles Cinema Mode (unless panels are open, in which case close panels first)
  clearTimeout(tapTimer);
  tapTimer = setTimeout(() => {
    tapTimer = null;
    if (infoPanel.open || adjustPanel.open) {
      infoPanel.open = false;
      adjustPanel.open = false;
      return;
    }
    setCinemaMode(!state.cinemaMode);
  }, 240);
}

// Smooth exponential Mouse Wheel & Trackpad Zoom!
stage.addEventListener("wheel", (e) => {
  if (!currentItem() || state.screen !== "viewer") return;
  e.preventDefault();

  // Normalize delta across mouse wheel / trackpad
  let dy = e.deltaY;
  if (e.deltaMode === 1) dy *= 28;
  else if (e.deltaMode === 2) dy *= 320;

  // Ctrl+wheel (trackpad pinch) is finer; regular wheel is crisp
  const sensitivity = e.ctrlKey ? 0.006 : 0.0022;
  const factor = Math.exp(-dy * sensitivity);
  zoomAtPoint(state.scale * factor, e.clientX, e.clientY, false);
}, { passive: false });

// ---------- Cinema Mode ----------
function setCinemaMode(on) {
  state.cinemaMode = on;
  viewer.classList.toggle("cinema", on);
  if (on) {
    infoPanel.open = false;
    adjustPanel.open = false;
  }
  updateMinimap();
}

// ---------- Preloader (idx+1, idx-1 deferred so active photo always wins bandwidth) ----------
const preloadImgs = [];
let preloadTimer = 0;
function preloadNeighbors() {
  refreshPinnedIds();
  clearTimeout(preloadTimer);
  const n = state.activeList.length;
  if (n < 2) return;
  const capturedIdx = state.idx;
  preloadTimer = setTimeout(async () => {
    if (state.idx !== capturedIdx || state.screen !== "viewer") return;
    preloadImgs.length = 0;
    const offsets = [1, -1];
    for (const off of offsets) {
      const idx = (capturedIdx + off + n) % n;
      const it = state.items[state.activeList[idx]];
      if (!it || it.type === "video") continue;
      const url = await getItemUrl(it);
      if (!url || state.idx !== capturedIdx) continue;
      const img = new Image();
      img.decoding = "async";
      img.fetchPriority = "low";
      img.src = url;
      preloadImgs.push(img);
    }
  }, 140);
}

// ---------- Viewer Render ----------
function pauseActiveVideo() {
  const v = mediaWrap.querySelector("video");
  if (v) {
    try { v.pause(); } catch {}
  }
}

async function renderViewer() {
  const it = currentItem();
  const token = ++state.viewerLoadToken;
  stopMotion();
  stopKenBurns();
  pauseActiveVideo();
  mediaWrap.replaceChildren();
  videoTools.classList.remove("show");
  minimap.classList.remove("show");
  ambientBg.classList.remove("on");
  clearABLoop(true);

  if (!it) {
    viewerStatus.textContent = "No media loaded";
    vTitle.textContent = "No media loaded";
    vSub.textContent = "";
    jumpToItem.disabled = true;
    return;
  }

  viewerStatus.textContent = "Loading media…";
  state.rot = 0;
  state.flipX = false;
  state.naturalW = it.w || 0;
  state.naturalH = it.h || 0;
  state.baseW = 0;
  state.baseH = 0;

  syncViewerFavBtn();
  updateViewerMeta();
  renderFilmstrip();
  updateInfoPanel();

  const url = await getItemUrl(it);
  if (token !== state.viewerLoadToken) return;
  if (!url) {
    viewerStatus.textContent = "Could not read this file.";
    return;
  }

  const showMediaError = (message) => {
    if (token !== state.viewerLoadToken) return;
    mediaWrap.replaceChildren();
    videoTools.classList.remove("show");
    minimap.classList.remove("show");
    ambientBg.classList.remove("on");
    viewerStatus.textContent = message;
  };

  if (it.type === "video") {
    if (state.loupe.active) setLoupeActive(false);

    const vid = document.createElement("video");
    vid.className = "stage-media";
    vid.style.visibility = "hidden";
    vid.controls = true;
    vid.playsInline = true;
    vid.loop = !state.slideOn && prefs.videoAuto;
    vid.muted = state.videoMuted;
    vid.playbackRate = state.videoSpeed;
    vid.preload = "auto";

    vid.addEventListener("loadedmetadata", () => {
      if (token !== state.viewerLoadToken) return;
      state.naturalW = vid.videoWidth || 1280;
      state.naturalH = vid.videoHeight || 720;
      it.w = state.naturalW;
      it.h = state.naturalH;
      fitToScreen(false);
      vid.style.visibility = "visible";
      videoTools.classList.add("show");
      viewerStatus.textContent = "";
      updateInfoPanel();
      if (prefs.videoAuto || state.slideOn) {
        vid.play().catch(() => {});
      }
      syncVideoPlayIcon(vid);
    }, { once: true });

    vid.addEventListener("error", () => {
      showMediaError("This browser could not play the video. The format may be unsupported or the file may be damaged.");
    }, { once: true });
    vid.addEventListener("play", () => syncVideoPlayIcon(vid));
    vid.addEventListener("pause", () => syncVideoPlayIcon(vid));
    vid.addEventListener("timeupdate", () => {
      if (state.abLoop.a != null && state.abLoop.b != null && state.abLoop.b > state.abLoop.a) {
        if (vid.currentTime >= state.abLoop.b || vid.currentTime < state.abLoop.a - 0.15) {
          vid.currentTime = state.abLoop.a;
        }
      }
    });
    vid.addEventListener("ended", () => {
      syncVideoPlayIcon(vid);
      if (state.slideOn) step(1);
    });

    mediaWrap.appendChild(vid);
    vid.src = url;
    syncMuteIcon();
    syncVideoPlayIcon(vid);
    speedBtn.textContent = `${state.videoSpeed}×`;
  } else {
    const img = document.createElement("img");
    img.className = "stage-media";
    img.style.visibility = "hidden";
    img.referrerPolicy = "no-referrer";
    img.alt = it.name;
    img.decoding = "async";
    img.loading = "eager";
    img.fetchPriority = "high";

    let triedOriginal = false;
    img.addEventListener("error", async () => {
      if (token !== state.viewerLoadToken) return;
      if (!triedOriginal && it.source === "gdrive" && it.type === "image" && it.driveThumb && prefs.dataSaver) {
        triedOriginal = true;
        const originalUrl = await getItemUrl(it, { fullRes: true });
        if (token !== state.viewerLoadToken) return;
        if (originalUrl && originalUrl !== img.src) {
          img.src = originalUrl;
          return;
        }
      }
      showMediaError("This browser could not display the image. The format may be unsupported or the file may be damaged.");
    });

    const onReady = () => {
      if (token !== state.viewerLoadToken) return;
      state.naturalW = img.naturalWidth || 800;
      state.naturalH = img.naturalHeight || 600;
      state.baseW = state.naturalW;
      state.baseH = state.naturalH;
      it.w = state.naturalW;
      it.h = state.naturalH;
      fitToScreen(false);
      img.style.visibility = "visible";
      viewerStatus.textContent = "";
      const loadedUrl = img.currentSrc || img.src;
      minimapImg.src = loadedUrl;
      if (prefs.ambient) {
        ambientBg.style.backgroundImage = `url("${loadedUrl}")`;
        ambientBg.classList.add("on");
      }
      analyzeImageColorsAndHash(it, img);
      updateInfoPanel();
      if (state.loupe.active) updateLoupeAt(state.loupe.x, state.loupe.y);
      if (state.slideOn && prefs.kenBurns) startKenBurns();
    };

    img.addEventListener("load", onReady, { once: true });
    mediaWrap.appendChild(img);
    img.src = url;
  }

  preloadNeighbors();
  saveSessionDebounced();
  if (state.crop.active) setCropActive(false);
  if (twinsRail.open) refreshVisualTwins();
  if (state.slideOn) restartSlideCountdown();
}

function updateViewerMeta() {
  const it = currentItem();
  if (!it) return;
  vTitle.textContent = it.name;

  const parts = [
    `${(state.idx + 1).toLocaleString()} / ${state.activeList.length.toLocaleString()}`
  ];
  if (state.naturalW && state.naturalH) parts.push(`${state.naturalW}×${state.naturalH}`);
  if (it.size != null) parts.push(fmtBytes(it.size));
  if (state.rot !== 0) parts.push(`${state.rot}°`);
  vSub.textContent = parts.join("  •  ");
  jumpToItem.disabled = state.activeList.length < 2;
}

// ---------- Filmstrip ----------
let filmstripWindowStart = -1;
let filmstripWindowEnd = -1;

function renderFilmstrip() {
  const total = state.activeList.length;
  if (!total) { filmstrip.replaceChildren(); return; }

  const half = 22;
  const start = Math.max(0, state.idx - half);
  const end = Math.min(total - 1, state.idx + half);

  // If current idx is still comfortably inside rendered window, just update active highlight
  if (
    filmstrip.children.length > 0 &&
    state.idx >= filmstripWindowStart + 4 &&
    state.idx <= filmstripWindowEnd - 4
  ) {
    const prev = filmstrip.querySelector(".f-thumb.active");
    if (prev) prev.classList.remove("active");
    const cur = filmstrip.querySelector(`.f-thumb[data-lidx="${state.idx}"]`);
    if (cur) {
      cur.classList.add("active");
      cur.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
    }
    return;
  }

  filmstripWindowStart = start;
  filmstripWindowEnd = end;
  filmstrip.replaceChildren();
  const frag = document.createDocumentFragment();

  for (let i = start; i <= end; i++) {
    const it = state.items[state.activeList[i]];
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "f-thumb" + (i === state.idx ? " active" : "");
    btn.dataset.lidx = String(i);
    btn.title = `${i + 1}. ${it.name}`;

    if (it.type === "video") {
      const lbl = document.createElement("div");
      lbl.className = "f-thumb-vid";
      lbl.textContent = "VID";
      btn.appendChild(lbl);
    } else {
      const img = document.createElement("img");
      img.alt = "";
      img.referrerPolicy = "no-referrer";
      img.decoding = "async";
      btn.appendChild(img);
      getItemThumbUrl(it).then((u) => { if (u && img.isConnected) img.src = u; });
    }

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (state.idx === i) return;
      state.idx = i;
      renderViewer();
    });
    frag.appendChild(btn);
  }

  filmstrip.appendChild(frag);
  const activeBtn = filmstrip.querySelector(".f-thumb.active");
  if (activeBtn) {
    activeBtn.scrollIntoView({ inline: "center", block: "nearest" });
  }
}

// ---------- Stepping & Random ----------
function step(dir, subtleFade = true) {
  const n = state.activeList.length;
  if (!n) return;
  state.idx = (state.idx + dir + n) % n;
  if (subtleFade) {
    slideTrack.style.transition = "none";
    slideTrack.style.opacity = "0.55";
    requestAnimationFrame(() => {
      slideTrack.style.transition = "opacity 0.16s ease";
      slideTrack.style.opacity = "1";
    });
  }
  renderViewer();
}

function jumpRandom() {
  const n = state.activeList.length;
  if (n < 2) { ping("Need 2+ items for random"); return; }
  let next = state.idx;
  while (next === state.idx) next = Math.floor(Math.random() * n);
  state.idx = next;
  if (state.screen !== "viewer") showScreen("viewer");
  renderViewer();
  ping(`Random #${(next + 1).toLocaleString()}`);
}

// ---------- Slideshow + Ken Burns ----------
function stopKenBurns() {
  if (state.kenBurnsRaf) { cancelAnimationFrame(state.kenBurnsRaf); state.kenBurnsRaf = 0; }
}
function startKenBurns() {
  stopKenBurns();
  const startScale = state.fitScale;
  const endScale = startScale * 1.12;
  const dirX = (Math.random() - 0.5) * 28;
  const dirY = (Math.random() - 0.5) * 22;
  const start = performance.now();
  const dur = prefs.slideMs;

  const tick = (now) => {
    if (!state.slideOn || !prefs.kenBurns || state.screen !== "viewer") return;
    const p = clamp((now - start) / dur, 0, 1);
    state.scale = startScale + (endScale - startScale) * p;
    state.tx = dirX * p;
    state.ty = dirY * p;
    applyTransform();
    if (p < 1) state.kenBurnsRaf = requestAnimationFrame(tick);
  };
  state.kenBurnsRaf = requestAnimationFrame(tick);
}

function restartSlideCountdown() {
  cancelAnimationFrame(state.slideRaf);
  const it = currentItem();
  if (!state.slideOn || !it) return;

  // For videos, wait for 'ended' event instead of cutting off mid-playback
  if (it.type === "video") {
    slideProgressFill.style.width = "100%";
    const v = mediaWrap.querySelector("video");
    if (v) { v.loop = false; v.play().catch(() => {}); }
    return;
  }

  state.slideStartTime = performance.now();
  const tick = (now) => {
    if (!state.slideOn) return;
    const pct = clamp(((now - state.slideStartTime) / prefs.slideMs) * 100, 0, 100);
    slideProgressFill.style.width = `${pct}%`;
    if (pct >= 100) {
      step(1);
    } else {
      state.slideRaf = requestAnimationFrame(tick);
    }
  };
  state.slideRaf = requestAnimationFrame(tick);
}

function startSlideshow() {
  if (state.activeList.length < 2) { ping("Need at least 2 items for slideshow"); return; }
  state.slideOn = true;
  slideProgress.classList.add("active");
  $("playBtn").classList.add("active");
  $("playIcon").innerHTML = '<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>';
  if (state.screen !== "viewer") {
    showScreen("viewer");
    renderViewer();
  } else {
    restartSlideCountdown();
    if (prefs.kenBurns && currentItem()?.type !== "video") startKenBurns();
  }
  ping(`Slideshow started (${prefs.slideMs / 1000}s)`);
}

function stopSlideshow() {
  if (!state.slideOn) return;
  state.slideOn = false;
  cancelAnimationFrame(state.slideRaf);
  stopKenBurns();
  slideProgress.classList.remove("active");
  slideProgressFill.style.width = "0%";
  $("playBtn").classList.remove("active");
  $("playIcon").innerHTML = '<polygon points="5 3 19 12 5 21 5 3"/>';
}

function toggleSlideshow() {
  state.slideOn ? stopSlideshow() : startSlideshow();
}

// ---------- Info Panel & Adjustments ----------
async function updateInfoPanel() {
  if (!infoPanel.open) return;
  const it = currentItem();
  if (!it) return;

  if (it.size == null) {
    await ensureItemFile(it);
  }
  // Parse real binary EXIF camera metadata once per JPEG
  if (it._exif === undefined && /\.jpe?g$/i.test(it.name || "")) {
    const f = it.file || (it.handle ? await ensureItemFile(it) : null);
    it._exif = f ? await readExifFromFile(f) : null;
  }

  // Sync curation controls (stars, tags, albums, note, hide) & palette
  syncCurationPanel(it);
  renderPaletteForItem(it);

  const mp = (it.w && it.h) ? `${((it.w * it.h) / 1e6).toFixed(2)} MP` : "—";
  const ratio = (it.w && it.h) ? `${(it.w / it.h).toFixed(2)} : 1` : "—";
  const rows = [
    ["Filename", it.name],
    ["Path", it.relPath],
    ["Type", `${it.type.toUpperCase()} (${it.ext})`],
    ["Dimensions", (it.w && it.h) ? `${it.w} × ${it.h} px` : "Loading…"],
    ["Megapixels", mp],
    ["Aspect Ratio", ratio],
    ["File Size", fmtBytes(it.size)],
    ["Modified", it.mtime ? new Date(it.mtime).toLocaleString() : "—"],
    ["Position", `${(state.idx + 1).toLocaleString()} of ${state.activeList.length.toLocaleString()}`]
  ];
  if (it._exif) {
    const ex = it._exif;
    const cam = [ex.make, ex.model].filter(Boolean).join(" ").trim();
    if (cam) rows.push(["Camera", cam]);
    if (ex.dateTaken) rows.push(["Date Taken", ex.dateTaken]);
    const exp = [ex.focalLength, ex.aperture, ex.shutter, ex.iso].filter(Boolean).join(" • ");
    if (exp) rows.push(["Exposure", exp]);
  }

  infoList.replaceChildren();
  for (const [k, v] of rows) {
    const dt = document.createElement("dt");
    dt.textContent = k;
    const dd = document.createElement("dd");
    dd.textContent = v;
    infoList.append(dt, dd);
  }
}

function buildCssFilterString() {
  const { bright, contrast, sat, warm, hue } = state.adj;
  const isDefault = bright === 100 && contrast === 100 && sat === 100 && warm === 0 && hue === 0;
  if (isDefault) return "none";
  return `brightness(${bright}%) contrast(${contrast}%) saturate(${sat}%) sepia(${warm}%) hue-rotate(${hue}deg)`;
}

function applyVisualAdjustments() {
  const { bright, contrast, sat, warm, hue, vig, straight } = state.adj;
  $("valBright").textContent = `${bright}%`;
  $("valContrast").textContent = `${contrast}%`;
  $("valSat").textContent = `${sat}%`;
  $("valWarm").textContent = `${warm}%`;
  $("valHue").textContent = `${hue}°`;
  $("valVig").textContent = `${vig}%`;
  $("valStraight").textContent = `${straight}°`;

  const filter = buildCssFilterString();
  document.documentElement.style.setProperty("--img-filter", filter);
  document.documentElement.style.setProperty("--vignette", String((vig / 100).toFixed(2)));
  const isDefault = filter === "none" && vig === 0 && straight === 0;
  $("adjustBtn").classList.toggle("active", !isDefault || state.crop.active);
  if (state.screen === "viewer" && currentItem()) applyTransform();
}

// ---------- Privacy Blur ----------
function syncVaultUI() {
  const locked = !!vaultRecord;
  $("vaultPinStatus").textContent = locked ? "PIN enabled (SHA-256 protected)" : "No PIN set (1-click unlock)";
  $("setVaultPinBtn").textContent = locked ? "Change PIN" : "Set PIN";
  $("clearVaultPinBtn").style.display = locked ? "inline-flex" : "none";
}

function setPrivacyBlur(on) {
  privacyCurtain.classList.toggle("show", on);
  syncAppRootInert();
  const hasPin = !!vaultRecord;
  $("vaultPinBox").classList.toggle("show", on && hasPin);
  $("privacyTitle").textContent = hasPin ? "Vault Locked" : "Privacy Shield Active";
  $("privacyHint").innerHTML = hasPin
    ? "Enter your Privacy PIN to resume"
    : "Click anywhere or press <b>B</b> to resume";
  $("vaultPinErr").textContent = "";
  $("vaultPinInput").value = "";

  if (on) {
    pauseActiveVideo();
    stopSlideshow();
    setAmbientSoundscape("off");
    if (wallState.open) {
      clearInterval(wallState.timer);
      $("livingWall").querySelectorAll("video").forEach((v) => v.pause());
    }
    if (triage.open) {
      $("triageOverlay").querySelectorAll("video").forEach((v) => v.pause());
    }
    if (hasPin) requestAnimationFrame(() => $("vaultPinInput").focus());
  } else if (wallState.open) {
    restartWallTimer();
  }
}

// ---------- Folder Scanning (Ultra-Fast Deferred Pipeline!) ----------
function setScanProgress(pct, label) {
  scanProgress.classList.add("show");
  progressBar.style.width = `${clamp(pct, 0, 100)}%`;
  scanStatusText.textContent = label;
  scanPctText.textContent = `${Math.round(pct)}%`;
  if (pct >= 100) {
    setTimeout(() => scanProgress.classList.remove("show"), 600);
  }
}

function finalizeLoadedItems(rawList, folderName, rootDirHandle = null) {
  stopSlideshow();
  revokeAllUrls();
  state.rootDirHandle = rootDirHandle;
  setSelectMode(false);
  if (state.compare.open) closeCompare();

  state.folderName = folderName || "Media";
  // Pre-sort once with cached Intl.Collator so every future filter/sort click is O(n) integer speed (~2ms)!
  const normalized = rawList.map((r) => ({ r, rel: normPath(r.relPath) }));
  normalized.sort((a, b) => NAT_COLLATOR.compare(a.rel, b.rel));

  state.items = new Array(normalized.length);
  let hasSub = false;

  for (let i = 0; i < normalized.length; i++) {
    const { r, rel } = normalized[i];
    if (!hasSub && rel.includes("/")) hasSub = true;
    const extMatch = r.name.match(/\.([^.]+)$/);
    state.items[i] = {
      id: i,
      name: r.name,
      relPath: rel,
      lower: rel.toLowerCase(),
      type: r.type,
      ext: extMatch ? extMatch[1].toUpperCase() : "?",
      size: r.size ?? null,
      mtime: r.mtime ?? null,
      ym: extractYearMonth(r.name, r.mtime),
      handle: r.handle || null,
      parentHandle: r.parentHandle || null,
      file: r.file || null,
      source: r.source || "local",
      serverUrl: r.serverUrl || null,
      serverThumbUrl: r.serverThumbUrl || null,
      driveId: r.driveId || null,
      driveThumb: r.driveThumb || null,
      mimeType: r.mimeType || "",
      folderKey: extractFolderKey(rel),
      seriesKey: extractSeriesStem(r.name),
      url: null,
      w: r.w || 0,
      h: r.h || 0,
      deleted: false
    };
  }

  state.serverActive = state.items.length > 0 && state.items[0].source === "server";
  $("serverSyncTopBtn").style.display = state.serverActive ? "inline-flex" : "none";
  $("serverRefreshBtn").style.display = state.serverActive ? "inline-flex" : "none";

  state.hasSubfolders = hasSub;
  if (hasSub && prefs.groupMode !== "folder") {
    prefs.groupMode = "folder";
    savePrefs(prefs);
    $("groupModeSelect").value = "folder";
  } else if (!hasSub) {
    prefs.groupMode = "smart";
    $("groupModeSelect").value = "smart";
  }

  state.activeGroupKey = "__ALL__";
  state.activeFilter = "all";
  state.ratingFilter = 0;
  state.tagFilter = "";
  state.moodFilter = "";
  state.dateFilter = "";
  state.searchQuery = "";
  searchInput.value = "";
  $("ratingFilter").value = "0";
  $("tagFilter").value = "";
  $("moodFilter").value = "";
  $("dateFilter").value = "";
  searchClear.classList.remove("show");
  document.querySelectorAll("#filterChips .chip").forEach((c) => {
    c.classList.toggle("active", c.dataset.filter === "all");
  });

  buildGroups();
  refreshDateFilter();
  rebuildActiveList(false);
  renderSerendipityStrip();

  appSub.textContent = `${state.folderName} • ${state.items.length.toLocaleString()} items`;
  setScanProgress(100, `Ready — ${state.items.length.toLocaleString()} files`);
  ping(`Loaded ${state.items.length.toLocaleString()} media files`);
  showScreen("gallery");
  checkOfferResume();
}

async function scanDirectoryHandle(dirHandle) {
  try {
    setScanProgress(5, `Indexing ${dirHandle.name}…`);
    appSub.textContent = `Scanning ${dirHandle.name}…`;

    const collected = [];
    let count = 0;

    async function walk(handle, prefix) {
      for await (const [name, entry] of handle.entries()) {
        if (name.startsWith(".")) continue;
        const rel = prefix ? `${prefix}/${name}` : name;
        if (entry.kind === "directory") {
          await walk(entry, rel);
        } else if (entry.kind === "file") {
          const type = detectType(name);
          if (type) {
            collected.push({ name, relPath: rel, type, handle: entry, parentHandle: handle });
            count++;
            if (count % 400 === 0) {
              setScanProgress(Math.min(88, 10 + Math.log10(count + 1) * 18), `Found ${count.toLocaleString()} media files…`);
              await new Promise((r) => setTimeout(r, 0));
            }
          }
        }
      }
    }

    await walk(dirHandle, "");
    if (!collected.length) {
      setScanProgress(100, "No supported images or videos found");
      ping("No images or videos found in folder");
      return;
    }

    await saveLastDirHandle(dirHandle);
    state.savedDirHandle = dirHandle;
    $("reconnectName").textContent = `Last folder: ${dirHandle.name}`;
    $("reconnectBanner").classList.add("show");

    finalizeLoadedItems(collected, dirHandle.name, dirHandle);
  } catch (err) {
    console.error(err);
    ping("Could not scan folder");
    scanProgress.classList.remove("show");
  }
}

async function openDirectoryPicker() {
  if (!window.showDirectoryPicker) {
    ping("Using fallback picker for this browser");
    fallbackDir.click();
    return;
  }
  try {
    const dir = await window.showDirectoryPicker({ mode: "read" });
    await scanDirectoryHandle(dir);
  } catch (err) {
    if (err && err.name !== "AbortError") {
      ping("Picker unavailable — trying fallback");
      fallbackDir.click();
    }
  }
}

async function reconnectLastFolder() {
  const h = state.savedDirHandle;
  if (!h) { openDirectoryPicker(); return; }
  try {
    let perm = await h.queryPermission({ mode: "read" });
    if (perm !== "granted") {
      perm = await h.requestPermission({ mode: "read" });
    }
    if (perm === "granted") {
      await scanDirectoryHandle(h);
    } else {
      ping("Permission denied — pick folder manually");
    }
  } catch {
    openDirectoryPicker();
  }
}

// Fallback <input webkitdirectory>
fallbackDir.addEventListener("change", (e) => {
  const files = [...(e.target.files || [])];
  if (!files.length) return;
  setScanProgress(15, `Reading ${files.length.toLocaleString()} files…`);

  const collected = [];
  let rootName = "Selected Files";
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const type = detectType(f.name);
    if (!type) continue;
    let rel = normPath(f.webkitRelativePath || f.name);
    const parts = rel.split("/");
    if (parts.length > 1) {
      rootName = parts[0];
      rel = parts.slice(1).join("/");
    }
    collected.push({ name: f.name, relPath: rel, type, file: f, size: f.size, mtime: f.lastModified });
  }
  fallbackDir.value = "";
  if (!collected.length) {
    ping("No supported images or videos selected");
    scanProgress.classList.remove("show");
    return;
  }
  finalizeLoadedItems(collected, rootName);
});

// ---------- Drag & Drop Folder / Files Support ----------
let dragDepth = 0;
window.addEventListener("dragenter", (e) => {
  if (!e.dataTransfer || !e.dataTransfer.types.includes("Files")) return;
  e.preventDefault();
  dragDepth++;
  dropOverlay.classList.add("show");
});
window.addEventListener("dragover", (e) => {
  if (!e.dataTransfer || !e.dataTransfer.types.includes("Files")) return;
  e.preventDefault();
});
window.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropOverlay.classList.remove("show");
});
window.addEventListener("drop", async (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropOverlay.classList.remove("show");

  const items = [...(e.dataTransfer?.items || [])];
  if (!items.length) return;

  // Prefer FileSystemHandle if a single directory was dropped
  if (items.length === 1 && typeof items[0].getAsFileSystemHandle === "function") {
    try {
      const handle = await items[0].getAsFileSystemHandle();
      if (handle && handle.kind === "directory") {
        await scanDirectoryHandle(handle);
        return;
      }
    } catch {}
  }

  // Fallback: traverse webkitGetAsEntry or plain files
  setScanProgress(10, "Reading dropped files…");
  const collected = [];
  let rootName = "Dropped Media";

  async function readEntry(entry, prefix) {
    if (entry.isFile) {
      const type = detectType(entry.name);
      if (!type) return;
      const file = await new Promise((res) => entry.file(res, () => res(null)));
      if (!file) return;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      collected.push({ name: entry.name, relPath: rel, type, file, size: file.size, mtime: file.lastModified });
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      const readBatch = () => new Promise((res) => reader.readEntries(res, () => res([])));
      let batch = await readBatch();
      while (batch.length) {
        for (const child of batch) {
          await readEntry(child, prefix ? `${prefix}/${entry.name}` : entry.name);
        }
        batch = await readBatch();
      }
    }
  }

  const entries = items.map((it) => it.webkitGetAsEntry?.()).filter(Boolean);
  if (entries.length) {
    if (entries.length === 1 && entries[0].isDirectory) {
      rootName = entries[0].name;
      const reader = entries[0].createReader();
      const readBatch = () => new Promise((res) => reader.readEntries(res, () => res([])));
      let batch = await readBatch();
      while (batch.length) {
        for (const child of batch) await readEntry(child, "");
        batch = await readBatch();
      }
    } else {
      for (const ent of entries) await readEntry(ent, "");
    }
  } else {
    for (const f of e.dataTransfer.files) {
      const type = detectType(f.name);
      if (type) collected.push({ name: f.name, relPath: f.name, type, file: f, size: f.size, mtime: f.lastModified });
    }
  }

  if (!collected.length) {
    ping("No images or videos in dropped items");
    scanProgress.classList.remove("show");
    return;
  }
  finalizeLoadedItems(collected, rootName);
});

// ---------- Event Wiring ----------
$("scanBtn").addEventListener("click", openDirectoryPicker);
$("scanCta").addEventListener("click", openDirectoryPicker);
$("fallbackBtn").addEventListener("click", () => fallbackDir.click());
$("fallbackCta").addEventListener("click", () => fallbackDir.click());
$("reconnectBtn").addEventListener("click", reconnectLastFolder);
$("brandHome").addEventListener("click", () => showScreen("home"));

tabHome.addEventListener("click", () => showScreen("home"));
tabGallery.addEventListener("click", () => {
  if (!state.items.length) { ping("Open a folder first"); showScreen("home"); return; }
  showScreen("gallery");
});
tabViewer.addEventListener("click", () => {
  if (!state.items.length) { ping("Open a folder first"); showScreen("home"); return; }
  showScreen("viewer");
  renderViewer();
});

// Gallery controls (with blocking loader feedback for large libraries)
function rebuildWithOptionalLoader(title, preserve = false) {
  if (state.items.length >= 2000) {
    return runWithLoader(title, `Updating ${state.items.length.toLocaleString()} items…`, () => rebuildActiveList(preserve));
  }
  rebuildActiveList(preserve);
}

let searchDebounce = null;
searchInput.addEventListener("input", () => {
  searchClear.classList.toggle("show", searchInput.value.length > 0);
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(() => {
    state.searchQuery = searchInput.value;
    rebuildActiveList(false);
  }, 160);
});
searchClear.addEventListener("click", () => {
  searchInput.value = "";
  searchClear.classList.remove("show");
  state.searchQuery = "";
  rebuildWithOptionalLoader("Clearing search…", false);
  searchInput.focus();
});

sortSelect.addEventListener("change", () => {
  state.sortMode = sortSelect.value;
  rebuildWithOptionalLoader("Sorting gallery…", true);
});

$("filterChips").addEventListener("click", (e) => {
  const chip = e.target.closest(".chip");
  if (!chip) return;
  state.activeFilter = chip.dataset.filter;
  document.querySelectorAll("#filterChips .chip").forEach((c) => c.classList.toggle("active", c === chip));
  rebuildWithOptionalLoader("Filtering gallery…", false);
});

$("resetFiltersBtn").addEventListener("click", () => {
  state.activeGroupKey = "__ALL__";
  state.activeFilter = "all";
  state.ratingFilter = 0;
  state.tagFilter = "";
  state.moodFilter = "";
  state.dateFilter = "";
  state.searchQuery = "";
  searchInput.value = "";
  $("ratingFilter").value = "0";
  $("tagFilter").value = "";
  $("moodFilter").value = "";
  $("dateFilter").value = "";
  searchClear.classList.remove("show");
  document.querySelectorAll("#filterChips .chip").forEach((c) => c.classList.toggle("active", c.dataset.filter === "all"));
  rebuildWithOptionalLoader("Resetting filters…", false);
});

$("layoutToggleBtn").addEventListener("click", () => {
  prefs.layout = prefs.layout === "grid" ? "masonry" : "grid";
  savePrefs(prefs);
  updateLayoutIcon();
  resetAndRenderGallery();
  ping(prefs.layout === "masonry" ? "Balanced Masonry layout" : "Uniform Grid layout");
});

$("densityBtn").addEventListener("click", () => {
  prefs.density = (prefs.density + 1) % 3;
  savePrefs(prefs);
  syncResponsiveCols(true);
  const names = ["Compact", "Comfortable", "Large"];
  ping(`Grid density: ${names[prefs.density]}`);
});

$("shuffleGalleryBtn").addEventListener("click", () => {
  state.sortMode = "shuffle";
  sortSelect.value = "shuffle";
  rebuildActiveList(false);
  ping("Shuffled collection");
});

$("randomGalleryBtn").addEventListener("click", jumpRandom);
$("randomViewerBtn").addEventListener("click", jumpRandom);
$("playFromGalleryBtn").addEventListener("click", () => {
  if (!state.activeList.length) return;
  startSlideshow();
});

galleryScroll.addEventListener("scroll", () => {
  backToTopBtn.classList.toggle("show", galleryScroll.scrollTop > 500);
}, { passive: true });
backToTopBtn.addEventListener("click", () => {
  galleryScroll.scrollTo({ top: 0, behavior: "smooth" });
});

// Groups dialog
$("openGroupsBtn").addEventListener("click", () => {
  if (!state.items.length) return;
  renderGroupsDialog();
  groupsDialog.showModal();
});
$("groupSearchInput").addEventListener("input", renderGroupsDialog);
$("groupSortSelect").addEventListener("change", renderGroupsDialog);
$("groupModeSelect").addEventListener("change", () => {
  prefs.groupMode = $("groupModeSelect").value;
  savePrefs(prefs);
  buildGroups();
  renderGroupsDialog();
  rebuildActiveList(true);
});

// Viewer controls
$("backToGalleryBtn").addEventListener("click", () => showScreen("gallery"));
$("edgePrev").addEventListener("click", () => step(-1));
$("edgeNext").addEventListener("click", () => step(1));
$("fitBtn").addEventListener("click", () => fitToScreen(true));
$("fillBtn").addEventListener("click", () => fillScreen(true));
$("oneBtn").addEventListener("click", () => oneToOne(true));
$("zinBtn").addEventListener("click", () => zoomCenter(1.35));
$("zoutBtn").addEventListener("click", () => zoomCenter(1 / 1.35));
$("playBtn").addEventListener("click", toggleSlideshow);

zoomReadout.addEventListener("click", () => {
  if (Math.abs(state.scale - state.fitScale) < 0.05) oneToOne(true);
  else fitToScreen(true);
});

zoomSlider.addEventListener("input", () => {
  const { maxS } = getMinMaxScale();
  const lo = state.fitScale || 0.1;
  const t = Number(zoomSlider.value) / 100;
  const targetScale = lo * Math.pow(maxS / lo, t);
  const rect = stage.getBoundingClientRect();
  zoomAtPoint(targetScale, rect.left + rect.width / 2, rect.top + rect.height / 2, false);
});

$("rotBtn").addEventListener("click", () => {
  state.rot = (state.rot + 90) % 360;
  fitToScreen(true);
});
$("flipBtn").addEventListener("click", () => {
  state.flipX = !state.flipX;
  applyTransform();
});

favBtn.addEventListener("click", () => toggleFavorite(currentItem()));

$("filmstripToggleBtn").addEventListener("click", () => {
  prefs.filmstrip = !prefs.filmstrip;
  savePrefs(prefs);
  filmstrip.classList.toggle("hidden", !prefs.filmstrip);
  $("filmstripToggleBtn").classList.toggle("active", prefs.filmstrip);
});

$("cinemaBtn").addEventListener("click", () => setCinemaMode(!state.cinemaMode));

$("fsBtn").addEventListener("click", async () => {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
    else await document.exitFullscreen();
  } catch {
    ping("Fullscreen not permitted");
  }
});

// Video tools
function syncVideoPlayIcon(vid) {
  const playing = vid && !vid.paused && !vid.ended;
  $("vidPlayIcon").innerHTML = playing
    ? '<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>'
    : '<polygon points="5 3 19 12 5 21 5 3"/>';
}
function toggleVideoPlay() {
  const v = mediaWrap.querySelector("video");
  if (!v) return;
  if (v.paused) v.play().catch(() => {});
  else v.pause();
}
$("vidPlayBtn").addEventListener("click", toggleVideoPlay);

// Jump-to-index by clicking viewer counter
jumpToItem.addEventListener("click", async (e) => {
  e.stopPropagation();
  if (state.activeList.length < 2) return;
  const raw = await nativeDialogs.prompt({
    title: "Jump to Item",
    message: `Enter an item number from 1 to ${state.activeList.length.toLocaleString()}:`,
    defaultValue: String(state.idx + 1),
    inputMode: "numeric",
    confirmLabel: "Jump"
  });
  if (!raw) return;
  const num = parseInt(raw.replace(/[^0-9]/g, ""), 10);
  if (!Number.isFinite(num) || num < 1 || num > state.activeList.length) {
    ping("Invalid item number");
    return;
  }
  state.idx = num - 1;
  renderViewer();
  ping(`Jumped to #${num.toLocaleString()}`);
});

// Cinema Mode cursor auto-hide
let cursorHideTimer = null;
stage.addEventListener("pointermove", () => {
  stage.classList.remove("cursor-hidden");
  clearTimeout(cursorHideTimer);
  if (state.cinemaMode) {
    cursorHideTimer = setTimeout(() => {
      if (state.cinemaMode && state.screen === "viewer") {
        stage.classList.add("cursor-hidden");
      }
    }, 2200);
  }
});

function syncMuteIcon() {
  $("muteIcon").innerHTML = state.videoMuted
    ? '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>'
    : '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>';
}
$("muteBtn").addEventListener("click", () => {
  state.videoMuted = !state.videoMuted;
  const v = mediaWrap.querySelector("video");
  if (v) v.muted = state.videoMuted;
  syncMuteIcon();
});
const speeds = [0.5, 1, 1.5, 2];
speedBtn.addEventListener("click", () => {
  const idx = (speeds.indexOf(state.videoSpeed) + 1) % speeds.length;
  state.videoSpeed = speeds[idx];
  speedBtn.textContent = `${state.videoSpeed}×`;
  const v = mediaWrap.querySelector("video");
  if (v) v.playbackRate = state.videoSpeed;
});

// Info & Adjust panels
$("infoBtn").addEventListener("click", () => {
  adjustPanel.open = false;
  infoPanel.open = !infoPanel.open;
  if (infoPanel.open) updateInfoPanel();
});
$("closeInfoPanel").addEventListener("click", () => { infoPanel.open = false; });

$("adjustBtn").addEventListener("click", () => {
  infoPanel.open = false;
  adjustPanel.open = !adjustPanel.open;
});
$("closeAdjustPanel").addEventListener("click", () => { adjustPanel.open = false; });

for (const [id, key] of [
  ["rngBright", "bright"],
  ["rngContrast", "contrast"],
  ["rngSat", "sat"],
  ["rngWarm", "warm"],
  ["rngHue", "hue"],
  ["rngVig", "vig"],
  ["rngStraight", "straight"]
]) {
  $(id).addEventListener("input", (e) => {
    state.adj[key] = Number(e.target.value);
    document.querySelectorAll("#presetGrid .preset-btn").forEach((b) => b.classList.remove("active"));
    applyVisualAdjustments();
  });
}
$("resetAdjustBtn").addEventListener("click", () => {
  applyStudioPreset("original");
  setCropActive(false);
  ping("All studio adjustments reset");
});

$("copyNameBtn").addEventListener("click", async () => {
  const it = currentItem();
  if (!it) return;
  try {
    await navigator.clipboard.writeText(it.relPath);
    ping("Path copied to clipboard");
  } catch {
    ping(it.relPath);
  }
});
$("downloadItemBtn").addEventListener("click", async () => {
  const it = currentItem();
  if (!it) return;
  const url = await getItemUrl(it, { fullRes: true });
  if (!url) return;
  const a = document.createElement("a");
  a.href = url;
  a.download = it.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
});

// Settings & Shortcuts dialogs use declarative commandfor/command in HTML
// (fallback installed via Sankofa nativeDialogs.installInvokerCommandsFallback).
$("openShortcutsFromSettings").addEventListener("click", () => {
  settingsDialog.close();
  shortcutsDialog.showModal();
});

$("optTheme").addEventListener("change", (e) => { prefs.theme = e.target.value; savePrefs(prefs); applyPrefsToUI(); });
$("optSwipeMode").addEventListener("change", (e) => { prefs.swipeMode = e.target.value; savePrefs(prefs); });
$("optSlideSec").addEventListener("change", (e) => { prefs.slideMs = Number(e.target.value); savePrefs(prefs); });
$("optAmbient").addEventListener("change", (e) => {
  prefs.ambient = e.target.checked;
  savePrefs(prefs);
  if (!prefs.ambient) ambientBg.classList.remove("on");
  else if (state.screen === "viewer" && currentItem()?.type !== "video") ambientBg.classList.add("on");
});
$("optKenBurns").addEventListener("change", (e) => { prefs.kenBurns = e.target.checked; savePrefs(prefs); });
$("optVideoAuto").addEventListener("change", (e) => { prefs.videoAuto = e.target.checked; savePrefs(prefs); });
$("optAutoBlur").addEventListener("change", (e) => { prefs.autoBlur = e.target.checked; savePrefs(prefs); });
$("optDataSaver").addEventListener("change", (e) => {
  prefs.dataSaver = e.target.checked;
  $("driveDataSaverChk").checked = prefs.dataSaver;
  savePrefs(prefs);
  ping(prefs.dataSaver ? "Drive Data-Saver ON (95% less data)" : "Drive Data-Saver OFF (full originals)");
});
$("optGridRatio").addEventListener("change", (e) => {
  prefs.gridRatio = e.target.value;
  savePrefs(prefs);
  applyPrefsToUI();
});
$("clearFavsBtn").addEventListener("click", () => {
  favorites.clear();
  saveFavs();
  updateFilterCounts();
  if (state.activeFilter === "fav") rebuildActiveList(false);
  else resetAndRenderGallery();
  syncViewerFavBtn();
  ping("Favorites cleared");
});

// Privacy Shield & Vault PIN Unlock
async function attemptVaultUnlock() {
  if (!vaultRecord) { setPrivacyBlur(false); return; }
  const pin = $("vaultPinInput").value.trim();
  const ok = await verifyPinAgainstRecord(pin, vaultRecord);
  if (ok) {
    setPrivacyBlur(false);
    ping("Vault unlocked");
  } else {
    $("vaultPinErr").textContent = "Incorrect PIN — try again";
    $("vaultPinInput").value = "";
    $("vaultPinInput").focus();
  }
}

$("privacyBtnTop").addEventListener("click", () => setPrivacyBlur(true));
$("privacyBtnViewer").addEventListener("click", () => setPrivacyBlur(true));
privacyCurtain.addEventListener("click", (e) => {
  if (vaultRecord) {
    if (!e.target.closest("#vaultPinBox")) $("vaultPinInput").focus();
    return;
  }
  setPrivacyBlur(false);
});
$("vaultUnlockBtn").addEventListener("click", (e) => { e.stopPropagation(); attemptVaultUnlock(); });
$("vaultPinInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    if (e.isComposing || e.keyCode === 229) return;
    attemptVaultUnlock();
  }
});
privacyCurtain.addEventListener("keydown", (e) => {
  if (vaultRecord) return;
  if (e.key === "Enter" || e.key === " " || e.key.toLowerCase() === "b" || e.key === "Escape") {
    e.preventDefault();
    setPrivacyBlur(false);
  }
});

$("setVaultPinBtn").addEventListener("click", async () => {
  const pin = await nativeDialogs.prompt({
    title: "Set Privacy Vault PIN",
    message: "Enter a 4–8 digit numeric PIN to lock your Privacy Shield.",
    placeholder: "••••",
    inputType: "password",
    inputMode: "numeric",
    maxLength: 8,
    confirmLabel: "Next"
  });
  if (!pin) return;
  if (!isValidPin(pin.trim())) { ping("PIN must be 4 to 8 digits"); return; }
  const confirmPin = await nativeDialogs.prompt({
    title: "Confirm Privacy Vault PIN",
    message: "Re-enter your 4–8 digit PIN to confirm.",
    placeholder: "••••",
    inputType: "password",
    inputMode: "numeric",
    maxLength: 8,
    confirmLabel: "Enable Lock"
  });
  if (confirmPin !== pin) { ping("PINs did not match"); return; }
  vaultRecord = await createVaultRecord(pin.trim());
  saveVaultRecord(vaultRecord);
  syncVaultUI();
  ping("Privacy Vault PIN enabled 🔒");
});
$("clearVaultPinBtn").addEventListener("click", async () => {
  if (!vaultRecord) return;
  const curPin = await nativeDialogs.prompt({
    title: "Remove Privacy Vault PIN",
    message: "Enter your current Privacy PIN to remove the lock.",
    placeholder: "••••",
    inputType: "password",
    inputMode: "numeric",
    maxLength: 8,
    confirmLabel: "Remove Lock",
    danger: true
  });
  if (!curPin || !(await verifyPinAgainstRecord(curPin.trim(), vaultRecord))) {
    ping("Incorrect PIN — lock kept active");
    return;
  }
  vaultRecord = null;
  saveVaultRecord(null);
  syncVaultUI();
  ping("Privacy Vault PIN removed");
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && prefs.autoBlur && state.items.length) {
    setPrivacyBlur(true);
  }
});

// 18+ Gate
$("gateYes").addEventListener("click", () => {
  try { localStorage.setItem(GATE_KEY, "1"); } catch {}
  gateDialog.close("ok");
});
$("gateNo").addEventListener("click", () => {
  gateDialog.close("exit");
  document.body.innerHTML = '<div style="display:grid;place-items:center;height:100dvh;background:#000;color:#888;font-family:system-ui">Session closed.</div>';
});
gateDialog.addEventListener("cancel", (e) => e.preventDefault());

// ============================================================
// WAVE 1 ENGINES: CURATION, DISK DELETE, BATCH/ZIP, COMPARE, COMMAND PALETTE
// ============================================================

// ---------- 1. Curation (Ratings, Tags, Albums, Notes, Soft-Hide, JSON Backup) ----------
function refreshTagAndAlbumSelectors() {
  const tagCounts = new Map();
  const albumCounts = new Map();
  for (const rec of curationMap.values()) {
    for (const t of rec.tags || []) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
    for (const a of rec.albums || []) albumCounts.set(a, (albumCounts.get(a) || 0) + 1);
  }

  const tagSelect = $("tagFilter");
  const prevTag = state.tagFilter;
  tagSelect.innerHTML = '<option value="">All Tags</option>';
  const sortedTags = [...tagCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  for (const [tag, cnt] of sortedTags) {
    const opt = document.createElement("option");
    opt.value = tag;
    opt.textContent = `#${tag} (${cnt})`;
    tagSelect.appendChild(opt);
  }
  if (prevTag && tagCounts.has(prevTag)) tagSelect.value = prevTag;
  else { state.tagFilter = ""; tagSelect.value = ""; }

  const dlTags = $("allTagsDatalist");
  dlTags.replaceChildren();
  for (const [tag] of sortedTags) {
    const o = document.createElement("option");
    o.value = tag;
    dlTags.appendChild(o);
  }

  const dlAlbums = $("allAlbumsDatalist");
  dlAlbums.replaceChildren();
  for (const [alb] of [...albumCounts.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const o = document.createElement("option");
    o.value = alb;
    dlAlbums.appendChild(o);
  }
}

function syncCurationPanel(it) {
  if (!it) return;
  const cur = getCur(it.relPath);
  document.querySelectorAll("#viewerStarBar .star-btn").forEach((btn) => {
    btn.classList.toggle("on", Number(btn.dataset.star) <= cur.rating);
  });

  const tagBox = $("viewerTagPills");
  tagBox.replaceChildren();
  for (const tag of cur.tags) {
    const pill = document.createElement("span");
    pill.className = "tag-pill";
    pill.textContent = `#${tag}`;
    const rm = document.createElement("button");
    rm.type = "button";
    rm.textContent = "×";
    rm.setAttribute("aria-label", `Remove tag ${tag}`);
    rm.addEventListener("click", async () => {
      const next = getCur(it.relPath);
      next.tags = next.tags.filter((x) => x !== tag);
      await putCur(next);
      refreshTagAndAlbumSelectors();
      syncCurationPanel(it);
    });
    pill.appendChild(rm);
    tagBox.appendChild(pill);
  }

  const albBox = $("viewerAlbumPills");
  albBox.replaceChildren();
  for (const alb of cur.albums) {
    const pill = document.createElement("span");
    pill.className = "tag-pill";
    pill.textContent = alb;
    const rm = document.createElement("button");
    rm.type = "button";
    rm.textContent = "×";
    rm.setAttribute("aria-label", `Remove from album ${alb}`);
    rm.addEventListener("click", async () => {
      const next = getCur(it.relPath);
      next.albums = next.albums.filter((x) => x !== alb);
      await putCur(next);
      buildGroups();
      syncCurationPanel(it);
    });
    pill.appendChild(rm);
    albBox.appendChild(pill);
  }

  $("viewerNoteInput").value = cur.note || "";
  $("toggleHideItemBtn").textContent = cur.hidden ? "Unhide" : "Soft-Hide";
}

async function setItemRating(it, stars) {
  if (!it) return;
  const cur = getCur(it.relPath);
  cur.rating = cur.rating === stars ? 0 : stars;
  await putCur(cur);
  updateFilterCounts();
  const tile = mediaGrid.querySelector(`.tile[data-item-id="${it.id}"]`);
  if (tile) {
    let el = tile.querySelector(".tile-stars");
    if (cur.rating > 0) {
      if (!el) { el = document.createElement("div"); el.className = "tile-stars"; tile.appendChild(el); }
      el.textContent = `★${cur.rating}`;
    } else if (el) {
      el.remove();
    }
  }
  if (currentItem()?.id === it.id) syncCurationPanel(it);
  ping(cur.rating > 0 ? `Rated ${"★".repeat(cur.rating)}` : "Rating cleared");
}

$("viewerStarBar").addEventListener("click", (e) => {
  const btn = e.target.closest(".star-btn");
  if (!btn) return;
  setItemRating(currentItem(), Number(btn.dataset.star));
});

async function addTagToCurrent() {
  const it = currentItem();
  const val = $("viewerTagInput").value.trim().replace(/^#+/, "");
  if (!it || !val) return;
  const cur = getCur(it.relPath);
  if (!cur.tags.includes(val)) cur.tags.push(val);
  await putCur(cur);
  $("viewerTagInput").value = "";
  refreshTagAndAlbumSelectors();
  syncCurationPanel(it);
  ping(`Tagged #${val}`);
}
$("viewerTagAddBtn").addEventListener("click", addTagToCurrent);
$("viewerTagInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    if (e.isComposing || e.keyCode === 229) return;
    addTagToCurrent();
  }
});

async function addAlbumToCurrent() {
  const it = currentItem();
  const val = $("viewerAlbumInput").value.trim();
  if (!it || !val) return;
  const cur = getCur(it.relPath);
  if (!cur.albums.includes(val)) cur.albums.push(val);
  await putCur(cur);
  $("viewerAlbumInput").value = "";
  buildGroups();
  syncCurationPanel(it);
  ping(`Added to album "${val}"`);
}
$("viewerAlbumAddBtn").addEventListener("click", addAlbumToCurrent);
$("viewerAlbumInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    if (e.isComposing || e.keyCode === 229) return;
    addAlbumToCurrent();
  }
});

let noteSaveTimer = null;
$("viewerNoteInput").addEventListener("input", () => {
  clearTimeout(noteSaveTimer);
  noteSaveTimer = setTimeout(async () => {
    const it = currentItem();
    if (!it) return;
    const cur = getCur(it.relPath);
    cur.note = $("viewerNoteInput").value;
    await putCur(cur);
  }, 300);
});

$("toggleHideItemBtn").addEventListener("click", async () => {
  const it = currentItem();
  if (!it) return;
  const cur = getCur(it.relPath);
  cur.hidden = !cur.hidden;
  await putCur(cur);
  ping(cur.hidden ? "Soft-hidden from gallery" : "Restored to gallery");
  rebuildActiveList(true);
  if (state.screen === "viewer") {
    if (state.activeList.length) renderViewer();
    else showScreen("gallery");
  }
});

$("ratingFilter").addEventListener("change", (e) => {
  state.ratingFilter = Number(e.target.value);
  rebuildWithOptionalLoader("Filtering by rating…", false);
});
$("tagFilter").addEventListener("change", (e) => {
  state.tagFilter = e.target.value;
  rebuildWithOptionalLoader("Filtering by tag…", false);
});

// JSON Backup & Restore
$("exportBackupBtn").addEventListener("click", () => {
  const payload = {
    app: "PrismView",
    version: 2,
    exportedAt: new Date().toISOString(),
    favorites: [...favorites],
    curation: [...curationMap.values()]
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `prismview-curation-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  ping("Curation JSON backup exported");
});

$("importBackupBtn").addEventListener("click", () => $("backupFileInput").click());
$("backupFileInput").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  $("backupFileInput").value = "";
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    let favAdded = 0, curMerged = 0;
    if (Array.isArray(data.favorites)) {
      for (const p of data.favorites) {
        if (typeof p === "string" && !favorites.has(p)) { favorites.add(p); favAdded++; }
      }
      saveFavs();
    }
    if (Array.isArray(data.curation)) {
      const toSave = [];
      for (const rec of data.curation) {
        if (!rec || typeof rec.path !== "string") continue;
        const existing = getCur(rec.path);
        toSave.push({
          path: rec.path,
          rating: rec.rating || existing.rating,
          tags: [...existing.tags, ...(rec.tags || [])],
          albums: [...existing.albums, ...(rec.albums || [])],
          note: rec.note || existing.note,
          hidden: typeof rec.hidden === "boolean" ? rec.hidden : existing.hidden
        });
        curMerged++;
      }
      await putCurBatch(toSave);
    }
    if (state.items.length) {
      buildGroups();
      rebuildActiveList(true);
      if (state.screen === "viewer") { syncViewerFavBtn(); updateInfoPanel(); }
    }
    ping(`Restored ${favAdded} favorites & ${curMerged} curated records`);
  } catch {
    ping("Invalid backup JSON file");
  }
});

// ---------- 2. Permanent Disk Delete & Soft-Hide Engine ----------
const deleteDialog = $("deleteDialog");

function requestDeleteItems(items) {
  const valid = (items || []).filter((it) => it && !it.deleted);
  if (!valid.length) return;
  state.pendingDeleteItems = valid;

  $("deleteDialogTitle").textContent = valid.length === 1 ? "Remove 1 File" : `Remove ${valid.length.toLocaleString()} Files`;
  const preview = $("deletePreviewList");
  preview.replaceChildren();
  const maxShow = 25;
  for (const it of valid.slice(0, maxShow)) {
    const row = document.createElement("div");
    row.textContent = it.relPath;
    preview.appendChild(row);
  }
  if (valid.length > maxShow) {
    const more = document.createElement("div");
    more.style.opacity = "0.7";
    more.textContent = `… and ${(valid.length - maxShow).toLocaleString()} more file(s)`;
    preview.appendChild(more);
  }

  const isDriveBatch = valid.every((it) => it.source === "gdrive" && it.driveId);
  const isServerBatch = valid.every((it) => it.source === "server" && it.serverUrl);
  const canDriveTrash = isDriveBatch && driveState.accessToken && driveState.writeScope;
  const canDiskDelete = valid.every((it) => it.parentHandle && typeof it.parentHandle.removeEntry === "function");
  const canRemove = canDiskDelete || canDriveTrash || isServerBatch;
  const diskBtn = $("deleteDiskBtn");
  diskBtn.disabled = !canRemove;
  diskBtn.style.opacity = canRemove ? "1" : "0.4";
  diskBtn.textContent = isDriveBatch
    ? "Move to Drive Trash"
    : (isServerBatch ? "Move to Server Trash" : "Delete From Disk");
  $("deleteDiskNote").textContent = isDriveBatch
    ? (canDriveTrash
        ? "Moves these files to your Google Drive Trash (recoverable for 30 days in Drive). Soft-Hide only hides them inside PrismView."
        : "Enable 'Allow Trash delete & Curation JSON sync' in Connect Google Drive to trash files in Drive. Soft-Hide still works.")
    : isServerBatch
      ? "Moves these files to _prismview_trash/ inside your server media folder (safely recoverable). Soft-Hide only hides them inside PrismView."
      : (canDiskDelete
          ? "Permanent disk delete removes these files directly from your folder (cannot be undone). Soft-Hide only hides them inside PrismView."
          : "Disk delete requires opening via 'Open Media Folder' (File System Access API). You can still Soft-Hide these files inside PrismView.");

  deleteDialog.showModal();
}

$("deleteCancelBtn").addEventListener("click", () => {
  state.pendingDeleteItems = [];
  deleteDialog.close();
});

function reconcileCompareAfterRemoval() {
  if (!state.compare.open) return;
  const ok = (id) => {
    const it = state.items[id];
    return it && !it.deleted && !getCur(it.relPath).hidden && it.type !== "video";
  };
  const validImgs = state.activeList.filter((id) => ok(id));
  if (validImgs.length < 2) { closeCompare(); return; }
  if (!ok(state.compare.idA)) state.compare.idA = validImgs[0];
  if (!ok(state.compare.idB) || state.compare.idB === state.compare.idA) {
    state.compare.idB = validImgs.find((id) => id !== state.compare.idA) ?? -1;
  }
  if (state.compare.idB < 0) closeCompare();
  else loadCompareSlots();
}

$("deleteSoftHideBtn").addEventListener("click", async () => {
  const list = state.pendingDeleteItems.slice();
  state.pendingDeleteItems = [];
  deleteDialog.close();
  const toSave = list.map((it) => {
    const cur = getCur(it.relPath);
    cur.hidden = true;
    state.selectedIds.delete(it.id);
    return cur;
  });
  await putCurBatch(toSave);
  updateBatchBar();
  rebuildActiveList(true);
  reconcileCompareAfterRemoval();
  if (dupDialog.open) renderDuplicateClusters();
  if (triage.open) {
    triage.queue = triage.queue.filter((id) => state.items[id] && !state.items[id].deleted && !getCur(state.items[id].relPath).hidden);
    renderTriageStack();
  }
  if (state.screen === "viewer" && !state.compare.open) {
    if (state.activeList.length) renderViewer();
    else showScreen("gallery");
  }
  ping(`Soft-hidden ${list.length.toLocaleString()} file${list.length === 1 ? "" : "s"}`);
});

$("deleteDiskBtn").addEventListener("click", async () => {
  const list = state.pendingDeleteItems.slice();
  state.pendingDeleteItems = [];
  deleteDialog.close();
  if (!list.length) return;

  try {
    const isDriveBatch = list.every((it) => it.source === "gdrive" && it.driveId);
    const isServerBatch = list.every((it) => it.source === "server" && it.serverUrl);
    if (!isDriveBatch && !isServerBatch) {
      const permTarget = state.rootDirHandle || list[0].parentHandle;
      if (permTarget && typeof permTarget.requestPermission === "function") {
        let perm = await permTarget.queryPermission({ mode: "readwrite" });
        if (perm !== "granted") perm = await permTarget.requestPermission({ mode: "readwrite" });
        if (perm !== "granted") {
          ping("Write permission denied — files were NOT deleted");
          return;
        }
      }
    }

    let deletedCount = 0;
    let failedCount = 0;
    let favChanged = false;
    if (isServerBatch) {
      const resp = await fetch("./api/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paths: list.map((it) => it.relPath), permanent: false })
      });
      if (!resp.ok) throw new Error("Server trash failed");
      const resJson = await resp.json();
      deletedCount = resJson.deleted || 0;
      failedCount = resJson.failed || 0;
      if (deletedCount > 0) {
        for (const it of list) {
          it.deleted = true;
          if (favorites.delete(it.relPath)) favChanged = true;
          it.url = null;
          state.selectedIds.delete(it.id);
        }
      }
    } else {
      for (const it of list) {
        try {
          if (isDriveBatch) {
            const resp = await driveFetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(it.driveId)}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ trashed: true })
            });
            if (!resp.ok) throw new Error("Drive trash failed");
          } else {
            await it.parentHandle.removeEntry(it.name);
          }
          it.deleted = true;
          if (favorites.delete(it.relPath)) favChanged = true;
          if (it.url && it.url.startsWith("blob:")) {
            try { URL.revokeObjectURL(it.url); } catch {}
          }
          urlLRU.delete(it.id);
          it.url = null;
          state.selectedIds.delete(it.id);
          deletedCount++;
        } catch {
          failedCount++;
        }
      }
    }
    if (favChanged) saveFavs();

    buildGroups();
    refreshDateFilter();
    rebuildActiveList(true);
    updateBatchBar();
    const remainingTotal = state.items.filter((x) => !x.deleted).length;
    appSub.textContent = `${state.folderName} • ${remainingTotal.toLocaleString()} items`;

    reconcileCompareAfterRemoval();
    if (dupDialog.open) renderDuplicateClusters();
    if (triage.open) {
      triage.queue = triage.queue.filter((id) => state.items[id] && !state.items[id].deleted && !getCur(state.items[id].relPath).hidden);
      renderTriageStack();
    }
    if (state.screen === "viewer" && !state.compare.open) {
      if (state.activeList.length) renderViewer();
      else showScreen("gallery");
    }

    const verb = isDriveBatch
      ? "Moved to Google Drive Trash"
      : (isServerBatch ? "Moved to Server Trash" : "Permanently deleted from disk");
    ping(failedCount
      ? `${verb}: ${deletedCount}; ${failedCount} failed`
      : `${verb}: ${deletedCount} file${deletedCount === 1 ? "" : "s"}`);
  } catch (err) {
    console.error(err);
    ping("Could not delete files");
  }
});

$("deleteViewerBtn").addEventListener("click", () => requestDeleteItems([currentItem()]));
$("infoDeleteBtn").addEventListener("click", () => requestDeleteItems([currentItem()]));

// ---------- 4. Multi-Select & Batch Operations Engine ----------
function setSelectMode(on) {
  state.selectMode = on;
  mediaGrid.classList.toggle("select-mode", on);
  $("selectModeBtn").classList.toggle("active", on);
  if (!on) {
    state.selectedIds.clear();
    state.lastSelectListIdx = -1;
    mediaGrid.querySelectorAll(".tile.is-selected").forEach((t) => t.classList.remove("is-selected"));
  }
  updateBatchBar();
}

function updateBatchBar() {
  const n = state.selectedIds.size;
  $("batchCount").textContent = `${n.toLocaleString()} selected`;
  $("batchHideBtn").textContent = state.activeFilter === "hidden" ? "Unhide" : "Hide";
  $("batchBar").classList.toggle("show", state.selectMode && n > 0 && state.screen === "gallery");
}

function toggleTileSelection(itemId, listIdx, isShift) {
  if (isShift && state.lastSelectListIdx >= 0) {
    const a = Math.min(state.lastSelectListIdx, listIdx);
    const b = Math.max(state.lastSelectListIdx, listIdx);
    for (let i = a; i <= b; i++) {
      const id = state.activeList[i];
      if (id == null) continue;
      state.selectedIds.add(id);
      const tile = mediaGrid.querySelector(`.tile[data-item-id="${id}"]`);
      if (tile) tile.classList.add("is-selected");
    }
  } else {
    if (state.selectedIds.has(itemId)) state.selectedIds.delete(itemId);
    else state.selectedIds.add(itemId);
    const tile = mediaGrid.querySelector(`.tile[data-item-id="${itemId}"]`);
    if (tile) tile.classList.toggle("is-selected", state.selectedIds.has(itemId));
    state.lastSelectListIdx = listIdx;
  }
  updateBatchBar();
}

function getSelectedItems() {
  const out = [];
  for (const id of state.selectedIds) {
    const it = state.items[id];
    if (it && !it.deleted) out.push(it);
  }
  return out;
}

$("selectModeBtn").addEventListener("click", () => {
  setSelectMode(!state.selectMode);
  if (state.selectMode) ping("Select Mode — tap tiles or Shift+Click a range");
});
$("batchClearBtn").addEventListener("click", () => setSelectMode(false));

$("batchSelectAllBtn").addEventListener("click", () => {
  if (state.selectedIds.size === state.activeList.length) {
    state.selectedIds.clear();
    mediaGrid.querySelectorAll(".tile.is-selected").forEach((t) => t.classList.remove("is-selected"));
  } else {
    for (const id of state.activeList) state.selectedIds.add(id);
    mediaGrid.querySelectorAll(".tile").forEach((t) => t.classList.add("is-selected"));
  }
  updateBatchBar();
});

$("batchFavBtn").addEventListener("click", () => {
  const items = getSelectedItems();
  if (!items.length) return;
  const allFav = items.every((it) => favorites.has(it.relPath));
  for (const it of items) {
    if (allFav) favorites.delete(it.relPath);
    else favorites.add(it.relPath);
    const tb = mediaGrid.querySelector(`.tile[data-item-id="${it.id}"] .tile-fav`);
    if (tb) {
      tb.classList.toggle("on", !allFav);
      tb.querySelector("svg").classList.toggle("filled", !allFav);
    }
  }
  saveFavs();
  updateFilterCounts();
  ping(allFav ? `Unfavorited ${items.length} items` : `Favorited ${items.length} items ♥`);
});

$("batchRateBtn").addEventListener("click", async () => {
  const items = getSelectedItems();
  if (!items.length) return;
  const raw = await nativeDialogs.prompt({
    title: "Rate Selected Items",
    message: `Set star rating (0–5) for ${items.length.toLocaleString()} selected item${items.length === 1 ? "" : "s"}:`,
    defaultValue: "5",
    inputMode: "numeric",
    maxLength: 1,
    confirmLabel: "Apply Rating"
  });
  if (raw == null) return;
  const stars = clamp(parseInt(raw, 10) || 0, 0, 5);
  await putCurBatch(items.map((it) => ({ ...getCur(it.relPath), rating: stars })));
  updateFilterCounts();
  resetAndRenderGallery();
  ping(`Rated ${items.length} items ${stars ? "★".repeat(stars) : "(cleared)"}`);
});

$("batchTagBtn").addEventListener("click", async () => {
  const items = getSelectedItems();
  if (!items.length) return;
  const raw = await nativeDialogs.prompt({
    title: "Tag Selected Items",
    message: `Add comma-separated tags to ${items.length.toLocaleString()} selected item${items.length === 1 ? "" : "s"}:`,
    placeholder: "e.g. favorites, travel, studio",
    confirmLabel: "Add Tags"
  });
  if (!raw) return;
  const tags = raw.split(",").map((t) => t.trim().replace(/^#+/, "")).filter(Boolean);
  if (!tags.length) return;
  await putCurBatch(items.map((it) => {
    const cur = getCur(it.relPath);
    return { ...cur, tags: [...new Set([...cur.tags, ...tags])] };
  }));
  refreshTagAndAlbumSelectors();
  ping(`Tagged ${items.length} items with ${tags.map((t) => "#" + t).join(" ")}`);
});

$("batchAlbumBtn").addEventListener("click", async () => {
  const items = getSelectedItems();
  if (!items.length) return;
  const alb = await nativeDialogs.prompt({
    title: "Add to Album",
    message: `Add ${items.length.toLocaleString()} selected item${items.length === 1 ? "" : "s"} to an album:`,
    placeholder: "Album name",
    confirmLabel: "Add to Album"
  });
  if (!alb || !alb.trim()) return;
  const name = alb.trim();
  await putCurBatch(items.map((it) => {
    const cur = getCur(it.relPath);
    return { ...cur, albums: cur.albums.includes(name) ? cur.albums : [...cur.albums, name] };
  }));
  buildGroups();
  ping(`Added ${items.length} items to album "${name}"`);
});

$("batchSlideBtn").addEventListener("click", () => {
  const ids = [...state.selectedIds].filter((id) => state.items[id] && !state.items[id].deleted);
  if (ids.length < 2) { ping("Select at least 2 items for slideshow"); return; }
  state.activeList = ids;
  state.idx = 0;
  setSelectMode(false);
  startSlideshow();
});

$("batchHideBtn").addEventListener("click", async () => {
  const items = getSelectedItems();
  if (!items.length) return;
  const unhide = state.activeFilter === "hidden";
  await putCurBatch(items.map((it) => ({ ...getCur(it.relPath), hidden: !unhide })));
  setSelectMode(false);
  rebuildActiveList(false);
  ping(unhide ? `Restored ${items.length} items` : `Soft-hidden ${items.length} items`);
});

$("batchDeleteBtn").addEventListener("click", () => {
  const items = getSelectedItems();
  if (items.length) requestDeleteItems(items);
});

$("batchZipBtn").addEventListener("click", async () => {
  const items = getSelectedItems();
  if (!items.length) return;
  if (items.length > 250) {
    const ok = await nativeDialogs.confirm({
      title: "Large ZIP Export",
      message: `Exporting ${items.length.toLocaleString()} files into an in-memory ZIP may use substantial RAM. Continue?`,
      confirmLabel: "Export ZIP",
      danger: true
    });
    if (!ok) return;
  }
  ping(`Packing ${items.length} files into ZIP…`);
  const usedNames = new Set();
  const entries = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const file = await ensureItemFile(it);
    if (!file) continue;
    const fname = dedupeFilename(it.name, usedNames);
    const buf = new Uint8Array(await file.arrayBuffer());
    entries.push({ name: fname, data: buf, mtime: it.mtime });
    if (i % 10 === 9) ping(`Packing ZIP… ${i + 1}/${items.length}`);
  }
  if (!entries.length) { ping("No readable files for ZIP"); return; }
  const zipBlob = buildZipBlob(entries);
  const url = URL.createObjectURL(zipBlob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `prismview-export-${new Date().toISOString().slice(0, 10)}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  ping(`Exported ZIP (${entries.length} files, ${fmtBytes(zipBlob.size)})`);
});

// ---------- 5. Side-by-Side & Split-Curtain Compare Studio ----------
const compareView = $("compareView");
const compareStage = $("compareStage");
const compareImgA = $("compareImgA");
const compareImgB = $("compareImgB");
const curtainDivider = $("curtainDivider");

function fitCompareSide(slot, paneEl) {
  const pw = paneEl.clientWidth || window.innerWidth / 2;
  const ph = paneEl.clientHeight || window.innerHeight - 60;
  const w = slot.w || pw;
  const h = slot.h || ph;
  slot.fit = clamp(Math.min((pw - 16) / w, (ph - 16) / h), 0.05, 10);
  slot.scale = slot.fit;
  slot.tx = 0;
  slot.ty = 0;
}

function applyCompareTransforms() {
  const { a, b } = state.compare;
  compareImgA.style.transform = `translate(-50%, -50%) translate3d(${a.tx}px, ${a.ty}px, 0) scale(${a.scale})`;
  compareImgB.style.transform = `translate(-50%, -50%) translate3d(${b.tx}px, ${b.ty}px, 0) scale(${b.scale})`;
  compareStage.style.setProperty("--split", `${state.compare.splitPct}%`);
}

async function loadCompareSlots() {
  const itA = state.items[state.compare.idA];
  const itB = state.items[state.compare.idB];
  if (!itA || !itB) { closeCompare(); return; }

  $("cmpNameA").textContent = `A: ${itA.name}`;
  $("cmpNameB").textContent = `B: ${itB.name}`;
  await Promise.all([ensureItemFile(itA), ensureItemFile(itB)]);
  const [urlA, urlB] = await Promise.all([getItemUrl(itA), getItemUrl(itB)]);

  const setup = (imgEl, slot, it, metaId, url) => new Promise((res) => {
    imgEl.onload = () => {
      slot.w = imgEl.naturalWidth || 800;
      slot.h = imgEl.naturalHeight || 600;
      it.w = slot.w; it.h = slot.h;
      const cur = getCur(it.relPath);
      $(metaId).textContent = `${slot.w}×${slot.h} • ${fmtBytes(it.size)}${cur.rating ? " • ★" + cur.rating : ""}`;
      res();
    };
    imgEl.onerror = () => res();
    imgEl.src = url || "";
    if (imgEl.complete && imgEl.naturalWidth) imgEl.onload();
  });

  await Promise.all([
    setup(compareImgA, state.compare.a, itA, "cmpMetaA", urlA),
    setup(compareImgB, state.compare.b, itB, "cmpMetaB", urlB)
  ]);

  // Highlight whichever image has higher native pixel resolution
  const pxA = state.compare.a.w * state.compare.a.h;
  const pxB = state.compare.b.w * state.compare.b.h;
  if (pxA > pxB * 1.05) $("cmpMetaA").textContent += " • Higher Res ✓";
  else if (pxB > pxA * 1.05) $("cmpMetaB").textContent += " • Higher Res ✓";

  fitCompareSide(state.compare.a, $("comparePaneA"));
  fitCompareSide(state.compare.b, $("comparePaneB"));
  applyCompareTransforms();
}

function setCompareMode(mode) {
  state.compare.mode = mode;
  compareStage.classList.toggle("curtain-mode", mode === "curtain");
  $("cmpModeDualBtn").classList.toggle("active", mode === "dual");
  $("cmpModeCurtainBtn").classList.toggle("active", mode === "curtain");
  requestAnimationFrame(() => {
    fitCompareSide(state.compare.a, $("comparePaneA"));
    fitCompareSide(state.compare.b, $("comparePaneB"));
    applyCompareTransforms();
  });
}

function openCompare() {
  const cur = currentItem();
  if (!cur || cur.type === "video") { ping("Compare works on photos & GIFs"); return; }
  // Find next non-video item in activeList as candidate B
  const n = state.activeList.length;
  let nextId = -1;
  for (let off = 1; off < n; off++) {
    const cand = state.items[state.activeList[(state.idx + off) % n]];
    if (cand && !cand.deleted && cand.type !== "video") { nextId = cand.id; break; }
  }
  if (nextId < 0) { ping("Need at least 2 images to compare"); return; }

  stopSlideshow();
  state.compare.open = true;
  state.compare.idA = cur.id;
  state.compare.idB = nextId;
  compareView.classList.add("show");
  setCompareMode(state.compare.mode);
  loadCompareSlots();
}

function closeCompare() {
  state.compare.open = false;
  compareView.classList.remove("show");
}

function stepCompareB(dir) {
  const n = state.activeList.length;
  if (n < 2) return;
  let pos = state.activeList.indexOf(state.compare.idB);
  if (pos < 0) pos = state.idx;
  for (let tries = 0; tries < n; tries++) {
    pos = (pos + dir + n) % n;
    const cand = state.items[state.activeList[pos]];
    if (cand && !cand.deleted && cand.type !== "video" && cand.id !== state.compare.idA) {
      state.compare.idB = cand.id;
      loadCompareSlots();
      return;
    }
  }
}

// Compare synchronized pan & wheel zoom
let cmpDrag = null;
compareStage.addEventListener("pointerdown", (e) => {
  if (e.target.closest("button") || e.target.closest(".curtain-divider")) return;
  const isA = !!e.target.closest("#comparePaneA");
  cmpDrag = {
    id: e.pointerId,
    isA,
    x: e.clientX,
    y: e.clientY,
    ax: state.compare.a.tx, ay: state.compare.a.ty,
    bx: state.compare.b.tx, by: state.compare.b.ty
  };
  compareStage.setPointerCapture(e.pointerId);
});
compareStage.addEventListener("pointermove", (e) => {
  if (!cmpDrag || e.pointerId !== cmpDrag.id) return;
  const dx = e.clientX - cmpDrag.x;
  const dy = e.clientY - cmpDrag.y;
  if (state.compare.sync || state.compare.mode === "curtain") {
    state.compare.a.tx = cmpDrag.ax + dx;
    state.compare.a.ty = cmpDrag.ay + dy;
    state.compare.b.tx = cmpDrag.bx + dx;
    state.compare.b.ty = cmpDrag.by + dy;
  } else if (cmpDrag.isA) {
    state.compare.a.tx = cmpDrag.ax + dx;
    state.compare.a.ty = cmpDrag.ay + dy;
  } else {
    state.compare.b.tx = cmpDrag.bx + dx;
    state.compare.b.ty = cmpDrag.by + dy;
  }
  applyCompareTransforms();
});
compareStage.addEventListener("pointerup", () => { cmpDrag = null; });
compareStage.addEventListener("pointercancel", () => { cmpDrag = null; });

compareStage.addEventListener("wheel", (e) => {
  if (!state.compare.open) return;
  e.preventDefault();
  const factor = Math.exp(-e.deltaY * 0.0022);
  const zoomSlot = (slot, paneEl) => {
    const prev = slot.scale;
    const next = clamp(prev * factor, slot.fit * 0.6, slot.fit * 12);
    const r = paneEl.getBoundingClientRect();
    const px = e.clientX - r.left - r.width / 2;
    const py = e.clientY - r.top - r.height / 2;
    const ratio = next / prev;
    slot.tx = px - (px - slot.tx) * ratio;
    slot.ty = py - (py - slot.ty) * ratio;
    slot.scale = next;
  };
  const isA = !!e.target.closest("#comparePaneA");
  if (state.compare.sync || state.compare.mode === "curtain") {
    const rA = $("comparePaneA").getBoundingClientRect();
    const rB = $("comparePaneB").getBoundingClientRect();
    // Zoom both around same relative point within their panes
    const refR = isA ? rA : rB;
    const relX = (e.clientX - refR.left) / (refR.width || 1) - 0.5;
    const relY = (e.clientY - refR.top) / (refR.height || 1) - 0.5;
    for (const [slot, r] of [[state.compare.a, rA], [state.compare.b, rB]]) {
      const prev = slot.scale;
      const next = clamp(prev * factor, slot.fit * 0.6, slot.fit * 12);
      const px = relX * r.width;
      const py = relY * r.height;
      const ratio = next / prev;
      slot.tx = px - (px - slot.tx) * ratio;
      slot.ty = py - (py - slot.ty) * ratio;
      slot.scale = next;
    }
  } else if (isA) {
    zoomSlot(state.compare.a, $("comparePaneA"));
  } else {
    zoomSlot(state.compare.b, $("comparePaneB"));
  }
  applyCompareTransforms();
}, { passive: false });

compareStage.addEventListener("dblclick", (e) => {
  if (e.target.closest("button") || e.target.closest(".curtain-divider")) return;
  const isZoomed = state.compare.a.scale > state.compare.a.fit * 1.15;
  if (isZoomed) {
    fitCompareSide(state.compare.a, $("comparePaneA"));
    fitCompareSide(state.compare.b, $("comparePaneB"));
  } else {
    state.compare.a.scale = state.compare.a.fit * 2.5;
    state.compare.b.scale = state.compare.b.fit * 2.5;
    state.compare.a.tx = 0; state.compare.a.ty = 0;
    state.compare.b.tx = 0; state.compare.b.ty = 0;
  }
  applyCompareTransforms();
});

// Curtain divider dragging
let draggingCurtain = false;
curtainDivider.addEventListener("pointerdown", (e) => {
  e.stopPropagation();
  draggingCurtain = true;
  curtainDivider.setPointerCapture(e.pointerId);
});
curtainDivider.addEventListener("pointermove", (e) => {
  if (!draggingCurtain) return;
  const r = compareStage.getBoundingClientRect();
  state.compare.splitPct = clamp(((e.clientX - r.left) / r.width) * 100, 2, 98);
  applyCompareTransforms();
});
curtainDivider.addEventListener("pointerup", () => { draggingCurtain = false; });
curtainDivider.addEventListener("pointercancel", () => { draggingCurtain = false; });

$("compareBtn").addEventListener("click", () => state.compare.open ? closeCompare() : openCompare());
$("closeCompareBtn").addEventListener("click", closeCompare);
$("cmpModeDualBtn").addEventListener("click", () => setCompareMode("dual"));
$("cmpModeCurtainBtn").addEventListener("click", () => setCompareMode("curtain"));
$("cmpSyncToggleBtn").addEventListener("click", () => {
  state.compare.sync = !state.compare.sync;
  $("cmpSyncToggleBtn").classList.toggle("active", state.compare.sync);
});
$("cmpResetBtn").addEventListener("click", () => {
  fitCompareSide(state.compare.a, $("comparePaneA"));
  fitCompareSide(state.compare.b, $("comparePaneB"));
  applyCompareTransforms();
});
$("cmpSwapBtn").addEventListener("click", () => {
  [state.compare.idA, state.compare.idB] = [state.compare.idB, state.compare.idA];
  loadCompareSlots();
});
$("cmpPrevBBtn").addEventListener("click", () => stepCompareB(-1));
$("cmpNextBBtn").addEventListener("click", () => stepCompareB(1));
$("cmpWinA").addEventListener("click", () => toggleFavorite(state.items[state.compare.idA]));
$("cmpWinB").addEventListener("click", () => toggleFavorite(state.items[state.compare.idB]));
$("cmpDelA").addEventListener("click", () => requestDeleteItems([state.items[state.compare.idA]]));
$("cmpDelB").addEventListener("click", () => requestDeleteItems([state.items[state.compare.idB]]));

// ---------- 6. Universal Command Palette (Ctrl+K / Cmd+K) ----------
const cmdDialog = $("cmdDialog");
const cmdInput = $("cmdInput");
const cmdList = $("cmdList");
let cmdResults = [];
let cmdActiveIdx = 0;

function getCommandRegistry() {
  const cmds = [
    { title: "Open Media Folder", sub: "Scan a local folder recursively", kbd: "", run: openDirectoryPicker },
    { title: "Toggle Multi-Select Mode", sub: "Batch tag, rate, ZIP export, or delete", kbd: "S", run: () => { if (state.items.length) { showScreen("gallery"); setSelectMode(!state.selectMode); } } },
    { title: "Open Side-by-Side Compare Studio", sub: "Dual sync zoom or split curtain compare", kbd: "C", run: () => { if (state.items.length) { if (state.screen !== "viewer") { showScreen("viewer"); renderViewer(); } setTimeout(openCompare, 40); } } },
    { title: "Start / Stop Slideshow", sub: "Auto-advance current collection", kbd: "Space", run: toggleSlideshow },
    { title: "Jump to Random Item", sub: "Discover a random photo or video", kbd: "X", run: jumpRandom },
    { title: "Toggle Grid / Balanced Masonry", sub: "Switch gallery layout style", kbd: "", run: () => $("layoutToggleBtn").click() },
    { title: "Open Collections & Smart Series", sub: "Browse albums, folders, and series", kbd: "", run: () => $("openGroupsBtn").click() },
    { title: "Shuffle Current Collection", sub: "Randomize order of active items", kbd: "", run: () => $("shuffleGalleryBtn").click() },
    { title: "Export Curation Backup (JSON)", sub: "Save favorites, stars, tags, albums & notes", kbd: "", run: () => $("exportBackupBtn").click() },
    { title: "Activate Privacy Blur Shield", sub: "Instantly blur screen & pause video", kbd: "B", run: () => setPrivacyBlur(true) },
    { title: "Preferences & Themes", sub: "Theme, swipe direction, slideshow timing", kbd: "", run: () => settingsDialog.showModal() },
    { title: "Keyboard & Gesture Shortcuts", sub: "View full hotkey cheat sheet", kbd: "?", run: () => shortcutsDialog.showModal() }
  ];
  if (typeof window.__pvExtraCommands === "function") {
    cmds.push(...window.__pvExtraCommands());
  }
  return cmds;
}

function renderCommandPalette() {
  const q = cmdInput.value.trim();
  const ql = q.toLowerCase();
  cmdResults = [];
  cmdList.replaceChildren();

  const addSection = (label, rows) => {
    if (!rows.length) return;
    const head = document.createElement("div");
    head.className = "cmd-section-label";
    head.textContent = label;
    cmdList.appendChild(head);
    for (const item of rows) {
      const idx = cmdResults.length;
      cmdResults.push(item);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cmd-row" + (idx === 0 ? " active" : "");
      btn.dataset.cidx = String(idx);
      const left = document.createElement("div");
      left.className = "cmd-row-left";
      const txt = document.createElement("div");
      txt.style.minWidth = "0";
      const t = document.createElement("div");
      t.className = "cmd-row-title";
      t.textContent = item.title;
      const s = document.createElement("div");
      s.className = "cmd-row-sub";
      s.textContent = item.sub || "";
      txt.append(t, s);
      left.appendChild(txt);
      btn.appendChild(left);
      if (item.kbd) {
        const k = document.createElement("kbd");
        k.textContent = item.kbd;
        btn.appendChild(k);
      }
      btn.addEventListener("mouseenter", () => setCmdActive(idx));
      btn.addEventListener("click", () => executeCmdItem(idx));
      cmdList.appendChild(btn);
    }
  };

  // 1. Numeric jump (#1234)
  if (/^#\d+$/.test(q) && state.activeList.length) {
    const n = clamp(parseInt(q.slice(1), 10), 1, state.activeList.length);
    addSection("Jump", [{
      title: `Jump to item #${n.toLocaleString()}`,
      sub: state.items[state.activeList[n - 1]]?.name || "",
      kbd: "Enter",
      run: () => { state.idx = n - 1; showScreen("viewer"); renderViewer(); }
    }]);
  }

  // 2. Commands
  const matchedCmds = getCommandRegistry().filter((c) =>
    !ql || c.title.toLowerCase().includes(ql) || c.sub.toLowerCase().includes(ql)
  ).slice(0, 8);
  addSection("Actions", matchedCmds);

  // 3. Groups / Albums
  if (state.groups.length) {
    const matchedGroups = state.groups.filter((g) =>
      ql ? g.label.toLowerCase().includes(ql) : g.isAlbum
    ).slice(0, 8).map((g) => ({
      title: g.label,
      sub: `${g.indices.length.toLocaleString()} items • ${g.isAlbum ? "Album" : "Collection"}`,
      kbd: "",
      run: () => { state.activeGroupKey = g.key; rebuildActiveList(false); showScreen("gallery"); }
    }));
    addSection("Collections & Albums", matchedGroups);
  }

  // 3b. Tags
  if (curationMap.size) {
    const tagSet = new Map();
    for (const rec of curationMap.values()) {
      for (const t of rec.tags || []) tagSet.set(t, (tagSet.get(t) || 0) + 1);
    }
    const cleanQ = ql.replace(/^#+/, "");
    const matchedTags = [...tagSet.entries()]
      .filter(([t]) => !cleanQ || t.toLowerCase().includes(cleanQ))
      .slice(0, 8)
      .map(([t, cnt]) => ({
        title: `#${t}`,
        sub: `${cnt} tagged item${cnt === 1 ? "" : "s"} — filter gallery`,
        kbd: "",
        run: () => {
          state.tagFilter = t;
          $("tagFilter").value = t;
          rebuildActiveList(false);
          showScreen("gallery");
        }
      }));
    if (ql.startsWith("#") || matchedTags.length) addSection("Tags", matchedTags);
  }

  // 4. Direct File matches across full library
  if (ql.length >= 2 && state.items.length) {
    const fileHits = [];
    for (let i = 0; i < state.activeList.length && fileHits.length < 25; i++) {
      const it = state.items[state.activeList[i]];
      if (it && !it.deleted && it.lower.includes(ql)) {
        fileHits.push({
          title: it.name,
          sub: `#${(i + 1).toLocaleString()} • ${it.type.toUpperCase()} • ${it.relPath}`,
          kbd: "",
          run: () => { state.idx = i; showScreen("viewer"); renderViewer(); }
        });
      }
    }
    addSection(`Matching Files (${fileHits.length}${fileHits.length === 25 ? "+" : ""})`, fileHits);
  }

  if (!cmdResults.length) {
    const empty = document.createElement("div");
    empty.style.cssText = "padding:24px 12px;text-align:center;font-size:13px;color:var(--muted);";
    empty.textContent = `No commands, tags, collections, or files matching "${q}".`;
    cmdList.appendChild(empty);
  }

  cmdActiveIdx = 0;
  $("cmdHint").textContent = `${cmdResults.length} result${cmdResults.length === 1 ? "" : "s"}`;
}

function setCmdActive(idx) {
  if (!cmdResults.length) return;
  cmdActiveIdx = (idx + cmdResults.length) % cmdResults.length;
  cmdList.querySelectorAll(".cmd-row").forEach((el, i) => {
    el.classList.toggle("active", i === cmdActiveIdx);
  });
  const activeEl = cmdList.querySelector(`.cmd-row[data-cidx="${cmdActiveIdx}"]`);
  if (activeEl) activeEl.scrollIntoView({ block: "nearest" });
}

function executeCmdItem(idx) {
  const item = cmdResults[idx];
  if (!item) return;
  cmdDialog.close();
  item.run();
}

function openCommandPalette() {
  cmdInput.value = "";
  renderCommandPalette();
  cmdDialog.showModal();
  requestAnimationFrame(() => cmdInput.focus());
}

$("cmdBtnTop").addEventListener("click", openCommandPalette);
cmdInput.addEventListener("input", renderCommandPalette);
cmdInput.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") { e.preventDefault(); setCmdActive(cmdActiveIdx + 1); }
  else if (e.key === "ArrowUp") { e.preventDefault(); setCmdActive(cmdActiveIdx - 1); }
  else if (e.key === "Enter") { e.preventDefault(); executeCmdItem(cmdActiveIdx); }
});

// ============================================================
// WAVE 2 ENGINES: DUPLICATE FINDER (dHash), LOUPE, COLOR PALETTE, PRO VIDEO
// ============================================================

function analyzeImageColorsAndHash(item, img) {
  if (!item || !img || !img.naturalWidth) return;
  const existing = metaMap.get(item.relPath);
  if (existing && existing.palette && existing.palette.length && existing.dHash) {
    applyAmbientPalette(existing.palette);
    renderPaletteForItem(item);
    return;
  }
  const dHash = existing?.dHash || computeDHashFromSource(img);
  const { palette, mood } = extractColorsAndMood(img);
  const rec = {
    path: item.relPath,
    dHash,
    palette,
    mood,
    w: img.naturalWidth,
    h: img.naturalHeight
  };
  putMetaBatch([rec]);
  applyAmbientPalette(palette);
  renderPaletteForItem(item);
}

function applyAmbientPalette(palette) {
  if (!prefs.ambient || !palette || !palette.length) return;
  const c1 = palette[0];
  const c2 = palette[1] || palette[0];
  ambientBg.style.boxShadow = `inset 0 0 180px ${c1}55, inset 0 0 90px ${c2}44`;
}

function renderPaletteForItem(it) {
  const row = $("paletteRow");
  const badge = $("paletteMoodBadge");
  const section = $("paletteSection");
  if (!it || it.type === "video") {
    section.style.display = "none";
    return;
  }
  section.style.display = "flex";
  const mm = metaMap.get(it.relPath);
  row.replaceChildren();
  if (!mm || !mm.palette || !mm.palette.length) {
    badge.textContent = "";
    return;
  }
  badge.textContent = mm.mood || "";
  for (const hex of mm.palette) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "swatch-btn";
    btn.style.background = hex;
    btn.title = `Copy ${hex.toUpperCase()}`;
    btn.setAttribute("aria-label", `Copy color ${hex}`);
    btn.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(hex.toUpperCase()); } catch {}
      ping(`Copied ${hex.toUpperCase()}`);
    });
    row.appendChild(btn);
  }
}

$("moodFilter").addEventListener("change", (e) => {
  state.moodFilter = e.target.value;
  rebuildActiveList(false);
  if (state.moodFilter && !state.activeList.length) {
    ping("Tip: Run Duplicates/Color scan or view images to index color moods");
  }
});

// ---------- Feature 5: Perceptual Duplicate Finder Dialog ----------
const dupDialog = $("dupDialog");
const dupResults = $("dupResults");

function openDupFinder() {
  if (!state.items.length) { ping("Open a folder first"); return; }
  dupDialog.showModal();
}
$("dupFinderBtn").addEventListener("click", openDupFinder);

function loadImageBitmapForHash(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function renderDuplicateClusters() {
  const clusters = state.dupScan.clusters
    .map((c) => c.filter((it) => !it.deleted && !getCur(it.relPath).hidden))
    .filter((c) => c.length >= 2);
  state.dupScan.clusters = clusters;

  dupResults.replaceChildren();
  const nonKeepers = clusters.flatMap((c) => c.slice(1));
  $("dupDeleteAllBtn").style.display = nonKeepers.length ? "inline-flex" : "none";
  $("dupExportReportBtn").style.display = clusters.length ? "inline-flex" : "none";

  if (!clusters.length) {
    const empty = document.createElement("div");
    empty.style.cssText = "padding:28px;text-align:center;color:var(--muted);font-size:13px;";
    empty.textContent = "No duplicate clusters found at this threshold.";
    dupResults.appendChild(empty);
    return;
  }

  const summary = document.createElement("div");
  summary.style.cssText = "font-size:12.5px;color:var(--muted);";
  summary.textContent = `Found ${clusters.length.toLocaleString()} duplicate cluster${clusters.length === 1 ? "" : "s"} (${nonKeepers.length.toLocaleString()} redundant image${nonKeepers.length === 1 ? "" : "s"}). Highest-resolution image in each group is marked Keeper.`;
  dupResults.appendChild(summary);

  const frag = document.createDocumentFragment();
  for (let ci = 0; ci < Math.min(clusters.length, 60); ci++) {
    const members = clusters[ci];
    const wrap = document.createElement("div");
    wrap.className = "dup-cluster";

    const head = document.createElement("div");
    head.className = "dup-cluster-head";
    const title = document.createElement("strong");
    title.textContent = `Cluster #${ci + 1} — ${members.length} matching images`;
    const btns = document.createElement("div");
    btns.style.cssText = "display:flex;gap:6px;";

    const cmpBtn = document.createElement("button");
    cmpBtn.type = "button";
    cmpBtn.className = "btn sm";
    cmpBtn.textContent = "Compare Top 2";
    cmpBtn.addEventListener("click", () => {
      dupDialog.close();
      state.compare.idA = members[0].id;
      state.compare.idB = members[1].id;
      state.compare.open = true;
      showScreen("viewer");
      compareView.classList.add("show");
      setCompareMode(state.compare.mode);
      loadCompareSlots();
    });

    const remBtn = document.createElement("button");
    remBtn.type = "button";
    remBtn.className = "btn sm danger";
    remBtn.textContent = `Remove ${members.length - 1} Extra…`;
    remBtn.addEventListener("click", () => requestDeleteItems(members.slice(1)));

    btns.append(cmpBtn, remBtn);
    head.append(title, btns);
    wrap.appendChild(head);

    const grid = document.createElement("div");
    grid.className = "dup-cards";
    members.forEach((it, mi) => {
      const card = document.createElement("div");
      card.className = "dup-card" + (mi === 0 ? " keeper" : "");
      const img = document.createElement("img");
      img.alt = it.name;
      img.decoding = "async";
      getItemUrl(it).then((u) => { if (u && img.isConnected) img.src = u; });
      img.addEventListener("click", () => {
        const li = state.activeList.indexOf(it.id);
        if (li >= 0) {
          dupDialog.close();
          state.idx = li;
          showScreen("viewer");
          renderViewer();
        }
      });

      const body = document.createElement("div");
      body.className = "dup-card-body";
      const nm = document.createElement("div");
      nm.className = "dup-card-name";
      nm.textContent = it.name;
      nm.title = it.relPath;
      const meta = document.createElement("div");
      meta.className = "dup-card-meta";
      const dims = (it.w && it.h) ? `${it.w}×${it.h}` : "—";
      meta.textContent = `${dims} • ${fmtBytes(it.size)}`;

      const row = document.createElement("div");
      row.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:4px;margin-top:2px;";
      if (mi === 0) {
        const kt = document.createElement("span");
        kt.className = "keeper-tag";
        kt.textContent = "★ Keeper";
        row.appendChild(kt);
      } else {
        const del = document.createElement("button");
        del.type = "button";
        del.className = "btn sm danger";
        del.style.padding = "3px 7px";
        del.textContent = "Remove";
        del.addEventListener("click", () => requestDeleteItems([it]));
        row.appendChild(del);
      }
      body.append(nm, meta, row);
      card.append(img, body);
      grid.appendChild(card);
    });

    wrap.appendChild(grid);
    frag.appendChild(wrap);
  }

  if (clusters.length > 60) {
    const more = document.createElement("p");
    more.style.cssText = "text-align:center;font-size:12px;color:var(--muted);margin:4px 0;";
    more.textContent = `Showing first 60 of ${clusters.length.toLocaleString()} clusters. Use 'Remove All Non-Keepers…' or 'Export Report' to handle all.`;
    frag.appendChild(more);
  }

  dupResults.appendChild(frag);
}

let lastDupHashed = [];

async function hashOneImageItem(it) {
  const cached = metaMap.get(it.relPath);
  if (cached && cached.dHash) {
    it.w = it.w || cached.w || 0;
    it.h = it.h || cached.h || 0;
    return { item: it, dHash: cached.dHash, fresh: null };
  }
  const f = await ensureItemFile(it);
  if (!f) return null;

  // Fast off-main-thread native decoder via createImageBitmap when available
  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(f);
      it.w = bmp.width || it.w;
      it.h = bmp.height || it.h;
      const dHash = computeDHashFromSource(bmp);
      const { palette, mood } = extractColorsAndMood(bmp);
      bmp.close();
      if (!dHash) return null;
      return { item: it, dHash, fresh: { path: it.relPath, dHash, palette, mood, w: it.w, h: it.h } };
    } catch {}
  }

  const tempUrl = URL.createObjectURL(f);
  const img = await loadImageBitmapForHash(tempUrl);
  URL.revokeObjectURL(tempUrl);
  if (!img || !img.naturalWidth) return null;
  it.w = img.naturalWidth;
  it.h = img.naturalHeight;
  const dHash = computeDHashFromSource(img);
  const { palette, mood } = extractColorsAndMood(img);
  if (!dHash) return null;
  return { item: it, dHash, fresh: { path: it.relPath, dHash, palette, mood, w: it.w, h: it.h } };
}

$("dupThreshSelect").addEventListener("change", () => {
  if (state.dupScan.running || !lastDupHashed.length) return;
  const maxDist = Number($("dupThreshSelect").value);
  const alive = lastDupHashed.filter((h) => !h.item.deleted && !getCur(h.item.relPath).hidden);
  state.dupScan.clusters = clusterByHamming(alive, maxDist);
  renderDuplicateClusters();
  ping(`Re-clustered at strictness ≤ ${maxDist}`);
});

$("dupStartBtn").addEventListener("click", async () => {
  if (state.dupScan.running) return;
  const scope = $("dupScopeSelect").value;
  const maxDist = Number($("dupThreshSelect").value);
  const poolIds = scope === "active"
    ? state.activeList
    : state.items.filter((x) => !x.deleted && !getCur(x.relPath).hidden).map((x) => x.id);

  const targets = poolIds
    .map((id) => state.items[id])
    .filter((it) => it && !it.deleted && it.type !== "video");

  if (targets.length < 2) { ping("Need at least 2 images to scan"); return; }

  state.dupScan.running = true;
  state.dupScan.cancel = false;
  $("dupStartBtn").disabled = true;
  $("dupStopBtn").style.display = "inline-flex";
  $("dupProgress").classList.add("show");
  dupResults.replaceChildren();

  const hashed = [];
  const batchToSave = [];
  let newlyHashed = 0;
  let doneCount = 0;
  const CONCURRENCY = 4;

  for (let i = 0; i < targets.length; i += CONCURRENCY) {
    if (state.dupScan.cancel) break;
    const slice = targets.slice(i, i + CONCURRENCY);
    const resList = await Promise.all(slice.map((it) => hashOneImageItem(it)));
    for (const r of resList) {
      if (!r) continue;
      hashed.push({ item: r.item, dHash: r.dHash });
      if (r.fresh) { batchToSave.push(r.fresh); newlyHashed++; }
    }
    doneCount = Math.min(targets.length, i + slice.length);

    if (batchToSave.length >= 48) {
      await putMetaBatch(batchToSave.splice(0, batchToSave.length));
    }

    if (doneCount % 16 === 0 || doneCount === targets.length) {
      const pct = Math.round((doneCount / targets.length) * 100);
      $("dupProgressBar").style.width = `${pct}%`;
      $("dupProgressPct").textContent = `${pct}%`;
      $("dupProgressText").textContent = `Hashing ${doneCount.toLocaleString()} / ${targets.length.toLocaleString()} (${newlyHashed} new, ${hashed.length - newlyHashed} cached)…`;
    }
  }

  if (batchToSave.length) await putMetaBatch(batchToSave);
  lastDupHashed = hashed;

  $("dupProgressText").textContent = `Clustering ${hashed.length.toLocaleString()} perceptual hashes…`;
  await new Promise((r) => setTimeout(r, 10));

  state.dupScan.clusters = clusterByHamming(hashed, maxDist);
  state.dupScan.running = false;
  $("dupStartBtn").disabled = false;
  $("dupStopBtn").style.display = "none";
  $("dupProgress").classList.remove("show");

  renderDuplicateClusters();
});

$("dupStopBtn").addEventListener("click", () => {
  state.dupScan.cancel = true;
  ping("Stopping scan — clustering progress so far…");
});

$("dupDeleteAllBtn").addEventListener("click", () => {
  const nonKeepers = state.dupScan.clusters.flatMap((c) => c.slice(1)).filter((it) => !it.deleted);
  if (nonKeepers.length) requestDeleteItems(nonKeepers);
});

$("dupExportReportBtn").addEventListener("click", () => {
  const report = state.dupScan.clusters.map((c, idx) => ({
    cluster: idx + 1,
    keeper: { path: c[0].relPath, width: c[0].w, height: c[0].h, size: c[0].size },
    duplicates: c.slice(1).map((d) => ({ path: d.relPath, width: d.w, height: d.h, size: d.size }))
  }));
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `prismview-duplicates-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  ping("Exported duplicate report JSON");
});

// ---------- Feature 6: Precision Magnifier Loupe (Z) ----------
const loupeEl = $("loupe");
const loupeCanvas = $("loupeCanvas");
const loupeCtx = loupeCanvas.getContext("2d", { willReadFrequently: true });
const loupeZoomLevels = [2.5, 4, 6, 8];

function setLoupeActive(on) {
  const it = currentItem();
  if (on && (!it || it.type === "video" || state.screen !== "viewer")) {
    ping("Loupe works on photos & GIFs in Viewer");
    return;
  }
  state.loupe.active = on;
  $("loupeBtn").classList.toggle("active", on);
  loupeEl.classList.toggle("show", on);
  if (on) {
    if (it.source === "gdrive" && !(it.url && urlLRU.has(it.id))) {
      upgradeCurrentDriveImageToFullRes(it);
    }
    const r = stage.getBoundingClientRect();
    updateLoupeAt(state.loupe.x || r.left + r.width / 2, state.loupe.y || r.top + r.height / 2);
    ping(`Loupe ${state.loupe.zoom}× — wheel changes zoom, Alt+Click copies HEX`);
  }
}

function updateLoupeAt(clientX, clientY) {
  if (!state.loupe.active) return;
  const img = mediaWrap.querySelector("img");
  if (!img || !img.naturalWidth) { loupeEl.classList.remove("show"); return; }

  state.loupe.x = clientX;
  state.loupe.y = clientY;

  const stageRect = stage.getBoundingClientRect();
  const imgRect = img.getBoundingClientRect();

  // Position lens inside stage bounds
  const lx = clamp(clientX - stageRect.left, 20, stageRect.width - 20);
  const ly = clamp(clientY - stageRect.top, 20, stageRect.height - 20);
  loupeEl.style.left = `${lx}px`;
  loupeEl.style.top = `${ly}px`;

  // Exact inverse transform into natural image coords (handles any rotation 0/90/180/270 + flipX!)
  const { natX, natY } = computeLoupeSourcePoint({
    clientX,
    clientY,
    stageCenterX: stageRect.left + stageRect.width / 2,
    stageCenterY: stageRect.top + stageRect.height / 2,
    tx: state.tx,
    ty: state.ty,
    scale: state.scale,
    rotDeg: state.rot,
    flipX: state.flipX,
    naturalW: img.naturalWidth,
    naturalH: img.naturalHeight
  });

  const size = loupeCanvas.width;
  const srcSpan = size / state.loupe.zoom;
  loupeCtx.save();
  loupeCtx.clearRect(0, 0, size, size);
  loupeCtx.fillStyle = "#05060a";
  loupeCtx.fillRect(0, 0, size, size);
  loupeCtx.translate(size / 2, size / 2);
  loupeCtx.rotate((state.rot * Math.PI) / 180);
  if (state.flipX) loupeCtx.scale(-1, 1);
  loupeCtx.imageSmoothingEnabled = state.loupe.zoom < 6;
  loupeCtx.drawImage(
    img,
    natX - srcSpan / 2,
    natY - srcSpan / 2,
    srcSpan,
    srcSpan,
    -size / 2,
    -size / 2,
    size,
    size
  );
  loupeCtx.restore();

  // Sample center pixel for RGB/HEX eyedropper
  try {
    const px = loupeCtx.getImageData(Math.floor(size / 2), Math.floor(size / 2), 1, 1).data;
    const hex = rgbToHex(px[0], px[1], px[2]).toUpperCase();
    state.loupe.hex = hex;
    $("loupeSwatch").style.background = hex;
    $("loupeText").textContent = `${state.loupe.zoom}× ${hex}`;
  } catch {}
}

$("loupeBtn").addEventListener("click", () => setLoupeActive(!state.loupe.active));

stage.addEventListener("pointermove", (e) => {
  if (state.loupe.active) updateLoupeAt(e.clientX, e.clientY);
});
stage.addEventListener("pointerdown", async (e) => {
  if (!state.loupe.active) return;
  if (e.altKey) {
    e.stopPropagation();
    try { await navigator.clipboard.writeText(state.loupe.hex); } catch {}
    ping(`Eyedropper copied ${state.loupe.hex}`);
    return;
  }
  if (e.pointerType === "touch") {
    e.stopPropagation();
    updateLoupeAt(e.clientX, e.clientY);
  }
}, true);
stage.addEventListener("wheel", (e) => {
  if (!state.loupe.active || state.screen !== "viewer") return;
  e.preventDefault();
  e.stopImmediatePropagation();
  const idx = loupeZoomLevels.indexOf(state.loupe.zoom);
  const nextIdx = clamp((idx < 0 ? 1 : idx) + (e.deltaY < 0 ? 1 : -1), 0, loupeZoomLevels.length - 1);
  state.loupe.zoom = loupeZoomLevels[nextIdx];
  updateLoupeAt(e.clientX, e.clientY);
}, { passive: false, capture: true });

// ---------- Feature 8: Pro Video Studio (Frame Step, A-B Loop, Snapshot, PiP) ----------
function stepVideoFrame(dir) {
  const v = mediaWrap.querySelector("video");
  if (!v) return;
  v.pause();
  v.currentTime = clamp(v.currentTime + dir * (1 / 30), 0, v.duration || 0);
  syncVideoPlayIcon(v);
}

function updateABLoopUI() {
  const { a, b } = state.abLoop;
  const pill = $("abLoopPill");
  if (a == null && b == null) {
    pill.classList.remove("show");
    $("vidLoopABtn").classList.remove("active");
    $("vidLoopBBtn").classList.remove("active");
    return;
  }
  pill.classList.add("show");
  $("vidLoopABtn").classList.toggle("active", a != null);
  $("vidLoopBBtn").classList.toggle("active", b != null);
  $("abLoopText").textContent = `${a != null ? fmtSec(a) : "…"} → ${b != null ? fmtSec(b) : "…"}`;
}

function clearABLoop(silent = false) {
  state.abLoop.a = null;
  state.abLoop.b = null;
  updateABLoopUI();
  if (!silent) ping("A–B loop cleared");
}

function setLoopPoint(which) {
  const v = mediaWrap.querySelector("video");
  if (!v) return;
  if (which === "a") {
    state.abLoop.a = v.currentTime;
    if (state.abLoop.b != null && state.abLoop.b <= state.abLoop.a) state.abLoop.b = null;
    ping(`Loop A set at ${fmtSec(state.abLoop.a)}`);
  } else {
    state.abLoop.b = v.currentTime;
    if (state.abLoop.a == null || state.abLoop.a >= state.abLoop.b) state.abLoop.a = 0;
    v.currentTime = state.abLoop.a;
    v.play().catch(() => {});
    ping(`Looping ${fmtSec(state.abLoop.a)} → ${fmtSec(state.abLoop.b)}`);
  }
  updateABLoopUI();
}

function captureVideoFrame() {
  const v = mediaWrap.querySelector("video");
  const it = currentItem();
  if (!v || !v.videoWidth || !it) { ping("Video not ready for snapshot"); return; }
  const c = document.createElement("canvas");
  c.width = v.videoWidth;
  c.height = v.videoHeight;
  const ctx = c.getContext("2d");
  ctx.drawImage(v, 0, 0, c.width, c.height);
  c.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stem = it.name.replace(/\.[^.]+$/, "");
    a.href = url;
    a.download = `${stem}_frame_${v.currentTime.toFixed(2)}s.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    ping(`Saved ${c.width}×${c.height} PNG frame`);
  }, "image/png");
}

async function toggleVideoPiP() {
  const v = mediaWrap.querySelector("video");
  if (!v) return;
  try {
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture();
    } else if (v.requestPictureInPicture) {
      await v.requestPictureInPicture();
    } else {
      ping("Picture-in-Picture not supported in this browser");
    }
  } catch {
    ping("Could not toggle Picture-in-Picture");
  }
}

$("vidPrevFrameBtn").addEventListener("click", () => stepVideoFrame(-1));
$("vidNextFrameBtn").addEventListener("click", () => stepVideoFrame(1));
$("vidLoopABtn").addEventListener("click", () => setLoopPoint("a"));
$("vidLoopBBtn").addEventListener("click", () => setLoopPoint("b"));
$("abLoopClearBtn").addEventListener("click", () => clearABLoop(false));
$("vidSnapBtn").addEventListener("click", captureVideoFrame);
$("vidPipBtn").addEventListener("click", toggleVideoPiP);

// ============================================================
// WAVE 3 ENGINES: STUDIO PRESETS/CROP/BAKE, ANALYTICS, TIMELINE, SESSION RESUME
// ============================================================

// ---------- Feature 9: Studio Presets, Interactive Crop & Full-Res Bake Export ----------
function applyStudioPreset(name) {
  const p = STUDIO_PRESETS[name] || STUDIO_PRESETS.original;
  state.adj = { ...p };
  $("rngBright").value = String(p.bright);
  $("rngContrast").value = String(p.contrast);
  $("rngSat").value = String(p.sat);
  $("rngWarm").value = String(p.warm);
  $("rngHue").value = String(p.hue);
  $("rngVig").value = String(p.vig);
  $("rngStraight").value = String(p.straight);
  document.querySelectorAll("#presetGrid .preset-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.preset === name);
  });
  applyVisualAdjustments();
}

$("presetGrid").addEventListener("click", (e) => {
  const btn = e.target.closest(".preset-btn");
  if (!btn) return;
  applyStudioPreset(btn.dataset.preset);
});

// Interactive Crop Overlay
const cropLayer = $("cropLayer");
const cropBox = $("cropBox");
const cropDimPill = $("cropDimPill");

function getImageStageBounds() {
  const img = mediaWrap.querySelector("img");
  if (!img) return null;
  const sr = stage.getBoundingClientRect();
  const ir = img.getBoundingClientRect();
  return {
    left: clamp(ir.left - sr.left, 0, sr.width),
    top: clamp(ir.top - sr.top, 0, sr.height),
    right: clamp(ir.right - sr.left, 0, sr.width),
    bottom: clamp(ir.bottom - sr.top, 0, sr.height),
    rawLeft: ir.left - sr.left,
    rawTop: ir.top - sr.top,
    rawW: ir.width || 1,
    rawH: ir.height || 1
  };
}

function renderCropBox() {
  const c = state.crop;
  cropBox.style.left = `${c.x}px`;
  cropBox.style.top = `${c.y}px`;
  cropBox.style.width = `${c.w}px`;
  cropBox.style.height = `${c.h}px`;

  const img = mediaWrap.querySelector("img");
  const b = getImageStageBounds();
  if (img && img.naturalWidth && b) {
    const rad = ((state.rot + (state.adj.straight || 0)) * Math.PI) / 180;
    const rotW = img.naturalWidth * Math.abs(Math.cos(rad)) + img.naturalHeight * Math.abs(Math.sin(rad));
    const rotH = img.naturalWidth * Math.abs(Math.sin(rad)) + img.naturalHeight * Math.abs(Math.cos(rad));
    const pxW = Math.round((c.w / b.rawW) * rotW);
    const pxH = Math.round((c.h / b.rawH) * rotH);
    cropDimPill.textContent = `${Math.max(1, pxW)} × ${Math.max(1, pxH)} px`;
  }
}

function initCropRectToImage(ratio = state.crop.ratio) {
  const b = getImageStageBounds();
  if (!b) return;
  const availW = Math.max(40, b.right - b.left);
  const availH = Math.max(40, b.bottom - b.top);
  let cw = availW * 0.8;
  let ch = availH * 0.8;
  if (ratio > 0) {
    if (cw / ch > ratio) cw = ch * ratio;
    else ch = cw / ratio;
  }
  state.crop.w = Math.max(36, cw);
  state.crop.h = Math.max(36, ch);
  state.crop.x = b.left + (availW - state.crop.w) / 2;
  state.crop.y = b.top + (availH - state.crop.h) / 2;
  renderCropBox();
}

function setCropActive(on) {
  const it = currentItem();
  if (on && (!it || it.type === "video")) {
    ping("Crop works on photos & GIFs");
    return;
  }
  state.crop.active = on;
  cropLayer.classList.toggle("show", on);
  $("cropRatioGrid").style.display = on ? "grid" : "none";
  $("cropToggleBtn").textContent = on ? "Cancel Crop" : "Enable Crop";
  $("cropToggleBtn").classList.toggle("active", on);
  if (on) {
    if (state.loupe.active) setLoupeActive(false);
    fitToScreen(false);
    requestAnimationFrame(() => initCropRectToImage(state.crop.ratio));
  }
  applyVisualAdjustments();
}

$("cropToggleBtn").addEventListener("click", () => setCropActive(!state.crop.active));
$("cropRatioGrid").addEventListener("click", (e) => {
  const btn = e.target.closest(".preset-btn");
  if (!btn) return;
  state.crop.ratio = Number(btn.dataset.ratio) || 0;
  document.querySelectorAll("#cropRatioGrid .preset-btn").forEach((b) => b.classList.toggle("active", b === btn));
  if (state.crop.active) initCropRectToImage(state.crop.ratio);
});

let cropDrag = null;
cropLayer.addEventListener("pointerdown", (e) => {
  const handle = e.target.closest(".crop-handle");
  const inside = e.target.closest("#cropBox");
  if (!handle && !inside) return;
  e.stopPropagation();
  cropLayer.setPointerCapture(e.pointerId);
  cropDrag = {
    mode: handle ? handle.dataset.h : "move",
    sx: e.clientX,
    sy: e.clientY,
    x0: state.crop.x,
    y0: state.crop.y,
    w0: state.crop.w,
    h0: state.crop.h
  };
});
cropLayer.addEventListener("pointermove", (e) => {
  if (!cropDrag) return;
  e.stopPropagation();
  const b = getImageStageBounds();
  if (!b) return;
  const next = computeLockedCropRect({
    mode: cropDrag.mode,
    dx: e.clientX - cropDrag.sx,
    dy: e.clientY - cropDrag.sy,
    x0: cropDrag.x0,
    y0: cropDrag.y0,
    w0: cropDrag.w0,
    h0: cropDrag.h0,
    bounds: b,
    ratio: state.crop.ratio,
    minSize: 36
  });
  state.crop.x = next.x; state.crop.y = next.y; state.crop.w = next.w; state.crop.h = next.h;
  renderCropBox();
});
cropLayer.addEventListener("pointerup", () => { cropDrag = null; });
cropLayer.addEventListener("pointercancel", () => { cropDrag = null; });

async function bakeAndExportImage(mime = "image/jpeg") {
  const it = currentItem();
  if (!it || it.type === "video") { ping("Load a photo to export edited copy"); return; }

  let img = mediaWrap.querySelector("img");
  // For Google Drive Data-Saver preview (cross-origin), load full-res same-origin blob first so canvas export is untainted & lossless!
  if (it.source === "gdrive" && (!img || !img.src.startsWith("blob:"))) {
    ping("Fetching full-res original from Drive…");
    const fullUrl = await getItemUrl(it, { fullRes: true });
    if (!fullUrl) { ping("Could not fetch original from Drive"); return; }
    img = await loadImageBitmapForHash(fullUrl);
  }
  if (!img || !img.naturalWidth) { ping("Load a photo to export edited copy"); return; }

  const totalDeg = state.rot + (state.adj.straight || 0);
  const rad = (totalDeg * Math.PI) / 180;
  const nw = img.naturalWidth;
  const nh = img.naturalHeight;
  const absCos = Math.abs(Math.cos(rad));
  const absSin = Math.abs(Math.sin(rad));
  const rotW = Math.round(nw * absCos + nh * absSin);
  const rotH = Math.round(nw * absSin + nh * absCos);

  // Step 1: render rotated + flipped + filtered full-res image onto offscreen canvas
  const full = document.createElement("canvas");
  full.width = rotW;
  full.height = rotH;
  const fctx = full.getContext("2d");
  const cssFilter = buildCssFilterString();
  if (cssFilter !== "none") fctx.filter = cssFilter;
  fctx.translate(rotW / 2, rotH / 2);
  fctx.rotate(rad);
  if (state.flipX) fctx.scale(-1, 1);
  fctx.drawImage(img, -nw / 2, -nh / 2, nw, nh);
  fctx.setTransform(1, 0, 0, 1, 0, 0);
  fctx.filter = "none";

  // Step 2: apply crop region if active
  let outCanvas = full;
  if (state.crop.active) {
    const b = getImageStageBounds();
    if (b && b.rawW > 0 && b.rawH > 0) {
      const sx = clamp(Math.round(((state.crop.x - b.rawLeft) / b.rawW) * rotW), 0, rotW - 1);
      const sy = clamp(Math.round(((state.crop.y - b.rawTop) / b.rawH) * rotH), 0, rotH - 1);
      const sw = clamp(Math.round((state.crop.w / b.rawW) * rotW), 1, rotW - sx);
      const sh = clamp(Math.round((state.crop.h / b.rawH) * rotH), 1, rotH - sy);
      const cropped = document.createElement("canvas");
      cropped.width = sw;
      cropped.height = sh;
      cropped.getContext("2d").drawImage(full, sx, sy, sw, sh, 0, 0, sw, sh);
      outCanvas = cropped;
    }
  }

  // Step 3: bake vignette if > 0
  if (state.adj.vig > 0) {
    const octx = outCanvas.getContext("2d");
    const ow = outCanvas.width, oh = outCanvas.height;
    const g = octx.createRadialGradient(ow / 2, oh / 2, Math.min(ow, oh) * 0.25, ow / 2, oh / 2, Math.hypot(ow, oh) * 0.52);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(1, `rgba(0,0,0,${(state.adj.vig / 100).toFixed(2)})`);
    octx.fillStyle = g;
    octx.fillRect(0, 0, ow, oh);
  }

  const ext = mime === "image/png" ? "png" : "jpg";
  outCanvas.toBlob((blob) => {
    if (!blob) { ping("Export failed"); return; }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stem = it.name.replace(/\.[^.]+$/, "");
    a.href = url;
    a.download = `${stem}_edited.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    ping(`Saved edited ${ext.toUpperCase()} (${outCanvas.width}×${outCanvas.height} px)`);
  }, mime, mime === "image/jpeg" ? 0.92 : undefined);
}

$("bakeJpgBtn").addEventListener("click", () => bakeAndExportImage("image/jpeg"));
$("bakePngBtn").addEventListener("click", () => bakeAndExportImage("image/png"));

// ---------- Feature 10a: Smart Date / Timeline Filter ----------
function refreshDateFilter() {
  const counts = new Map();
  for (const it of state.items) {
    if (it.deleted || !it.ym) continue;
    counts.set(it.ym, (counts.get(it.ym) || 0) + 1);
  }
  const sel = $("dateFilter");
  const prev = state.dateFilter;
  sel.innerHTML = '<option value="">All Dates</option>';
  const sorted = [...counts.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  for (const [ym, cnt] of sorted) {
    const o = document.createElement("option");
    o.value = ym;
    o.textContent = `${ym} (${cnt.toLocaleString()})`;
    sel.appendChild(o);
  }
  sel.style.display = sorted.length ? "" : "none";
  if (prev && counts.has(prev)) sel.value = prev;
  else { state.dateFilter = ""; sel.value = ""; }
}

$("dateFilter").addEventListener("change", (e) => {
  state.dateFilter = e.target.value;
  rebuildWithOptionalLoader("Filtering by date…", false);
});

// ---------- Feature 10b: Automatic Session Resume (IndexedDB sessions) ----------
let sessionSaveTimer = null;
function saveSessionDebounced() {
  if (!state.folderName || !state.items.length) return;
  clearTimeout(sessionSaveTimer);
  sessionSaveTimer = setTimeout(async () => {
    const cur = currentItem();
    const rec = {
      folder: state.folderName,
      activeGroupKey: state.activeGroupKey,
      activeFilter: state.activeFilter,
      sortMode: state.sortMode,
      idx: state.idx,
      lastPath: cur ? cur.relPath : "",
      updatedAt: Date.now()
    };
    try {
      const db = await openHandleDB();
      const tx = db.transaction(IDB_SESSIONS, "readwrite");
      tx.objectStore(IDB_SESSIONS).put(rec);
      db.close();
    } catch {}
  }, 600);
}

async function checkOfferResume() {
  $("resumePill").classList.remove("show");
  state.pendingSession = null;
  if (!state.folderName) return;
  try {
    const db = await openHandleDB();
    const rec = await new Promise((resolve) => {
      const tx = db.transaction(IDB_SESSIONS, "readonly");
      const req = tx.objectStore(IDB_SESSIONS).get(state.folderName);
      req.onsuccess = () => { db.close(); resolve(req.result || null); };
      req.onerror = () => { db.close(); resolve(null); };
    });
    if (rec && rec.lastPath && rec.idx > 0) {
      const exists = state.items.some((it) => !it.deleted && it.relPath === rec.lastPath);
      if (exists) {
        state.pendingSession = rec;
        $("resumeText").textContent = `Resume "${state.folderName}" at #${(rec.idx + 1).toLocaleString()} (${rec.lastPath.split("/").pop()})`;
        $("resumePill").classList.add("show");
      }
    }
  } catch {}
}

$("resumeGoBtn").addEventListener("click", () => {
  const rec = state.pendingSession;
  $("resumePill").classList.remove("show");
  if (!rec) return;
  if (state.groups.some((g) => g.key === rec.activeGroupKey)) {
    state.activeGroupKey = rec.activeGroupKey;
  }
  if (rec.activeFilter) {
    state.activeFilter = rec.activeFilter;
    document.querySelectorAll("#filterChips .chip").forEach((c) => {
      c.classList.toggle("active", c.dataset.filter === state.activeFilter);
    });
  }
  state.sortMode = rec.sortMode || "name-asc";
  sortSelect.value = state.sortMode;
  rebuildActiveList(false);
  const matchPos = state.activeList.findIndex((id) => state.items[id]?.relPath === rec.lastPath);
  state.idx = matchPos >= 0 ? matchPos : clamp(rec.idx, 0, Math.max(0, state.activeList.length - 1));
  showScreen("viewer");
  renderViewer();
  ping(`Resumed at #${(state.idx + 1).toLocaleString()}`);
});
$("resumeDismissBtn").addEventListener("click", () => {
  $("resumePill").classList.remove("show");
  state.pendingSession = null;
});

// ---------- Feature 10c: Library Analytics Dashboard ----------
const analyticsDialog = $("analyticsDialog");

function openAnalyticsDialog() {
  if (!state.items.length) { ping("Open a folder first to view analytics"); return; }
  const alive = state.items.filter((x) => !x.deleted);
  const total = alive.length;
  let imgCnt = 0, gifCnt = 0, vidCnt = 0, favCnt = 0, ratedCnt = 0, taggedCnt = 0, hiddenCnt = 0, indexedCnt = 0;
  const extCounts = new Map();
  const starHist = [0, 0, 0, 0, 0, 0];
  const albumsSet = new Set();

  for (const it of alive) {
    if (it.type === "video") vidCnt++;
    else if (it.type === "gif") gifCnt++;
    else imgCnt++;
    extCounts.set(it.ext, (extCounts.get(it.ext) || 0) + 1);
    if (favorites.has(it.relPath)) favCnt++;
    const cur = getCur(it.relPath);
    if (cur.rating > 0) { ratedCnt++; starHist[cur.rating]++; }
    if (cur.tags.length) taggedCnt++;
    for (const a of cur.albums) albumsSet.add(a);
    if (cur.hidden) hiddenCnt++;
    if (metaMap.has(it.relPath)) indexedCnt++;
  }

  $("analyticsDialogSub").textContent = `${state.folderName} • ${total.toLocaleString()} total media files`;
  const body = $("analyticsBody");
  body.replaceChildren();

  // KPI Row
  const kpis = [
    ["Total Media", total.toLocaleString()],
    ["Photos", imgCnt.toLocaleString()],
    ["GIFs", gifCnt.toLocaleString()],
    ["Videos", vidCnt.toLocaleString()],
    ["Favorites ♥", favCnt.toLocaleString()],
    ["Rated ★", ratedCnt.toLocaleString()],
    ["Tagged / Albums", `${taggedCnt} / ${albumsSet.size}`],
    ["AI/Hash Indexed", `${indexedCnt.toLocaleString()} (${total ? Math.round((indexedCnt / total) * 100) : 0}%)`]
  ];
  const kpiGrid = document.createElement("div");
  kpiGrid.className = "stats-kpi-grid";
  for (const [lbl, val] of kpis) {
    const card = document.createElement("div");
    card.className = "kpi-card";
    const v = document.createElement("div"); v.className = "kpi-val"; v.textContent = val;
    const l = document.createElement("div"); l.className = "kpi-lbl"; l.textContent = lbl;
    card.append(v, l);
    kpiGrid.appendChild(card);
  }
  body.appendChild(kpiGrid);

  const grid = document.createElement("div");
  grid.className = "analytics-grid";

  // Media Breakdown SVG Donut + Legend Card
  const donutCard = document.createElement("div");
  donutCard.className = "chart-card";
  const dTitle = document.createElement("h3");
  dTitle.textContent = "Media Type Mix";
  donutCard.appendChild(dTitle);
  const circ = 2 * Math.PI * 36;
  const pImg = total ? (imgCnt / total) * circ : 0;
  const pGif = total ? (gifCnt / total) * circ : 0;
  const pVid = total ? (vidCnt / total) * circ : 0;
  const donutRow = document.createElement("div");
  donutRow.style.cssText = "display:flex;align-items:center;gap:16px;";
  donutRow.innerHTML = `
    <svg width="96" height="96" viewBox="0 0 96 96" aria-hidden="true" style="flex:0 0 auto;transform:rotate(-90deg);">
      <circle cx="48" cy="48" r="36" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="12"/>
      <circle cx="48" cy="48" r="36" fill="none" stroke="#6ea8ff" stroke-width="12" stroke-dasharray="${pImg.toFixed(1)} ${circ.toFixed(1)}" stroke-dashoffset="0"/>
      <circle cx="48" cy="48" r="36" fill="none" stroke="#2ee59d" stroke-width="12" stroke-dasharray="${pGif.toFixed(1)} ${circ.toFixed(1)}" stroke-dashoffset="${(-pImg).toFixed(1)}"/>
      <circle cx="48" cy="48" r="36" fill="none" stroke="#ffd085" stroke-width="12" stroke-dasharray="${pVid.toFixed(1)} ${circ.toFixed(1)}" stroke-dashoffset="${(-(pImg + pGif)).toFixed(1)}"/>
    </svg>
    <div style="display:flex;flex-direction:column;gap:6px;font-size:12px;">
      <div><span style="color:#6ea8ff;font-weight:800;">●</span> Photos: <b>${imgCnt.toLocaleString()}</b> (${total ? ((imgCnt / total) * 100).toFixed(1) : 0}%)</div>
      <div><span style="color:#2ee59d;font-weight:800;">●</span> GIFs: <b>${gifCnt.toLocaleString()}</b> (${total ? ((gifCnt / total) * 100).toFixed(1) : 0}%)</div>
      <div><span style="color:#ffd085;font-weight:800;">●</span> Videos: <b>${vidCnt.toLocaleString()}</b> (${total ? ((vidCnt / total) * 100).toFixed(1) : 0}%)</div>
    </div>
  `;
  donutCard.appendChild(donutRow);
  grid.appendChild(donutCard);

  // Format Distribution Card
  const fmtCard = document.createElement("div");
  fmtCard.className = "chart-card";
  const fmtTitle = document.createElement("h3");
  fmtTitle.textContent = "File Formats";
  fmtCard.appendChild(fmtTitle);
  const topExts = [...extCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const maxExt = topExts[0]?.[1] || 1;
  for (const [ext, cnt] of topExts) {
    const row = document.createElement("div");
    row.className = "bar-row";
    const l = document.createElement("span"); l.textContent = `.${ext}`; l.style.fontWeight = "700";
    const tr = document.createElement("div"); tr.className = "bar-track";
    const fl = document.createElement("div"); fl.className = "bar-fill"; fl.style.width = `${Math.max(2, Math.round((cnt / maxExt) * 100))}%`;
    tr.appendChild(fl);
    const r = document.createElement("span"); r.style.textAlign = "right"; r.style.color = "var(--muted)"; r.textContent = cnt.toLocaleString();
    row.append(l, tr, r);
    fmtCard.appendChild(row);
  }
  grid.appendChild(fmtCard);

  // Star Rating Distribution + Media Donut Card
  const rateCard = document.createElement("div");
  rateCard.className = "chart-card";
  const rateTitle = document.createElement("h3");
  rateTitle.textContent = "Star Ratings & Curation";
  rateCard.appendChild(rateTitle);
  const maxStar = Math.max(1, ...starHist.slice(1));
  for (let s = 5; s >= 1; s--) {
    const row = document.createElement("div");
    row.className = "bar-row";
    const l = document.createElement("span"); l.textContent = "★".repeat(s); l.style.color = "#ffd166";
    const tr = document.createElement("div"); tr.className = "bar-track";
    const fl = document.createElement("div"); fl.className = "bar-fill"; fl.style.background = "linear-gradient(90deg, #ffd166, #ff9f43)"; fl.style.width = `${starHist[s] ? Math.max(3, Math.round((starHist[s] / maxStar) * 100)) : 0}%`;
    tr.appendChild(fl);
    const r = document.createElement("span"); r.style.textAlign = "right"; r.style.color = "var(--muted)"; r.textContent = starHist[s].toLocaleString();
    row.append(l, tr, r);
    rateCard.appendChild(row);
  }
  if (hiddenCnt > 0) {
    const hn = document.createElement("div");
    hn.style.cssText = "font-size:11.5px;color:var(--muted);margin-top:4px;";
    hn.textContent = `${hiddenCnt.toLocaleString()} item(s) currently soft-hidden.`;
    rateCard.appendChild(hn);
  }
  grid.appendChild(rateCard);

  // Top Smart Series / Folders (Clickable!)
  const seriesCard = document.createElement("div");
  seriesCard.className = "chart-card";
  seriesCard.style.gridColumn = "1 / -1";
  const sTitle = document.createElement("h3");
  sTitle.textContent = "Top Collections (Click to Open)";
  seriesCard.appendChild(sTitle);
  const topGroups = state.groups
    .filter((g) => !g.isVirtual && g.key !== "__MISC__")
    .sort((a, b) => b.indices.length - a.indices.length)
    .slice(0, 12);

  if (!topGroups.length) {
    const p = document.createElement("p");
    p.style.cssText = "margin:0;font-size:12px;color:var(--muted);";
    p.textContent = "No multi-file series or albums detected yet.";
    seriesCard.appendChild(p);
  } else {
    const chipWrap = document.createElement("div");
    chipWrap.style.cssText = "display:flex;flex-wrap:wrap;gap:7px;";
    for (const g of topGroups) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip";
      b.textContent = `${g.label} (${g.indices.length.toLocaleString()})`;
      b.addEventListener("click", () => {
        analyticsDialog.close();
        state.activeGroupKey = g.key;
        rebuildActiveList(false);
        showScreen("gallery");
      });
      chipWrap.appendChild(b);
    }
    seriesCard.appendChild(chipWrap);
  }
  grid.appendChild(seriesCard);

  body.appendChild(grid);
  analyticsDialog.showModal();
}

$("analyticsBtnTop").addEventListener("click", openAnalyticsDialog);

// ============================================================
// TOP-1% ENJOYMENT PACK: LIVING WALL, FLOW TRIAGE, VISUAL TWINS & SERENDIPITY
// ============================================================

// Subtle Zero-Asset Web Audio Synthesized Tactile Sounds
let audioCtx = null;
let soundFxOn = false;
function playTactileTone(freq = 520, dur = 0.055, type = "sine", vol = 0.06) {
  if (!soundFxOn) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!audioCtx) audioCtx = new AC();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
    gain.gain.setValueAtTime(vol, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + dur);
  } catch {}
}

// ---------- 1. Serendipity Discovery Strip (Gallery) ----------
function renderSerendipityStrip() {
  const strip = $("serendipityStrip");
  if (!state.items.length) { strip.classList.add("hidden"); return; }
  strip.classList.remove("hidden");
  strip.replaceChildren();

  const alive = state.items.filter((x) => !x.deleted && !getCur(x.relPath).hidden);
  const favs = alive.filter((x) => favorites.has(x.relPath) || getCur(x.relPath).rating >= 4);
  const motions = alive.filter((x) => x.type === "video" || x.type === "gif");
  const unrated = alive.filter((x) => getCur(x.relPath).rating === 0 && !favorites.has(x.relPath));
  const richSeries = state.groups.filter((g) => !g.isVirtual && g.key !== "__MISC__" && g.indices.length >= 6);
  const spotlightGroup = richSeries.length ? richSeries[Math.floor(Math.random() * Math.min(richSeries.length, 20))] : null;

  const pickThumb = (arr) => {
    const imgs = arr.filter((x) => x && x.type !== "video");
    return imgs.length ? imgs[Math.floor(Math.random() * imgs.length)] : null;
  };

  const cards = [
    {
      title: "🧱 Living Wall",
      sub: "6-pane breathing mosaic",
      thumb: pickThumb(alive),
      run: () => openLivingWall()
    },
    {
      title: "⚡ Flow Triage",
      sub: `${unrated.length.toLocaleString()} unrated to swipe`,
      thumb: pickThumb(unrated.length ? unrated : alive),
      run: () => openFlowTriage()
    },
    {
      title: "✨ Hidden Gems",
      sub: "Fresh shuffled discovery",
      thumb: pickThumb(alive),
      run: () => {
        state.activeGroupKey = "__ALL__";
        state.activeFilter = "all";
        state.sortMode = "shuffle";
        sortSelect.value = "shuffle";
        rebuildActiveList(false);
        ping("Shuffled Hidden Gems ✨");
      }
    },
    {
      title: "♥ Crown Jewels",
      sub: favs.length ? `${favs.length.toLocaleString()} favorites & 4–5★` : "Heart gems to build showcase",
      thumb: pickThumb(favs.length ? favs : alive),
      run: () => {
        state.activeGroupKey = "__ALL__";
        state.activeFilter = favs.length ? "fav" : "all";
        document.querySelectorAll("#filterChips .chip").forEach((c) => c.classList.toggle("active", c.dataset.filter === state.activeFilter));
        rebuildActiveList(false);
      }
    }
  ];

  if (motions.length) {
    cards.push({
      title: "🎬 Motion Reel",
      sub: `${motions.length.toLocaleString()} videos & GIFs`,
      thumb: pickThumb(motions),
      run: () => {
        state.activeGroupKey = "__ALL__";
        state.activeFilter = alive.some((x) => x.type === "video") ? "video" : "gif";
        document.querySelectorAll("#filterChips .chip").forEach((c) => c.classList.toggle("active", c.dataset.filter === state.activeFilter));
        rebuildActiveList(false);
      }
    });
  }

  if (spotlightGroup) {
    const sItems = spotlightGroup.indices.map((i) => state.items[i]).filter(Boolean);
    cards.push({
      title: `🔥 ${spotlightGroup.label}`,
      sub: `Series Spotlight • ${spotlightGroup.indices.length.toLocaleString()} items`,
      thumb: pickThumb(sItems),
      run: () => {
        state.activeGroupKey = spotlightGroup.key;
        state.activeFilter = "all";
        document.querySelectorAll("#filterChips .chip").forEach((c) => c.classList.toggle("active", c.dataset.filter === "all"));
        rebuildActiveList(false);
        ping(`Spotlight: ${spotlightGroup.label}`);
      }
    });
  }

  const frag = document.createDocumentFragment();
  for (const c of cards) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mood-card";
    const bg = document.createElement("div");
    bg.className = "mood-card-bg";
    btn.appendChild(bg);
    if (c.thumb) {
      getItemUrl(c.thumb).then((u) => { if (u && bg.isConnected) bg.style.backgroundImage = `url("${u}")`; });
    }
    const content = document.createElement("div");
    content.className = "mood-card-content";
    const t = document.createElement("div"); t.className = "mood-card-title"; t.textContent = c.title;
    const s = document.createElement("div"); s.className = "mood-card-sub"; s.textContent = c.sub;
    content.append(t, s);
    btn.appendChild(content);
    btn.addEventListener("click", c.run);
    frag.appendChild(btn);
  }
  strip.appendChild(frag);
}

// ---------- 2. Living Wall (Multi-Pane Breathing Mosaic) ----------
const wallState = {
  open: false,
  layout: "6", // 4 | 6 | 9 | hero
  source: "active", // active | fav | video
  tempo: 2600,
  timer: null,
  cinema: false,
  panes: [] // { el, layerA, layerB, activeLayer, locked, itemId, capEl, favBtn, lockBtn }
};

function getWallPool() {
  let ids = state.activeList.slice();
  if (wallState.source === "fav") {
    ids = state.items.filter((x) => !x.deleted && !getCur(x.relPath).hidden && favorites.has(x.relPath)).map((x) => x.id);
  } else if (wallState.source === "video") {
    ids = state.items.filter((x) => !x.deleted && !getCur(x.relPath).hidden && x.type === "video").map((x) => x.id);
  }
  if (!ids.length) ids = state.activeList.slice();
  return ids;
}

function pickNextWallItemId(excludeSet) {
  const pool = getWallPool();
  if (!pool.length) return -1;
  for (let tries = 0; tries < 24; tries++) {
    const id = pool[Math.floor(Math.random() * pool.length)];
    if (!excludeSet.has(id)) return id;
  }
  return pool[Math.floor(Math.random() * pool.length)];
}

async function populateWallPane(pane, itemId) {
  const it = state.items[itemId];
  if (!it || !wallState.open) return;
  pane.itemId = itemId;
  pane.capEl.textContent = it.name;
  const isFav = favorites.has(it.relPath);
  pane.favBtn.classList.toggle("heart-on", isFav);

  const url = await getItemUrl(it);
  if (!url || !wallState.open || pane.itemId !== itemId) return;

  const nextLayer = pane.activeLayer === "a" ? pane.layerB : pane.layerA;
  const prevLayer = pane.activeLayer === "a" ? pane.layerA : pane.layerB;
  nextLayer.replaceChildren();

  if (it.type === "video") {
    const v = document.createElement("video");
    v.src = url;
    v.muted = true;
    v.loop = true;
    v.playsInline = true;
    v.autoplay = true;
    nextLayer.appendChild(v);
    v.play().catch(() => {});
  } else {
    const img = document.createElement("img");
    img.src = url;
    img.alt = it.name;
    img.decoding = "async";
    nextLayer.appendChild(img);
  }

  requestAnimationFrame(() => {
    nextLayer.classList.add("vis");
    prevLayer.classList.remove("vis");
    pane.activeLayer = pane.activeLayer === "a" ? "b" : "a";
    setTimeout(() => {
      const oldVid = prevLayer.querySelector("video");
      if (oldVid) oldVid.pause();
    }, 900);
  });
}

function buildWallGrid() {
  const grid = $("wallGrid");
  grid.replaceChildren();
  grid.className = `wall-grid layout-${wallState.layout}`;
  const count = wallState.layout === "4" ? 4 : wallState.layout === "9" ? 9 : wallState.layout === "hero" ? 5 : 6;
  wallState.panes = [];

  const used = new Set();
  for (let i = 0; i < count; i++) {
    const el = document.createElement("div");
    el.className = "wall-pane";
    const layerA = document.createElement("div"); layerA.className = "wall-layer";
    const layerB = document.createElement("div"); layerB.className = "wall-layer";
    const capEl = document.createElement("div"); capEl.className = "wall-pane-cap";

    const tools = document.createElement("div");
    tools.className = "wall-pane-tools";
    const lockBtn = document.createElement("button");
    lockBtn.type = "button"; lockBtn.className = "btn icon sm"; lockBtn.title = "Pin / Lock pane"; lockBtn.textContent = "📌";
    const favBtn = document.createElement("button");
    favBtn.type = "button"; favBtn.className = "btn icon sm"; favBtn.title = "Favorite"; favBtn.textContent = "♥";
    const swapBtn = document.createElement("button");
    swapBtn.type = "button"; swapBtn.className = "btn icon sm"; swapBtn.title = "Swap tile"; swapBtn.textContent = "↻";
    const expBtn = document.createElement("button");
    expBtn.type = "button"; expBtn.className = "btn icon sm"; expBtn.title = "Open in Immersive Viewer"; expBtn.textContent = "⤢";
    tools.append(lockBtn, favBtn, swapBtn, expBtn);

    el.append(layerA, layerB, capEl, tools);
    grid.appendChild(el);

    const pane = { el, layerA, layerB, activeLayer: "b", locked: false, itemId: -1, capEl, favBtn, lockBtn };
    wallState.panes.push(pane);

    lockBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      pane.locked = !pane.locked;
      el.classList.toggle("locked", pane.locked);
      lockBtn.classList.toggle("active", pane.locked);
      playTactileTone(pane.locked ? 680 : 440, 0.05);
    });
    favBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const it = state.items[pane.itemId];
      if (!it) return;
      toggleFavorite(it);
      favBtn.classList.toggle("heart-on", favorites.has(it.relPath));
      playTactileTone(740, 0.06);
    });
    swapBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const curUsed = new Set(wallState.panes.map((p) => p.itemId));
      const nextId = pickNextWallItemId(curUsed);
      if (nextId >= 0) populateWallPane(pane, nextId);
    });
    expBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const targetId = pane.itemId;
      closeLivingWall();
      let li = state.activeList.indexOf(targetId);
      if (li < 0) {
        state.activeGroupKey = "__ALL__";
        state.activeFilter = "all";
        rebuildActiveList(false);
        li = state.activeList.indexOf(targetId);
      }
      if (li >= 0) {
        state.idx = li;
        showScreen("viewer");
        renderViewer();
      }
    });

    el.addEventListener("dblclick", (e) => {
      if (e.target.closest("button")) return;
      expBtn.click();
    });

    const id = pickNextWallItemId(used);
    if (id >= 0) { used.add(id); populateWallPane(pane, id); }
  }
}

let wallCursor = 0;
function restartWallTimer() {
  clearInterval(wallState.timer);
  wallState.timer = null;
  if (!wallState.open || wallState.tempo <= 0) return;
  wallState.timer = setInterval(() => {
    if (!wallState.open || document.hidden) return;
    const unlocked = wallState.panes.filter((p) => !p.locked);
    if (!unlocked.length) return;
    const pane = unlocked[wallCursor % unlocked.length];
    wallCursor++;
    const used = new Set(wallState.panes.map((p) => p.itemId));
    const nextId = pickNextWallItemId(used);
    if (nextId >= 0) populateWallPane(pane, nextId);
  }, wallState.tempo);
}

function openLivingWall() {
  if (!state.items.length) { ping("Open a folder first"); return; }
  stopSlideshow();
  pauseActiveVideo();
  wallState.open = true;
  $("livingWall").classList.add("show");
  syncAppRootInert();
  buildWallGrid();
  restartWallTimer();
  ping("Living Wall active — hover any tile to Pin, ♥, Swap, or Expand");
}

function closeLivingWall() {
  wallState.open = false;
  clearInterval(wallState.timer);
  wallState.timer = null;
  $("livingWall").querySelectorAll("video").forEach((v) => v.pause());
  $("livingWall").classList.remove("show");
  syncAppRootInert();
}

$("wallBtnTop").addEventListener("click", openLivingWall);
$("wallExitBtn").addEventListener("click", closeLivingWall);
$("wallShuffleBtn").addEventListener("click", () => {
  const used = new Set(wallState.panes.filter((p) => p.locked).map((p) => p.itemId));
  for (const p of wallState.panes) {
    if (p.locked) continue;
    const id = pickNextWallItemId(used);
    if (id >= 0) { used.add(id); populateWallPane(p, id); }
  }
});
$("wallCinemaBtn").addEventListener("click", () => {
  wallState.cinema = !wallState.cinema;
  $("livingWall").classList.toggle("wall-cinema", wallState.cinema);
  $("wallCinemaBtn").classList.toggle("active", wallState.cinema);
});
$("wallSourceSelect").addEventListener("change", (e) => {
  wallState.source = e.target.value;
  buildWallGrid();
});
$("wallTempoSelect").addEventListener("change", (e) => {
  wallState.tempo = Number(e.target.value);
  restartWallTimer();
});
$("wallDock").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-wlayout]");
  if (!btn) return;
  wallState.layout = btn.dataset.wlayout;
  $("wallDock").querySelectorAll("[data-wlayout]").forEach((b) => b.classList.toggle("active", b === btn));
  buildWallGrid();
});

// ---------- 3. Flow Triage Physics Card-Stack (G) ----------
const triage = {
  open: false,
  queue: [], // item IDs
  pos: 0,
  history: [], // { itemId, prevFav, prevRating, prevHidden, action }
  stats: { done: 0, fav: 0, star: 0, hide: 0 },
  order: "unrated",
  busy: false
};

const triageFront = $("triageFront");
const triageStamp = $("triageStamp");

function buildTriageQueue() {
  let ids = state.activeList.filter((id) => {
    const it = state.items[id];
    return it && !it.deleted && !getCur(it.relPath).hidden;
  });
  if (triage.order === "unrated") {
    const un = ids.filter((id) => {
      const it = state.items[id];
      return getCur(it.relPath).rating === 0 && !favorites.has(it.relPath);
    });
    if (un.length) ids = un;
  }
  if (triage.order === "shuffle" || triage.order === "unrated") {
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
  }
  triage.queue = ids;
  triage.pos = 0;
}

function updateTriageStatsUI() {
  const s = triage.stats;
  const rem = Math.max(0, triage.queue.length - triage.pos);
  $("triageStats").innerHTML = `<span><b>${s.done}</b> triaged</span><span>♥ <b>${s.fav}</b></span><span>★5 <b>${s.star}</b></span><span>✕ <b>${s.hide}</b></span><span>(${rem.toLocaleString()} left)</span>`;
}

async function fillTriageCardMedia(container, itemId, autoplay = false) {
  container.replaceChildren();
  const it = state.items[itemId];
  if (!it) return;
  const url = await getItemUrl(it);
  if (!url || !triage.open) return;
  if (it.type === "video") {
    const v = document.createElement("video");
    v.src = url; v.muted = true; v.loop = true; v.playsInline = true;
    container.appendChild(v);
    if (autoplay) v.play().catch(() => {});
  } else {
    const img = document.createElement("img");
    img.src = url; img.alt = it.name; img.decoding = "async";
    container.appendChild(img);
  }
}

async function renderTriageStack() {
  updateTriageStatsUI();
  triageFront.style.transition = "none";
  triageFront.style.transform = "translate3d(0,0,0) rotate(0deg)";
  triageFront.style.opacity = "1";
  triageStamp.style.opacity = "0";

  if (triage.pos >= triage.queue.length) {
    $("triageFrontMedia").innerHTML = '<div style="text-align:center;padding:24px;color:var(--muted);"><h3>🎉 Queue Complete!</h3><p>All items in this Flow Triage session have been reviewed.</p></div>';
    $("triageName").textContent = "All done";
    $("triageSub").textContent = "Switch order or click Done";
    $("triageBack1").replaceChildren();
    $("triageBack2").replaceChildren();
    return;
  }

  const id0 = triage.queue[triage.pos];
  const id1 = triage.queue[triage.pos + 1];
  const id2 = triage.queue[triage.pos + 2];
  const it0 = state.items[id0];
  $("triageName").textContent = it0.name;
  const cur = getCur(it0.relPath);
  $("triageSub").textContent = `${triage.pos + 1} / ${triage.queue.length.toLocaleString()} • ${it0.type.toUpperCase()}${cur.rating ? " • ★" + cur.rating : ""}${favorites.has(it0.relPath) ? " • ♥" : ""}`;

  fillTriageCardMedia($("triageFrontMedia"), id0, true);
  if (id1 != null) fillTriageCardMedia($("triageBack1"), id1, false); else $("triageBack1").replaceChildren();
  if (id2 != null) fillTriageCardMedia($("triageBack2"), id2, false); else $("triageBack2").replaceChildren();
  // Pre-warm next 2 upcoming cards for zero-latency rapid flicking
  for (let ahead = 3; ahead <= 4; ahead++) {
    const nid = triage.queue[triage.pos + ahead];
    if (nid != null && state.items[nid]) getItemUrl(state.items[nid]);
  }
}

async function commitTriageAction(action) {
  if (triage.busy || triage.pos >= triage.queue.length) return;
  triage.busy = true;
  const itemId = triage.queue[triage.pos];
  const it = state.items[itemId];
  const prevFav = favorites.has(it.relPath);
  const prevCur = { ...getCur(it.relPath) };

  let tx = 0, ty = 0, rot = 0, stampText = "", stampColor = "#fff";
  if (action === "fav") {
    tx = 520; rot = 22; stampText = "♥ FAVORITE"; stampColor = "#ff4d79";
    favorites.add(it.relPath); saveFavs();
    triage.stats.fav++;
    playTactileTone(660, 0.07, "sine", 0.07);
  } else if (action === "star") {
    ty = -520; rot = 4; stampText = "★★★★★ 5-STAR"; stampColor = "#ffd166";
    favorites.add(it.relPath); saveFavs();
    await putCur({ ...prevCur, rating: 5 });
    triage.stats.star++;
    playTactileTone(880, 0.09, "triangle", 0.07);
  } else if (action === "hide") {
    ty = 520; rot = -8; stampText = "ARCHIVED"; stampColor = "#ff8a65";
    await putCur({ ...prevCur, hidden: true });
    triage.stats.hide++;
    playTactileTone(240, 0.07, "sine", 0.06);
  } else {
    tx = -520; rot = -18; stampText = "SKIP"; stampColor = "#94a3b8";
    playTactileTone(420, 0.04, "sine", 0.04);
  }

  triage.stats.done++;
  triage.history.push({ itemId, prevFav, prevCur, action });

  triageStamp.textContent = stampText;
  triageStamp.style.color = stampColor;
  triageStamp.style.opacity = "1";
  triageFront.style.transition = "transform 0.24s var(--ease-out), opacity 0.22s ease";
  triageFront.style.transform = `translate3d(${tx}px, ${ty}px, 0) rotate(${rot}deg)`;
  triageFront.style.opacity = "0";

  setTimeout(() => {
    triage.pos++;
    triage.busy = false;
    renderTriageStack();
  }, 220);
}

async function undoTriageAction() {
  if (triage.busy || !triage.history.length) { ping("Nothing to undo"); return; }
  const last = triage.history.pop();
  const it = state.items[last.itemId];
  if (it) {
    if (last.prevFav) favorites.add(it.relPath);
    else favorites.delete(it.relPath);
    saveFavs();
    await putCur(last.prevCur);
  }
  triage.stats.done = Math.max(0, triage.stats.done - 1);
  if (last.action === "fav") triage.stats.fav = Math.max(0, triage.stats.fav - 1);
  if (last.action === "star") triage.stats.star = Math.max(0, triage.stats.star - 1);
  if (last.action === "hide") triage.stats.hide = Math.max(0, triage.stats.hide - 1);
  triage.pos = Math.max(0, triage.pos - 1);
  playTactileTone(500, 0.05);
  renderTriageStack();
  ping("Undid last swipe ↶");
}

// Triage pointer physics drag
let tDrag = null;
triageFront.addEventListener("pointerdown", (e) => {
  if (!triage.open || triage.busy || triage.pos >= triage.queue.length) return;
  triageFront.setPointerCapture(e.pointerId);
  triageFront.classList.add("grabbing");
  triageFront.style.transition = "none";
  tDrag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, dx: 0, dy: 0, t0: performance.now() };
});
triageFront.addEventListener("pointermove", (e) => {
  if (!tDrag || e.pointerId !== tDrag.id) return;
  tDrag.dx = e.clientX - tDrag.sx;
  tDrag.dy = e.clientY - tDrag.sy;
  const rot = clamp(tDrag.dx * 0.055, -24, 24);
  triageFront.style.transform = `translate3d(${tDrag.dx}px, ${tDrag.dy}px, 0) rotate(${rot}deg)`;

  const ax = Math.abs(tDrag.dx), ay = Math.abs(tDrag.dy);
  const strength = clamp(Math.max(ax, ay) / 95, 0, 1);
  if (strength > 0.25) {
    if (ax >= ay) {
      triageStamp.textContent = tDrag.dx > 0 ? "♥ FAVORITE" : "SKIP";
      triageStamp.style.color = tDrag.dx > 0 ? "#ff4d79" : "#94a3b8";
    } else {
      triageStamp.textContent = tDrag.dy < 0 ? "★★★★★ 5-STAR" : "ARCHIVE";
      triageStamp.style.color = tDrag.dy < 0 ? "#ffd166" : "#ff8a65";
    }
    triageStamp.style.opacity = String(strength);
  } else {
    triageStamp.style.opacity = "0";
  }
});
function releaseTriageDrag(e) {
  if (!tDrag || e.pointerId !== tDrag.id) return;
  const { dx, dy, t0 } = tDrag;
  tDrag = null;
  triageFront.classList.remove("grabbing");
  const dt = Math.max(16, performance.now() - t0);
  const speed = Math.hypot(dx, dy) / dt;
  const ax = Math.abs(dx), ay = Math.abs(dy);

  if (Math.max(ax, ay) > 95 || speed > 0.65) {
    if (ax >= ay) commitTriageAction(dx > 0 ? "fav" : "skip");
    else commitTriageAction(dy < 0 ? "star" : "hide");
  } else {
    triageFront.style.transition = "transform 0.26s var(--ease-out)";
    triageFront.style.transform = "translate3d(0,0,0) rotate(0deg)";
    triageStamp.style.opacity = "0";
  }
}
triageFront.addEventListener("pointerup", releaseTriageDrag);
triageFront.addEventListener("pointercancel", releaseTriageDrag);

function openFlowTriage() {
  if (!state.items.length) { ping("Open a folder first"); return; }
  stopSlideshow();
  pauseActiveVideo();
  triage.open = true;
  triage.history = [];
  triage.stats = { done: 0, fav: 0, star: 0, hide: 0 };
  buildTriageQueue();
  $("triageOverlay").classList.add("show");
  syncAppRootInert();
  renderTriageStack();
}

function closeFlowTriage() {
  triage.open = false;
  $("triageOverlay").querySelectorAll("video").forEach((v) => v.pause());
  $("triageOverlay").classList.remove("show");
  syncAppRootInert();
  rebuildActiveList(true);
  renderSerendipityStrip();
}

$("triageBtnTop").addEventListener("click", openFlowTriage);
$("triageExitBtn").addEventListener("click", closeFlowTriage);
$("triageFavBtn").addEventListener("click", () => commitTriageAction("fav"));
$("triageStarBtn").addEventListener("click", () => commitTriageAction("star"));
$("triageSkipBtn").addEventListener("click", () => commitTriageAction("skip"));
$("triageHideBtn").addEventListener("click", () => commitTriageAction("hide"));
$("triageUndoBtn").addEventListener("click", undoTriageAction);
$("triageOpenBtn").addEventListener("click", () => {
  const id = triage.queue[triage.pos];
  if (id == null) return;
  closeFlowTriage();
  const li = state.activeList.indexOf(id);
  if (li >= 0) { state.idx = li; showScreen("viewer"); renderViewer(); }
});
$("triageOrderSelect").addEventListener("change", (e) => {
  triage.order = e.target.value;
  buildTriageQueue();
  renderTriageStack();
});
$("triageSoundBtn").addEventListener("click", () => {
  soundFxOn = !soundFxOn;
  $("triageSoundBtn").textContent = soundFxOn ? "🔊 Sound On" : "🔇 Sound Off";
  $("triageSoundBtn").classList.toggle("active", soundFxOn);
  if (soundFxOn) playTactileTone(620, 0.06);
});

// ---------- 4. Visual Twin Radar (E in Viewer) ----------
async function microIndexForTwinsIfSparse(targetItem) {
  if (metaMap.size >= 45) return;
  $("twinsSub").textContent = "Warming up visual index…";
  const candidates = [];
  // Sample nearby items + random sample across activeList (up to 100)
  const n = state.activeList.length;
  for (let off = -25; off <= 25; off++) {
    const it = state.items[state.activeList[(state.idx + off + n) % n]];
    if (it && !it.deleted && it.type !== "video" && it.id !== targetItem.id && !metaMap.has(it.relPath)) {
      candidates.push(it);
    }
  }
  for (let k = 0; k < 60 && candidates.length < 90; k++) {
    const it = state.items[state.activeList[Math.floor(Math.random() * n)]];
    if (it && !it.deleted && it.type !== "video" && it.id !== targetItem.id && !metaMap.has(it.relPath) && !candidates.includes(it)) {
      candidates.push(it);
    }
  }
  const fresh = [];
  for (let i = 0; i < candidates.length; i += 4) {
    const res = await Promise.all(candidates.slice(i, i + 4).map((c) => hashOneImageItem(c)));
    for (const r of res) if (r && r.fresh) fresh.push(r.fresh);
  }
  if (fresh.length) await putMetaBatch(fresh);
}

async function refreshVisualTwins() {
  const it = currentItem();
  const strip = $("twinsStrip");
  if (!it || it.type === "video") {
    twinsRail.open = false;
    return;
  }
  $("twinsTitle").textContent = `✨ Visual Twins for "${it.name}"`;
  strip.replaceChildren();

  if (!metaMap.has(it.relPath)) {
    const img = mediaWrap.querySelector("img");
    if (img && img.naturalWidth) analyzeImageColorsAndHash(it, img);
  }
  await microIndexForTwinsIfSparse(it);

  const mmA = metaMap.get(it.relPath);
  const curA = getCur(it.relPath);
  const scored = [];

  for (let i = 0; i < state.activeList.length; i++) {
    const cand = state.items[state.activeList[i]];
    if (!cand || cand.deleted || cand.id === it.id || cand.type === "video") continue;
    const mmB = metaMap.get(cand.relPath);

    let score = 0;
    let weight = 0;
    if (mmA?.dHash && mmB?.dHash) {
      const d = hamming64(mmA.dHash, mmB.dHash);
      score += clamp(1 - d / 26, 0, 1) * 0.55;
      weight += 0.55;
    }
    if (mmA?.palette?.length && mmB?.palette?.length) {
      score += paletteHarmonyScore(mmA.palette, mmB.palette) * 0.30;
      weight += 0.30;
    }
    let affinity = 0;
    if (it.seriesKey && cand.seriesKey && it.seriesKey.toLowerCase() === cand.seriesKey.toLowerCase()) affinity += 0.85;
    else if (it.folderKey && cand.folderKey && it.folderKey === cand.folderKey && state.hasSubfolders) affinity += 0.4;
    const curB = getCur(cand.relPath);
    if (curA.tags.length && curB.tags.some((t) => curA.tags.includes(t))) affinity = Math.min(1, affinity + 0.5);
    if (affinity > 0) {
      score += affinity * 0.15;
      weight += 0.15;
    }
    if (weight > 0) {
      const norm = score / Math.max(0.55, weight);
      if (norm > 0.24) scored.push({ cand, listIdx: i, pct: Math.min(99, Math.round(norm * 100)) });
    }
  }

  scored.sort((a, b) => b.pct - a.pct);
  const top = scored.slice(0, 18);
  $("twinsSub").textContent = `${top.length} matches from ${metaMap.size.toLocaleString()} indexed`;

  if (!top.length) {
    const p = document.createElement("div");
    p.style.cssText = "padding:14px;font-size:12px;color:var(--muted);";
    p.textContent = "No close visual matches found yet — scan more images in Duplicates/Color index to expand radar!";
    strip.appendChild(p);
    return;
  }

  const frag = document.createDocumentFragment();
  for (const m of top) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "twin-card";
    btn.title = `${m.cand.name} (${m.pct}% visual match)`;
    const img = document.createElement("img");
    img.alt = m.cand.name;
    img.decoding = "async";
    getItemUrl(m.cand).then((u) => { if (u && img.isConnected) img.src = u; });
    const sc = document.createElement("span");
    sc.className = "twin-score";
    sc.textContent = `${m.pct}%`;
    btn.append(img, sc);
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      state.idx = m.listIdx;
      renderViewer();
    });
    frag.appendChild(btn);
  }
  strip.appendChild(frag);
}

function toggleVisualTwins() {
  const next = !twinsRail.open;
  twinsRail.open = next;
  if (next) refreshVisualTwins();
}
$("twinsBtn").addEventListener("click", toggleVisualTwins);
$("closeTwinsBtn").addEventListener("click", () => { twinsRail.open = false; });

// ============================================================
// GOOGLE DRIVE CLOUD CONNECT ENGINE (1 TB STORAGE + DATA-SAVER + SYNC)
// ============================================================

const driveDialog = $("driveDialog");
const driveState = {
  accessToken: null,
  tokenExpiry: 0,
  writeScope: true,
  tokenClient: null,
  gisLoaded: false,
  browseStack: [{ id: "root", name: "My Drive" }],
  activeFolderId: null,
  activeFolderName: "",
  curationFileId: null
};

function loadGisScript() {
  if (driveState.gisLoaded && window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.defer = true;
    s.onload = () => { driveState.gisLoaded = true; resolve(); };
    s.onerror = () => reject(new Error("Could not load Google Sign-In script (check internet connection)"));
    document.head.appendChild(s);
  });
}

function requestDriveToken(promptMode = "consent") {
  return new Promise(async (resolve, reject) => {
    const clientId = $("driveClientIdInput").value.trim();
    if (!clientId || !clientId.includes(".apps.googleusercontent.com")) {
      reject(new Error("Enter a valid Google OAuth Client ID first"));
      return;
    }
    try { localStorage.setItem(DRIVE_CLIENT_KEY, clientId); } catch {}
    driveState.writeScope = $("driveWriteScopeChk").checked;
    const scope = driveState.writeScope
      ? "https://www.googleapis.com/auth/drive"
      : "https://www.googleapis.com/auth/drive.readonly";

    try {
      await loadGisScript();
      driveState.tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope,
        callback: (resp) => {
          if (resp.error || !resp.access_token) {
            reject(new Error(resp.error_description || resp.error || "Sign-in cancelled"));
            return;
          }
          driveState.accessToken = resp.access_token;
          driveState.tokenExpiry = Date.now() + ((Number(resp.expires_in) || 3500) - 90) * 1000;
          resolve(resp.access_token);
        }
      });
      driveState.tokenClient.requestAccessToken({ prompt: promptMode });
    } catch (err) {
      reject(err);
    }
  });
}

async function ensureDriveToken() {
  if (driveState.accessToken && Date.now() < driveState.tokenExpiry) {
    return driveState.accessToken;
  }
  return requestDriveToken("");
}

async function driveFetch(url, init = {}, retried = false) {
  const tok = await ensureDriveToken();
  const headers = new Headers(init.headers || {});
  headers.set("Authorization", `Bearer ${tok}`);
  const resp = await fetch(url, { ...init, headers });
  if (resp.status === 401 && !retried) {
    driveState.accessToken = null;
    await requestDriveToken("");
    return driveFetch(url, init, true);
  }
  return resp;
}

async function fetchDriveMediaBlob(item) {
  if (!item || !item.driveId) return null;
  try {
    const resp = await driveFetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(item.driveId)}?alt=media`);
    if (!resp.ok) return null;
    return await resp.blob();
  } catch {
    return null;
  }
}

async function upgradeCurrentDriveImageToFullRes(it) {
  if (!it || it._hdUpgrading) return;
  it._hdUpgrading = true;
  try {
    const fullUrl = await getItemUrl(it, { fullRes: true });
    if (!fullUrl || currentItem()?.id !== it.id) return;
    const img = mediaWrap.querySelector("img");
    if (!img) return;
    const preload = new Image();
    preload.onload = () => {
      if (currentItem()?.id !== it.id) return;
      const prevScale = state.scale;
      const prevBaseW = state.baseW || img.naturalWidth || 1;
      img.src = fullUrl;
      state.naturalW = preload.naturalWidth || state.naturalW;
      state.naturalH = preload.naturalHeight || state.naturalH;
      state.baseW = state.naturalW;
      state.baseH = state.naturalH;
      it.w = state.naturalW;
      it.h = state.naturalH;
      // Preserve exact visual screen size across preview -> full-res swap!
      const ratio = prevBaseW / (state.baseW || 1);
      computeFitAndFill();
      state.scale = prevScale * ratio;
      applyTransform();
      ping(`HD Original loaded (${state.naturalW}×${state.naturalH})`);
    };
    preload.src = fullUrl;
  } finally {
    it._hdUpgrading = false;
  }
}

function updateDriveConnectedUI(connected) {
  $("driveAuthBadge").style.display = connected ? "inline-flex" : "none";
  $("driveSignOutBtn").style.display = connected ? "inline-flex" : "none";
  $("driveBrowserSection").style.display = connected ? "flex" : "none";
  $("driveSignInBtn").textContent = connected ? "Switch Account" : "Sign in with Google";

  const hasLast = (() => { try { return !!localStorage.getItem(DRIVE_LAST_KEY); } catch { return false; } })();
  $("driveQuickLastBtn").style.display = connected && hasLast ? "inline-flex" : "none";

  const showSync = connected && !!driveState.activeFolderId && driveState.writeScope;
  $("driveSyncTopBtn").style.display = showSync ? "inline-flex" : "none";
  $("driveSyncNowBtn").style.display = showSync ? "inline-flex" : "none";
  $("driveRefreshFolderBtn").style.display = connected && !!driveState.activeFolderId ? "inline-flex" : "none";
}

async function loadDriveSubfolders() {
  const cur = driveState.browseStack[driveState.browseStack.length - 1];
  $("driveCrumb").textContent = driveState.browseStack.map((x) => x.name).join(" / ");
  $("driveUpBtn").disabled = driveState.browseStack.length <= 1;
  $("driveOpenCurrentBtn").textContent = `Open "${cur.name}"`;

  const list = $("driveFolderList");
  list.innerHTML = '<div style="padding:14px;text-align:center;font-size:12px;color:var(--muted);">Loading folders…</div>';

  try {
    const q = encodeURIComponent(`'${cur.id}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`);
    const url = `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=100&orderBy=name_natural&fields=files(id,name)`;
    const resp = await driveFetch(url);
    if (!resp.ok) throw new Error(`Drive API ${resp.status}`);
    const data = await resp.json();
    const folders = data.files || [];

    list.replaceChildren();
    if (!folders.length) {
      list.innerHTML = '<div style="padding:14px;text-align:center;font-size:12px;color:var(--muted);">No subfolders here — click "Open This Folder" above to load its media.</div>';
      return;
    }

    const frag = document.createDocumentFragment();
    for (const f of folders) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "drive-folder-row";
      const left = document.createElement("span");
      left.style.fontWeight = "700";
      left.style.fontSize = "13px";
      left.textContent = `📁 ${f.name}`;
      const right = document.createElement("span");
      right.style.fontSize = "11.5px";
      right.style.color = "var(--muted)";
      right.textContent = "Browse ›";
      row.append(left, right);
      row.addEventListener("click", () => {
        driveState.browseStack.push({ id: f.id, name: f.name });
        loadDriveSubfolders();
      });
      frag.appendChild(row);
    }
    list.appendChild(frag);
  } catch (err) {
    const errDiv = document.createElement("div"); errDiv.style.cssText = "padding:14px;text-align:center;font-size:12px;color:var(--danger);"; errDiv.textContent = err?.message || "Failed to list Drive folders"; list.replaceChildren(errDiv);
  }
}

async function saveDriveManifestCache(folderId, folderName, records) {
  try {
    const db = await openHandleDB();
    const tx = db.transaction(IDB_SESSIONS, "readwrite");
    tx.objectStore(IDB_SESSIONS).put({
      folder: `driveCache:${folderId}`,
      folderId,
      folderName,
      records,
      savedAt: Date.now()
    });
    db.close();
  } catch {}
}

async function loadDriveManifestCache(folderId) {
  try {
    const db = await openHandleDB();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_SESSIONS, "readonly");
      const req = tx.objectStore(IDB_SESSIONS).get(`driveCache:${folderId}`);
      req.onsuccess = () => { db.close(); resolve(req.result || null); };
      req.onerror = () => { db.close(); resolve(null); };
    });
  } catch {
    return null;
  }
}

async function pullDriveCuration(folderId) {
  try {
    const q = encodeURIComponent(`'${folderId}' in parents and name = '${DRIVE_CURATION_FILE}' and trashed = false`);
    const resp = await driveFetch(`https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=1&fields=files(id,name)`);
    if (!resp.ok) return;
    const data = await resp.json();
    const file = data.files?.[0];
    if (!file) { driveState.curationFileId = null; return; }
    driveState.curationFileId = file.id;

    const dl = await driveFetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`);
    if (!dl.ok) return;
    const parsed = await dl.json();
    let merged = 0;
    if (Array.isArray(parsed.favorites)) {
      for (const p of parsed.favorites) {
        if (typeof p === "string") favorites.add(p);
      }
      saveFavs();
    }
    if (Array.isArray(parsed.curation)) {
      const batch = [];
      for (const rec of parsed.curation) {
        if (!rec || typeof rec.path !== "string") continue;
        const existing = getCur(rec.path);
        batch.push({
          path: rec.path,
          rating: Math.max(rec.rating || 0, existing.rating || 0),
          tags: [...new Set([...existing.tags, ...(rec.tags || [])])],
          albums: [...new Set([...existing.albums, ...(rec.albums || [])])],
          note: rec.note || existing.note,
          hidden: typeof rec.hidden === "boolean" ? rec.hidden : existing.hidden
        });
        merged++;
      }
      await putCurBatch(batch);
    }
    if (merged > 0 || (parsed.favorites && parsed.favorites.length)) {
      buildGroups();
      rebuildActiveList(true);
      ping(`Synced cloud curation from Drive (${merged} records)`);
    }
  } catch {}
}

async function pushDriveCuration() {
  if (!driveState.accessToken || !driveState.activeFolderId || !driveState.writeScope) {
    ping("Connect Google Drive with write scope to sync curation");
    return;
  }
  const payload = JSON.stringify({
    app: "PrismView",
    version: 2,
    syncedAt: new Date().toISOString(),
    favorites: [...favorites],
    curation: [...curationMap.values()]
  });

  try {
    ping("Syncing curation to Google Drive…");
    let resp;
    if (driveState.curationFileId) {
      resp = await driveFetch(
        `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(driveState.curationFileId)}?uploadType=media`,
        { method: "PATCH", headers: { "Content-Type": "application/json" }, body: payload }
      );
    } else {
      const boundary = "pv_sync_boundary_" + Date.now();
      const meta = JSON.stringify({
        name: DRIVE_CURATION_FILE,
        parents: [driveState.activeFolderId],
        mimeType: "application/json"
      });
      const body =
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n` +
        `--${boundary}\r\nContent-Type: application/json\r\n\r\n${payload}\r\n--${boundary}--`;
      resp = await driveFetch(
        "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id",
        { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body }
      );
      if (resp.ok) {
        const created = await resp.json();
        driveState.curationFileId = created.id;
      }
    }
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    ping("Synced favorites, ratings & tags to Google Drive ☁");
  } catch (err) {
    console.error(err);
    ping("Could not sync curation to Drive");
  }
}

async function scanDriveFolder(folderId, folderName, forceRefresh = false) {
  try {
    const prog = $("driveScanProgress");
    prog.classList.add("show");
    $("driveScanBar").style.width = "8%";
    $("driveScanPct").textContent = "…";

    // Check local manifest cache for instant mobile load (<0.5s for 50k files!)
    if (!forceRefresh) {
      const cached = await loadDriveManifestCache(folderId);
      if (cached && Array.isArray(cached.records) && cached.records.length) {
        // Verify thumbnail freshness (Drive thumbnails expire after a few hours, so refresh if > 3h old)
        const ageHrs = (Date.now() - (cached.savedAt || 0)) / 3600000;
        if (ageHrs < 3) {
          driveState.activeFolderId = folderId;
          driveState.activeFolderName = cached.folderName || folderName;
          try { localStorage.setItem(DRIVE_LAST_KEY, JSON.stringify({ id: folderId, name: driveState.activeFolderName })); } catch {}
          prog.classList.remove("show");
          driveDialog.close();
          updateDriveConnectedUI(true);
          finalizeLoadedItems(cached.records, `☁ ${driveState.activeFolderName}`, null);
          pullDriveCuration(folderId);
          return;
        }
      }
    }

    const collected = [];
    const queue = [{ id: folderId, prefix: "" }];
    let pages = 0;

    while (queue.length) {
      const current = queue.shift();
      let pageToken = "";
      do {
        const q = encodeURIComponent(`'${current.id}' in parents and trashed = false`);
        const fields = encodeURIComponent("nextPageToken,files(id,name,mimeType,size,modifiedTime,thumbnailLink,imageMediaMetadata(width,height),videoMediaMetadata(width,height))");
        const url = `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=1000&fields=${fields}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`;
        const resp = await driveFetch(url);
        if (!resp.ok) throw new Error(`Drive API error ${resp.status}`);
        const data = await resp.json();
        pages++;

        for (const f of data.files || []) {
          if (f.mimeType === "application/vnd.google-apps.folder") {
            const sub = current.prefix ? `${current.prefix}/${f.name}` : f.name;
            queue.push({ id: f.id, prefix: sub });
          } else {
            const type = detectType(f.name) || (f.mimeType?.startsWith("video/") ? "video" : f.mimeType === "image/gif" ? "gif" : f.mimeType?.startsWith("image/") ? "image" : null);
            if (!type) continue;
            const rel = current.prefix ? `${current.prefix}/${f.name}` : f.name;
            const w = Number(f.imageMediaMetadata?.width || f.videoMediaMetadata?.width || 0);
            const h = Number(f.imageMediaMetadata?.height || f.videoMediaMetadata?.height || 0);
            collected.push({
              name: f.name,
              relPath: rel,
              type,
              size: f.size ? Number(f.size) : null,
              mtime: f.modifiedTime ? Date.parse(f.modifiedTime) : null,
              source: "gdrive",
              driveId: f.id,
              driveThumb: f.thumbnailLink || null,
              mimeType: f.mimeType || "",
              w,
              h
            });
          }
        }

        pageToken = data.nextPageToken || "";
        const pct = Math.min(92, 12 + pages * 4);
        $("driveScanBar").style.width = `${pct}%`;
        $("driveScanPct").textContent = `${collected.length.toLocaleString()}`;
        $("driveScanText").textContent = `Indexed ${collected.length.toLocaleString()} cloud files (${queue.length} subfolders queued)…`;
      } while (pageToken);
    }

    prog.classList.remove("show");
    if (!collected.length) {
      ping("No supported images or videos found in that Drive folder");
      return;
    }

    driveState.activeFolderId = folderId;
    driveState.activeFolderName = folderName || "Google Drive";
    try { localStorage.setItem(DRIVE_LAST_KEY, JSON.stringify({ id: folderId, name: driveState.activeFolderName })); } catch {}
    saveDriveManifestCache(folderId, driveState.activeFolderName, collected);

    driveDialog.close();
    updateDriveConnectedUI(true);
    finalizeLoadedItems(collected, `☁ ${driveState.activeFolderName}`, null);
    pullDriveCuration(folderId);
  } catch (err) {
    $("driveScanProgress").classList.remove("show");
    console.error(err);
    ping(err.message || "Google Drive scan failed");
  }
}


function openDriveDialog() {
  try {
    const savedId = localStorage.getItem(DRIVE_CLIENT_KEY);
    if (savedId) $("driveClientIdInput").value = savedId;
    else if (!$("driveClientIdInput").value) $("driveClientIdInput").value = DRIVE_DEFAULT_CLIENT_ID;
  } catch {}
  $("driveDataSaverChk").checked = !!prefs.dataSaver;
  updateDriveConnectedUI(!!driveState.accessToken);
  driveDialog.showModal();
}

$("driveBtnTop").addEventListener("click", openDriveDialog);
$("driveCta").addEventListener("click", openDriveDialog);
$("driveSyncTopBtn").addEventListener("click", pushDriveCuration);
$("driveSyncNowBtn").addEventListener("click", pushDriveCuration);

$("driveDataSaverChk").addEventListener("change", (e) => {
  prefs.dataSaver = e.target.checked;
  $("optDataSaver").checked = prefs.dataSaver;
  savePrefs(prefs);
});

$("driveSignInBtn").addEventListener("click", async () => {
  try {
    await requestDriveToken("consent");
    updateDriveConnectedUI(true);
    driveState.browseStack = [{ id: "root", name: "My Drive" }];
    loadDriveSubfolders();
    ping("Connected to Google Drive ☁");
  } catch (err) {
    ping(err.message || "Google sign-in failed");
  }
});

$("driveSignOutBtn").addEventListener("click", () => {
  if (driveState.accessToken && window.google?.accounts?.oauth2?.revoke) {
    try { window.google.accounts.oauth2.revoke(driveState.accessToken); } catch {}
  }
  driveState.accessToken = null;
  driveState.tokenExpiry = 0;
  updateDriveConnectedUI(false);
  ping("Signed out of Google Drive");
});

$("driveUpBtn").addEventListener("click", () => {
  if (driveState.browseStack.length > 1) {
    driveState.browseStack.pop();
    loadDriveSubfolders();
  }
});

$("driveOpenCurrentBtn").addEventListener("click", () => {
  const cur = driveState.browseStack[driveState.browseStack.length - 1];
  if (cur) scanDriveFolder(cur.id, cur.name, false);
});

$("driveOpenUrlBtn").addEventListener("click", async () => {
  const fid = parseDriveFolderId($("driveFolderUrlInput").value);
  if (!fid) { ping("Paste a valid Google Drive folder link or ID"); return; }
  let name = "Drive Folder";
  try {
    const r = await driveFetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fid)}?fields=name`);
    if (r.ok) { const j = await r.json(); if (j.name) name = j.name; }
  } catch {}
  scanDriveFolder(fid, name, false);
});

$("driveQuickLastBtn").addEventListener("click", () => {
  try {
    const last = JSON.parse(localStorage.getItem(DRIVE_LAST_KEY) || "null");
    if (last && last.id) scanDriveFolder(last.id, last.name || "Drive Folder", false);
  } catch {}
});

$("driveRefreshFolderBtn").addEventListener("click", () => {
  if (driveState.activeFolderId) {
    scanDriveFolder(driveState.activeFolderId, driveState.activeFolderName, true);
  }
});

// ============================================================
// DEV PACK CONTROLLERS: SMART PLAYLISTS, COLLAGE STUDIO, AMBIENT SOUNDSCAPE
// ============================================================
const smartPlaylistDialog = $("smartPlaylistDialog");
const collageDialog = $("collageDialog");
let collageItems = [];

$("newSmartPlaylistBtn").addEventListener("click", () => {
  $("spNameInput").value = "";
  $("spTypeSelect").value = "any";
  $("spRatingSelect").value = "0";
  $("spMoodSelect").value = "";
  $("spMinMbInput").value = "";
  $("spTagInput").value = "";
  $("spQueryInput").value = "";
  $("spFavOnlyChk").checked = false;
  smartPlaylistDialog.showModal();
  requestAnimationFrame(() => $("spNameInput").focus());
});
$("spCancelBtn").addEventListener("click", () => smartPlaylistDialog.close());
$("spSaveBtn").addEventListener("click", () => {
  const name = $("spNameInput").value.trim();
  if (!name) { ping("Give your Smart Playlist a name"); return; }
  const sp = {
    id: "sp_" + Date.now(),
    name,
    builtin: false,
    rules: {
      type: $("spTypeSelect").value,
      minRating: Number($("spRatingSelect").value) || 0,
      onlyFav: $("spFavOnlyChk").checked,
      mood: $("spMoodSelect").value,
      minMB: Number($("spMinMbInput").value) || 0,
      tag: $("spTagInput").value.trim().replace(/^#+/, ""),
      query: $("spQueryInput").value.trim()
    }
  };
  smartPlaylists.push(sp);
  saveCustomSmartPlaylists(smartPlaylists);
  smartPlaylistDialog.close();
  buildGroups();
  if (groupsDialog.open) renderGroupsDialog();
  state.activeGroupKey = `smart:${sp.id}`;
  rebuildActiveList(false);
  ping(`Created Smart Playlist "⚡ ${name}"`);
});

// Collage & Contact Sheet Studio
async function renderActiveCollage(forExport = false) {
  const layout = $("collageLayoutSelect").value;
  const bg = $("collageBgSelect").value;
  const showLabels = $("collageLabelsChk").checked;
  const need = layout === "3x3" ? 9 : layout === "3x2" ? 6 : 4;
  const subset = collageItems.slice(0, need);
  $("collageSub").textContent = `${subset.length} photo${subset.length === 1 ? "" : "s"} • ${layout.toUpperCase()}`;

  const loaded = await Promise.all(subset.map(async (it) => {
    const url = await getItemUrl(it, { fullRes: forExport || it.source === "gdrive" });
    if (!url) return { img: null, label: it.name };
    const img = await loadImageBitmapForHash(url);
    return { img, label: it.name };
  }));

  const targetCanvas = forExport ? document.createElement("canvas") : $("collageCanvas");
  const dim = forExport ? 2400 : 1000;
  const height = layout === "3x2" ? Math.round(dim * 0.68) : dim;
  renderCollageCanvas({
    canvas: targetCanvas,
    images: loaded,
    layout,
    width: dim,
    height,
    gap: forExport ? 24 : 12,
    radius: forExport ? 24 : 12,
    bg,
    showLabels
  });
  return targetCanvas;
}

async function openCollageStudio(items) {
  const photos = (items || []).filter((it) => it && !it.deleted && it.type !== "video");
  if (photos.length < 2) { ping("Select or load at least 2 photos for a collage"); return; }
  collageItems = photos.slice(0, 9);
  if (collageItems.length >= 9) $("collageLayoutSelect").value = "3x3";
  else if (collageItems.length >= 6) $("collageLayoutSelect").value = "3x2";
  else $("collageLayoutSelect").value = "2x2";
  collageDialog.showModal();
  await renderActiveCollage(false);
}

$("batchCollageBtn").addEventListener("click", () => openCollageStudio(getSelectedItems()));
$("collageLayoutSelect").addEventListener("change", () => renderActiveCollage(false));
$("collageBgSelect").addEventListener("change", () => renderActiveCollage(false));
$("collageLabelsChk").addEventListener("change", () => renderActiveCollage(false));
$("collageShuffleBtn").addEventListener("click", () => {
  for (let i = collageItems.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [collageItems[i], collageItems[j]] = [collageItems[j], collageItems[i]];
  }
  renderActiveCollage(false);
});
async function saveCollage(mime) {
  ping("Rendering high-res collage…");
  const c = await renderActiveCollage(true);
  const ext = mime === "image/png" ? "png" : "jpg";
  c.toBlob((blob) => {
    if (!blob) { ping("Collage export failed"); return; }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `prismview-collage-${new Date().toISOString().slice(0, 10)}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    ping(`Saved ${c.width}×${c.height} collage ${ext.toUpperCase()}`);
  }, mime, mime === "image/jpeg" ? 0.92 : undefined);
}
$("collageSaveJpgBtn").addEventListener("click", () => saveCollage("image/jpeg"));
$("collageSavePngBtn").addEventListener("click", () => saveCollage("image/png"));

// Ambient & Custom Soundscape Controller (Instant Stop + Custom Audio Uploads)
function syncSoundscapeButtons() {
  const playing = soundscape.mode !== "off";
  $("soundStopTopBtn").style.display = playing ? "inline-flex" : "none";
  $("soundStopBtn").style.display = playing ? "inline-flex" : "none";
  $("wallSoundStopBtn").style.display = playing ? "inline-flex" : "none";
  if ($("optSoundscape").value !== soundscape.mode) $("optSoundscape").value = soundscape.mode;
  if ($("wallSoundSelect").value !== soundscape.mode) $("wallSoundSelect").value = soundscape.mode;
}

function setAmbientSoundscape(mode) {
  const actual = (!mode || mode === "off") ? soundscape.stop() : soundscape.start(mode);
  syncSoundscapeButtons();
  if (actual === "off") {
    if (mode === "off") ping("Sound stopped");
  } else if (actual.startsWith("custom:")) {
    const tr = soundscape.customTracks.get(actual.slice(7));
    ping(`Playing: ${tr ? tr.name : "Custom Sound"}`);
  } else {
    ping(`Ambient Soundscape: ${actual}`);
  }
}

function stopAllSounds() {
  soundscape.stop();
  syncSoundscapeButtons();
  pauseActiveVideo();
  $("livingWall").querySelectorAll("video").forEach((v) => { try { v.pause(); } catch {} });
  ping("All sound stopped");
}

function renderCustomSoundUI() {
  const tracks = soundscape.listCustomTracks();
  const selects = [$("optSoundscape"), $("wallSoundSelect")];
  for (const sel of selects) {
    const prev = soundscape.mode;
    const oldGroup = sel.querySelector('optgroup[data-custom="1"]');
    if (oldGroup) oldGroup.remove();
    if (tracks.length) {
      const grp = document.createElement("optgroup");
      grp.label = "Custom Sounds";
      grp.dataset.custom = "1";
      for (const tr of tracks) {
        const opt = document.createElement("option");
        opt.value = `custom:${tr.id}`;
        opt.textContent = `♫ ${tr.name}`;
        grp.appendChild(opt);
      }
      sel.appendChild(grp);
    }
    sel.value = [...sel.options].some((o) => o.value === prev) ? prev : "off";
  }

  const listEl = $("customSoundList");
  listEl.replaceChildren();
  listEl.style.display = tracks.length ? "flex" : "none";
  for (const tr of tracks) {
    const row = document.createElement("div");
    row.className = "custom-sound-row";

    const nameSpan = document.createElement("span");
    nameSpan.className = "cs-name";
    nameSpan.textContent = `♫ ${tr.name}`;
    nameSpan.title = tr.name;

    const badge = document.createElement("span");
    badge.className = "cs-badge";
    badge.textContent = tr.source === "server" ? "Server" : "Device";

    const playBtn = document.createElement("button");
    playBtn.type = "button";
    playBtn.className = "btn sm";
    const isPlayingThis = soundscape.mode === `custom:${tr.id}`;
    playBtn.textContent = isPlayingThis ? "⏹ Stop" : "▶ Play";
    playBtn.addEventListener("click", () => {
      if (soundscape.mode === `custom:${tr.id}`) setAmbientSoundscape("off");
      else setAmbientSoundscape(`custom:${tr.id}`);
      renderCustomSoundUI();
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn sm danger";
    delBtn.textContent = "✕";
    delBtn.title = "Remove custom sound";
    delBtn.addEventListener("click", () => removeCustomSound(tr));

    row.append(nameSpan, badge, playBtn, delBtn);
    listEl.appendChild(row);
  }
  syncSoundscapeButtons();
}

async function hydrateLocalCustomSounds() {
  const rows = await loadCustomSoundRecords();
  for (const rec of rows) {
    if (!rec || !rec.id || !rec.blob) continue;
    const url = URL.createObjectURL(rec.blob);
    soundscape.registerCustomTrack({ id: rec.id, name: rec.name || "Custom Sound", url, source: "local" });
  }
  renderCustomSoundUI();
}

async function hydrateServerCustomSounds() {
  if (!state.serverOnline) return;
  try {
    const resp = await fetch("./api/sounds", { cache: "no-store" });
    if (!resp.ok) return;
    const data = await resp.json();
    for (const s of (data.sounds || [])) {
      soundscape.registerCustomTrack({ id: s.id, name: s.name, url: s.url, source: "server" });
    }
    renderCustomSoundUI();
  } catch {}
}

async function handleAddCustomSounds(fileList) {
  const files = [...(fileList || [])].filter((f) => f && f.size > 0);
  if (!files.length) return;
  let lastId = null;

  for (const file of files) {
    const displayName = file.name.replace(/\.[^.]+$/, "") || "Custom Sound";
    if (state.serverOnline) {
      try {
        const resp = await fetch(`./api/sounds?name=${encodeURIComponent(file.name)}`, {
          method: "POST",
          headers: { "Content-Type": file.type || "application/octet-stream" },
          body: file
        });
        if (resp.ok) {
          const data = await resp.json();
          if (data.sound) {
            soundscape.registerCustomTrack({
              id: data.sound.id,
              name: data.sound.name,
              url: data.sound.url,
              source: "server"
            });
            lastId = data.sound.id;
            continue;
          }
        }
      } catch {}
    }
    // Local device fallback (IndexedDB persistence)
    const id = `loc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    await saveCustomSoundRecord({ id, name: displayName, type: file.type || "audio/mpeg", blob: file });
    const url = URL.createObjectURL(file);
    soundscape.registerCustomTrack({ id, name: displayName, url, source: "local" });
    lastId = id;
  }

  renderCustomSoundUI();
  if (lastId) {
    setAmbientSoundscape(`custom:${lastId}`);
    renderCustomSoundUI();
  }
}

async function removeCustomSound(track) {
  if (!track) return;
  if (track.source === "server") {
    const filename = track.id.startsWith("srv_") ? track.id.slice(4) : track.name;
    try {
      await fetch(`./api/sounds/${encodeURIComponent(filename)}`, { method: "DELETE" });
    } catch {}
  } else {
    await deleteCustomSoundRecord(track.id);
  }
  soundscape.unregisterCustomTrack(track.id);
  renderCustomSoundUI();
  ping(`Removed sound: ${track.name}`);
}

$("optSoundscape").addEventListener("change", (e) => {
  setAmbientSoundscape(e.target.value);
  renderCustomSoundUI();
});
$("wallSoundSelect").addEventListener("change", (e) => {
  setAmbientSoundscape(e.target.value);
  renderCustomSoundUI();
});
$("soundStopTopBtn").addEventListener("click", () => { stopAllSounds(); renderCustomSoundUI(); });
$("soundStopBtn").addEventListener("click", () => { setAmbientSoundscape("off"); renderCustomSoundUI(); });
$("wallSoundStopBtn").addEventListener("click", () => { setAmbientSoundscape("off"); renderCustomSoundUI(); });
$("addCustomSoundBtn").addEventListener("click", () => $("customSoundInput").click());
$("wallAddSoundBtn").addEventListener("click", () => $("customSoundInput").click());
$("customSoundInput").addEventListener("change", async (e) => {
  const files = e.target.files;
  if (files && files.length) await handleAddCustomSounds(files);
  e.target.value = "";
});
$("optSoundVol").addEventListener("input", (e) => {
  const pct = clamp(Number(e.target.value) || 0, 0, 100);
  $("soundVolLabel").textContent = `${pct}%`;
  soundscape.setVolume(pct / 100);
});

// ---------- Private Streaming Server (Tailscale / LAN) ----------
async function detectPrivateServer() {
  try {
    const resp = await fetch("./api/health", { cache: "no-store" });
    if (!resp.ok) return;
    const data = await resp.json();
    if (!data || !data.ok) return;
    state.serverOnline = true;
    state.serverFolderName = data.folderName || "media";
    $("serverFolderName").textContent = `Private Server: ${state.serverFolderName}`;
    $("serverBannerSub").textContent = data.mediaExists
      ? (data.cachedCount != null
          ? `${data.cachedCount.toLocaleString()} media files ready • 0 MB phone storage • Instant video seeking`
          : "0 MB phone storage • Instant private streaming & video seeking")
      : `Folder "${state.serverFolderName}" not found yet — check your server media path`;
    $("serverBanner").classList.add("show");
    hydrateServerCustomSounds();
  } catch {}
}

async function pullServerCuration() {
  try {
    const resp = await fetch("./api/curation", { cache: "no-store" });
    if (!resp.ok) return;
    const parsed = await resp.json();
    let merged = 0;
    if (Array.isArray(parsed.favorites)) {
      for (const p of parsed.favorites) {
        if (typeof p === "string") favorites.add(p);
      }
      saveFavs();
    }
    if (Array.isArray(parsed.curation)) {
      const batch = [];
      for (const rec of parsed.curation) {
        if (!rec || typeof rec.path !== "string") continue;
        const existing = getCur(rec.path);
        batch.push({
          path: rec.path,
          rating: Math.max(rec.rating || 0, existing.rating || 0),
          tags: [...new Set([...existing.tags, ...(rec.tags || [])])],
          albums: [...new Set([...existing.albums, ...(rec.albums || [])])],
          note: rec.note || existing.note,
          hidden: typeof rec.hidden === "boolean" ? rec.hidden : existing.hidden
        });
        merged++;
      }
      await putCurBatch(batch);
    }
    if (merged > 0 || (parsed.favorites && parsed.favorites.length)) {
      buildGroups();
      rebuildActiveList(true);
      ping(`Synced curation from Private Server (${merged} records)`);
    }
  } catch {}
}

async function pushServerCuration() {
  if (!state.serverOnline) {
    ping("Private Server is not connected");
    return;
  }
  try {
    ping("Syncing curation to Private Server…");
    const resp = await fetch("./api/curation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        app: "PrismView",
        version: 2,
        syncedAt: new Date().toISOString(),
        favorites: [...favorites],
        curation: [...curationMap.values()]
      })
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    ping("Curation saved to Private Server (prismview-curation.json)");
  } catch (err) {
    ping(`Server sync failed: ${err.message || err}`);
  }
}

async function loadFromPrivateServer(refresh = false) {
  await runWithLoader(
    refresh ? "Rescanning Private Server…" : "Loading Private Library…",
    "Fetching file index & preparing gallery",
    async (setMsg) => {
      try {
        setScanProgress(25, refresh ? "Rescanning Private Server folder…" : "Indexing Private Server library…");
        const resp = await fetch(refresh ? "./api/index?refresh=1" : "./api/index", { cache: "no-store" });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = await resp.json();
        const items = data.items || [];
        setMsg(`Organizing ${items.length.toLocaleString()} files…`, "Sorting & grouping collections");
        await nextPaint();
        const raw = items.map((it) => ({
          name: it.name,
          relPath: it.relPath,
          type: it.type,
          size: it.size,
          mtime: it.mtime,
          source: "server",
          serverUrl: `./api/media?path=${encodeURIComponent(it.relPath)}`,
          serverThumbUrl: it.type === "image" ? `./api/thumb?path=${encodeURIComponent(it.relPath)}&w=420` : null
        }));
        setScanProgress(100, `Indexed ${raw.length.toLocaleString()} items`);
        if (!raw.length) {
          ping(`No supported media found in ${data.folderName || "server folder"}`);
          return;
        }
        finalizeLoadedItems(raw, `${data.folderName || "media"} (Private)`, null);
        await pullServerCuration();
      } catch (err) {
        scanProgress.classList.remove("show");
        ping(`Could not load from Private Server: ${err.message || err}`);
      }
    }
  );
}

$("serverLoadBtn").addEventListener("click", () => loadFromPrivateServer(false));
$("serverRefreshBtn").addEventListener("click", () => loadFromPrivateServer(true));
$("serverSyncTopBtn").addEventListener("click", pushServerCuration);

// Register ALL commands (including Private Server + Google Drive + Dev Pack) into Command Palette
window.__pvExtraCommands = () => [
  ...(state.serverOnline ? [
    { title: "Stream Private Server Library", sub: `Load ${state.serverFolderName || "media"} via Tailscale / LAN (0 MB phone storage)`, kbd: "", run: () => loadFromPrivateServer(false) },
    { title: "Rescan Private Server Folder", sub: "Refresh file index after adding new media", kbd: "", run: () => loadFromPrivateServer(true) },
    { title: "Sync Curation to Private Server", sub: "Save favorites, ratings, tags & albums to prismview-curation.json", kbd: "", run: pushServerCuration }
  ] : []),
  { title: "Connect Google Drive (1 TB • Data-Saver)", sub: "Stream cloud folders with 0 MB phone storage", kbd: "", run: openDriveDialog },
  ...(driveState.activeFolderId ? [{ title: "Sync Curation to Google Drive", sub: "Upload favorites, ratings, tags & albums JSON", kbd: "", run: pushDriveCuration }] : []),
  { title: "New Smart Dynamic Playlist", sub: "Create auto-updating rules playlist (rating/type/mood/size)", kbd: "", run: () => $("newSmartPlaylistBtn").click() },
  { title: "Open Collage & Contact Sheet Studio", sub: "Build high-res 2×2 / 3×2 / 3×3 / Hero+3 collages", kbd: "Shift+C", run: () => {
    const pick = [];
    for (let i = 0; i < Math.min(9, state.activeList.length); i++) {
      const it = state.items[state.activeList[(state.idx + i) % state.activeList.length]];
      if (it && it.type !== "video") pick.push(it);
    }
    openCollageStudio(pick);
  } },
  { title: "Stop All Sound Immediately", sub: "Silence ambient soundscape, custom tracks & videos", kbd: "Shift+M", run: () => { stopAllSounds(); renderCustomSoundUI(); } },
  { title: "Add Custom Sound Track (MP3/WAV/OGG)", sub: "Upload personal ambient audio tracks", kbd: "", run: () => $("customSoundInput").click() },
  { title: "Ambient Soundscape: Warm Rain", sub: "Toggle synthesized rain ambience", kbd: "", run: () => { setAmbientSoundscape(soundscape.mode === "rain" ? "off" : "rain"); renderCustomSoundUI(); } },
  { title: "Ambient Soundscape: Deep Space", sub: "Toggle synthesized ambient drone", kbd: "", run: () => { setAmbientSoundscape(soundscape.mode === "space" ? "off" : "space"); renderCustomSoundUI(); } },
  { title: "Configure Privacy Vault PIN Lock", sub: "Protect Privacy Shield with SHA-256 PIN", kbd: "", run: () => $("setVaultPinBtn").click() },
  { title: "Launch Living Wall (Multi-Pane Mosaic)", sub: "4/6/9-pane or Hero+4 breathing wall of photos & videos", kbd: "Shift+W", run: openLivingWall },
  { title: "Start Flow Triage (Physics Swipe Deck)", sub: "Rapid swipe/keyboard curation with Undo & Sound FX", kbd: "G", run: openFlowTriage },
  { title: "Visual Twin Radar — More Like This", sub: "Find visually & color-harmonically matching images", kbd: "E", run: () => { if (state.screen === "viewer") toggleVisualTwins(); } },
  { title: "Find Visual Duplicates (dHash)", sub: "Scan images for exact & near-duplicate clusters", kbd: "", run: openDupFinder },
  { title: "Open Library Analytics Dashboard", sub: "Format breakdown, ratings histogram & top collections", kbd: "", run: openAnalyticsDialog },
  { title: "Toggle Precision Magnifier Loupe", sub: "2.5×–8× glass lens with HEX eyedropper", kbd: "Z", run: () => setLoupeActive(!state.loupe.active) },
  { title: "Toggle Interactive Crop Studio", sub: "Crop with aspect locks & rule-of-thirds grid", kbd: "", run: () => { if (state.screen === "viewer") { infoPanel.open = false; adjustPanel.open = true; setCropActive(!state.crop.active); } } },
  { title: "Save Edited Copy (Full-Res JPG)", sub: "Bake presets, straighten, crop & vignette to JPG", kbd: "", run: () => bakeAndExportImage("image/jpeg") },
  { title: "Capture Video Frame Snapshot (PNG)", sub: "Save current video frame at full resolution", kbd: "Shift+S", run: captureVideoFrame },
  { title: "Toggle Video Picture-in-Picture", sub: "Pop video out into floating window", kbd: "P", run: toggleVideoPiP }
];

// ---------- Keyboard Shortcuts ----------
window.addEventListener("keydown", (e) => {
  if (gateDialog.open) return;

  // Global Ctrl+K / Cmd+K Command Palette
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    if (cmdDialog.open) cmdDialog.close();
    else openCommandPalette();
    return;
  }

  // Privacy toggle works everywhere (except while typing)
  const tag = (e.target && e.target.tagName) || "";
  const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

  if (privacyCurtain.classList.contains("show")) {
    if (!vaultRecord && (e.key.toLowerCase() === "b" || e.key === "Escape")) {
      e.preventDefault();
      setPrivacyBlur(false);
    }
    return;
  }

  if (typing) {
    if (e.key === "Escape") e.target.blur();
    return;
  }

  if (groupsDialog.open || settingsDialog.open || shortcutsDialog.open || cmdDialog.open || deleteDialog.open || dupDialog.open || analyticsDialog.open || driveDialog.open || smartPlaylistDialog.open || collageDialog.open) return;

  const k = e.key.toLowerCase();
  if (k === "b") { e.preventDefault(); setPrivacyBlur(true); return; }
  if (e.key === "?") { e.preventDefault(); shortcutsDialog.showModal(); return; }

  // Living Wall keyboard handling
  if (wallState.open) {
    if (k === "escape") { e.preventDefault(); closeLivingWall(); }
    else if (k === " ") { e.preventDefault(); $("wallShuffleBtn").click(); }
    else if (k === "h") { e.preventDefault(); $("wallCinemaBtn").click(); }
    return;
  }

  // Flow Triage Deck keyboard handling
  if (triage.open) {
    if (k === "escape") { e.preventDefault(); closeFlowTriage(); }
    else if (k === "arrowright" || k === "d") { e.preventDefault(); commitTriageAction("fav"); }
    else if (k === "arrowup" || k === "w") { e.preventDefault(); commitTriageAction("star"); }
    else if (k === "arrowleft" || k === "a") { e.preventDefault(); commitTriageAction("skip"); }
    else if (k === "arrowdown" || k === "s") { e.preventDefault(); commitTriageAction("hide"); }
    else if (k === "u" || ((e.ctrlKey || e.metaKey) && k === "z")) { e.preventDefault(); undoTriageAction(); }
    else if (k === " ") { e.preventDefault(); $("triageOpenBtn").click(); }
    else if (k === "delete" && triage.queue[triage.pos] != null) { e.preventDefault(); requestDeleteItems([state.items[triage.queue[triage.pos]]]); }
    return;
  }

  // Global launchers for Living Wall (Shift+W), Collage (Shift+C), Stop Sound (Shift+M) & Flow Triage (G)
  if (e.shiftKey && k === "m") { e.preventDefault(); stopAllSounds(); renderCustomSoundUI(); return; }
  if (e.shiftKey && k === "w" && state.items.length) { e.preventDefault(); openLivingWall(); return; }
  if (e.shiftKey && k === "c" && state.items.length) {
    e.preventDefault();
    const pick = [];
    for (let i = 0; i < Math.min(9, state.activeList.length); i++) {
      const it = state.items[state.activeList[(state.idx + i) % state.activeList.length]];
      if (it && it.type !== "video") pick.push(it);
    }
    openCollageStudio(pick);
    return;
  }
  if (k === "g" && state.items.length) { e.preventDefault(); openFlowTriage(); return; }

  if (state.screen === "gallery") {
    if (k === "/") { e.preventDefault(); searchInput.focus(); return; }
    if (k === "x") { e.preventDefault(); jumpRandom(); return; }
    if (k === "s") { e.preventDefault(); setSelectMode(!state.selectMode); return; }
    if ((e.ctrlKey || e.metaKey) && k === "a" && state.selectMode) {
      e.preventDefault();
      $("batchSelectAllBtn").click();
      return;
    }
    if (k === "escape" && state.selectMode) { e.preventDefault(); setSelectMode(false); return; }
    return;
  }

  if (state.screen === "viewer") {
    if (state.compare.open) {
      if (k === "escape" || k === "c") { e.preventDefault(); closeCompare(); }
      else if (k === "arrowright") { e.preventDefault(); stepCompareB(1); }
      else if (k === "arrowleft") { e.preventDefault(); stepCompareB(-1); }
      return;
    }

    // Shift+0..5 quick star rating
    if (e.shiftKey && /^[0-5)!@#$%]$/.test(e.key)) {
      const map = { ")": 0, "!": 1, "@": 2, "#": 3, "$": 4, "%": 5, "0": 0, "1": 1, "2": 2, "3": 3, "4": 4, "5": 5 };
      if (e.key in map) {
        e.preventDefault();
        setItemRating(currentItem(), map[e.key]);
        return;
      }
    }

    if (k === "arrowright" || k === "arrowdown") { e.preventDefault(); step(1); }
    else if (k === "arrowleft" || k === "arrowup") { e.preventDefault(); step(-1); }
    else if (k === "+" || k === "=") { e.preventDefault(); zoomCenter(1.3); }
    else if (k === "-" || k === "_") { e.preventDefault(); zoomCenter(1 / 1.3); }
    else if (k === "f") { e.preventDefault(); fitToScreen(true); }
    else if (k === "w") { e.preventDefault(); fillScreen(true); }
    else if (k === "1") { e.preventDefault(); oneToOne(true); }
    else if (k === "r") { e.preventDefault(); state.rot = (state.rot + 90) % 360; fitToScreen(true); }
    else if (k === "v") { e.preventDefault(); state.flipX = !state.flipX; applyTransform(); }
    else if (k === "c") { e.preventDefault(); openCompare(); }
    else if (k === "delete") { e.preventDefault(); requestDeleteItems([currentItem()]); }
    else if (k === " ") { e.preventDefault(); toggleSlideshow(); }
    else if (k === "l") { e.preventDefault(); toggleFavorite(currentItem()); }
    else if (k === "x") { e.preventDefault(); jumpRandom(); }
    else if (k === "h") { e.preventDefault(); setCinemaMode(!state.cinemaMode); }
    else if (k === "t") { e.preventDefault(); $("filmstripToggleBtn").click(); }
    else if (k === "i") { e.preventDefault(); $("infoBtn").click(); }
    else if (k === "a") { e.preventDefault(); $("adjustBtn").click(); }
    else if (k === "e") { e.preventDefault(); toggleVisualTwins(); }
    else if (k === "z") { e.preventDefault(); setLoupeActive(!state.loupe.active); }
    else if (k === "k") { e.preventDefault(); toggleVideoPlay(); }
    else if (k === ",") { e.preventDefault(); stepVideoFrame(-1); }
    else if (k === ".") { e.preventDefault(); stepVideoFrame(1); }
    else if (k === "[") { e.preventDefault(); setLoopPoint("a"); }
    else if (k === "]") { e.preventDefault(); setLoopPoint("b"); }
    else if (k === "\\") { e.preventDefault(); clearABLoop(false); }
    else if (e.shiftKey && k === "s") { e.preventDefault(); captureVideoFrame(); }
    else if (k === "p") { e.preventDefault(); toggleVideoPiP(); }
    else if (k === "m") { e.preventDefault(); $("muteBtn").click(); }
    else if (k === "enter") { e.preventDefault(); $("fsBtn").click(); }
    else if (k === "escape") {
      e.preventDefault();
      if (twinsRail.open) {
        twinsRail.open = false;
      } else if (state.crop.active) setCropActive(false);
      else if (state.loupe.active) setLoupeActive(false);
      else if (state.slideOn) stopSlideshow();
      else if (infoPanel.open || adjustPanel.open) {
        infoPanel.open = false;
        adjustPanel.open = false;
      } else if (state.cinemaMode) {
        setCinemaMode(false);
      } else {
        showScreen("gallery");
      }
    }
  }
});

// Resize handling + ResizeObserver on stage & appRoot (handles View Transitions, Fullscreen & container resizes reliably)
if ("ResizeObserver" in window) {
  let lastStageW = 0, lastStageH = 0;
  const stageRO = new ResizeObserver((entries) => {
    const r = entries[0]?.contentRect;
    if (!r || r.width < 10 || r.height < 10) return;
    if (Math.abs(r.width - lastStageW) < 2 && Math.abs(r.height - lastStageH) < 2) return;
    lastStageW = r.width;
    lastStageH = r.height;
    if (state.screen === "viewer" && currentItem() && state.naturalW > 0) {
      fitToScreen(false);
    }
  });
  stageRO.observe(stage);

  const appRO = new ResizeObserver(() => {
    syncResponsiveCols();
  });
  appRO.observe(appRoot);
}

syncResponsiveCols(true);
window.addEventListener("resize", () => {
  syncResponsiveCols();
  if (state.screen === "viewer" && currentItem()) {
    fitToScreen(false);
  }
});

// ---------- Boot ----------
async function init() {
  await Promise.all([hydrateCurationFromDB(), hydrateMetaFromDB()]);
  refreshTagAndAlbumSelectors();
  applyPrefsToUI();
  applyVisualAdjustments();
  syncVaultUI();
  showScreen("home", false);

  // Check 18+ gate
  let gateOk = false;
  try { gateOk = localStorage.getItem(GATE_KEY) === "1"; } catch {}
  if (!gateOk) gateDialog.showModal();

  // Check remembered last folder handle for 1-click reconnect
  const lastHandle = await loadLastDirHandle();
  if (lastHandle) {
    state.savedDirHandle = lastHandle;
    $("reconnectName").textContent = `Last folder: ${lastHandle.name}`;
    $("reconnectBanner").classList.add("show");
  }

  // Hydrate locally stored custom sounds (IndexedDB)
  hydrateLocalCustomSounds();

  // Silently detect Private Streaming Server (Tailscale / LAN / localhost)
  detectPrivateServer();
}

init();

