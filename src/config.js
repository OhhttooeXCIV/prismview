// PrismView configuration, constants, defaults, and studio presets

export const EXT_IMAGE = /\.(jpe?g|png|webp|avif|bmp|svg|jfif|heic)$/i;
export const EXT_GIF = /\.(gif)$/i;
export const EXT_VIDEO = /\.(mp4|webm|mov|m4v|ogg|mkv)$/i;

export const GATE_KEY = "pv_gate_ok_v2";
export const PREFS_KEY = "pv_prefs_v2";
export const FAVS_KEY = "pv_favs_v2";
export const DRIVE_CLIENT_KEY = "pv_gdrive_client_id_v1";
export const DRIVE_LAST_KEY = "pv_gdrive_last_folder_v1";
export const DRIVE_CURATION_FILE = "prismview-curation.json";
export const DRIVE_DEFAULT_CLIENT_ID = "558603459403-2vjaepjhh5pl2ch1pudq5mtfkpss962c.apps.googleusercontent.com";

export const IDB_NAME = "prismview_db";
export const IDB_VERSION = 3;
export const IDB_STORE = "handles";
export const IDB_CURATION = "curation";
export const IDB_META = "mediaMeta";
export const IDB_SESSIONS = "sessions";
export const IDB_SOUNDS = "customSounds";

export const BATCH_SIZE = 60;
export const MAX_LRU_URLS = 240;

export const DEFAULT_PREFS = Object.freeze({
  theme: "obsidian",
  swipeMode: "both", // both | horizontal | vertical
  slideMs: 3500,
  ambient: true,
  kenBurns: false,
  videoAuto: true,
  autoBlur: false,
  dataSaver: true,
  layout: "grid", // grid | masonry
  density: 1, // 0=compact, 1=normal, 2=large
  gridRatio: "3 / 4",
  filmstrip: true,
  groupMode: "smart" // smart | folder
});

export const STUDIO_PRESETS = Object.freeze({
  original: { bright: 100, contrast: 100, sat: 100, warm: 0, hue: 0, vig: 0, straight: 0 },
  vivid:    { bright: 105, contrast: 114, sat: 138, warm: 4, hue: 0, vig: 10, straight: 0 },
  matte:    { bright: 106, contrast: 88,  sat: 85,  warm: 14, hue: -4, vig: 28, straight: 0 },
  noir:     { bright: 104, contrast: 130, sat: 0,   warm: 0, hue: 0, vig: 42, straight: 0 },
  golden:   { bright: 106, contrast: 106, sat: 118, warm: 32, hue: -6, vig: 20, straight: 0 },
  hdr:      { bright: 102, contrast: 128, sat: 125, warm: 0, hue: 0, vig: 15, straight: 0 }
});
