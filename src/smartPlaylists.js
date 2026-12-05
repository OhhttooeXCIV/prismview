// Feature 1: Smart Dynamic Rule-Based Playlists (auto-updating collections)

export const SMART_PLAYLISTS_KEY = "pv_smart_playlists_v1";

export const DEFAULT_SMART_PLAYLISTS = [
  {
    id: "sp_top_gems",
    name: "Top Gems (4★+ or ♥)",
    builtin: true,
    rules: { type: "any", minRating: 4, favOrRated: true, onlyFav: false, tag: "", mood: "", query: "", minMB: 0 }
  },
  {
    id: "sp_unrated_discovery",
    name: "Unrated Discovery Queue",
    builtin: true,
    rules: { type: "any", maxRating: 0, onlyFav: false, excludeFav: true, tag: "", mood: "", query: "", minMB: 0 }
  },
  {
    id: "sp_hd_videos",
    name: "Motion & Video Showcase",
    builtin: true,
    rules: { type: "motion", minRating: 0, onlyFav: false, tag: "", mood: "", query: "", minMB: 0 }
  },
  {
    id: "sp_large_hd",
    name: "Large High-Res Files (>2 MB)",
    builtin: true,
    rules: { type: "any", minRating: 0, onlyFav: false, tag: "", mood: "", query: "", minMB: 2 }
  }
];

export function evaluateSmartRule(item, rules, ctx) {
  if (!item || item.deleted) return false;
  const cur = ctx.getCur(item.relPath);
  if (cur.hidden) return false;
  const isFav = ctx.favorites.has(item.relPath);
  const meta = ctx.metaMap.get(item.relPath);
  const r = rules || {};

  if (r.type === "image" && item.type !== "image") return false;
  if (r.type === "gif" && item.type !== "gif") return false;
  if (r.type === "video" && item.type !== "video") return false;
  if (r.type === "motion" && item.type !== "video" && item.type !== "gif") return false;

  if (r.favOrRated) {
    if (!isFav && cur.rating < (r.minRating || 4)) return false;
  } else {
    if (r.onlyFav && !isFav) return false;
    if (r.excludeFav && isFav) return false;
    if (r.minRating > 0 && cur.rating < r.minRating) return false;
  }
  if (typeof r.maxRating === "number" && cur.rating > r.maxRating) return false;
  if (r.tag && !cur.tags.includes(r.tag)) return false;
  if (r.mood && (!meta || meta.mood !== r.mood)) return false;
  if (r.minMB > 0 && (!Number.isFinite(item.size) || item.size < r.minMB * 1024 * 1024)) return false;
  if (r.query) {
    const q = r.query.toLowerCase();
    const hit = item.lower.includes(q) || cur.tags.some((t) => t.toLowerCase().includes(q));
    if (!hit) return false;
  }
  return true;
}

export function runSmartPlaylist(items, playlist, ctx) {
  const out = [];
  for (let i = 0; i < items.length; i++) {
    if (evaluateSmartRule(items[i], playlist.rules, ctx)) out.push(i);
  }
  return out;
}

export function loadSmartPlaylists() {
  try {
    const raw = localStorage.getItem(SMART_PLAYLISTS_KEY);
    const custom = raw ? JSON.parse(raw) : [];
    return [...DEFAULT_SMART_PLAYLISTS, ...(Array.isArray(custom) ? custom : [])];
  } catch {
    return [...DEFAULT_SMART_PLAYLISTS];
  }
}

export function saveCustomSmartPlaylists(allPlaylists) {
  const custom = (allPlaylists || []).filter((p) => !p.builtin);
  try { localStorage.setItem(SMART_PLAYLISTS_KEY, JSON.stringify(custom)); } catch {}
}
