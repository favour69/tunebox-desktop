/**
 * Dynamic client-side store and desktop bridge helper for TuneBox Desktop (www/).
 * Manages reactive state subscriptions, localStorage persistence, dynamic tag/theme
 * state, remote catalog loading, and optional preload IPC integration without
 * modifying existing repository files.
 */
(function (global) {
  "use strict";

  const STORAGE_KEY = "tunebox_desktop_dynamic_store_v1";

  const DEFAULT_STATE = Object.freeze({
    tracks: [],
    playlists: [],
    favorites: [],
    tags: [],
    activeTag: "all",
    searchQuery: "",
    theme: "system",
    windowState: {
      isMaximized: false,
      isAlwaysOnTop: false,
      lastBounds: null
    },
    playback: {
      currentTrackId: null,
      isPlaying: false,
      positionSec: 0,
      volume: 1,
      shuffle: false,
      repeatMode: "off" // "off" | "one" | "all"
    },
    loading: false,
    error: null,
    lastSyncedAt: null
  });

  function cloneState(state) {
    return JSON.parse(JSON.stringify(state));
  }

  function loadPersistedState() {
    try {
      if (!global.localStorage) return {};
      const raw = global.localStorage.getItem(STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (_err) {
      return {};
    }
  }

  function savePersistedState(state) {
    try {
      if (!global.localStorage) return;
      const payload = {
        tracks: state.tracks,
        playlists: state.playlists,
        favorites: state.favorites,
        tags: state.tags,
        activeTag: state.activeTag,
        theme: state.theme,
        windowState: state.windowState,
        playback: state.playback,
        lastSyncedAt: state.lastSyncedAt
      };
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (_err) {
      // Ignore storage quota or restricted storage errors
    }
  }

  function mergeInitialState() {
    const base = cloneState(DEFAULT_STATE);
    const saved = loadPersistedState();

    if (Array.isArray(saved.tracks)) base.tracks = saved.tracks;
    if (Array.isArray(saved.playlists)) base.playlists = saved.playlists;
    if (Array.isArray(saved.favorites)) base.favorites = saved.favorites;
    if (Array.isArray(saved.tags)) base.tags = saved.tags;
    if (typeof saved.activeTag === "string") base.activeTag = saved.activeTag;
    if (typeof saved.theme === "string") base.theme = saved.theme;
    if (typeof saved.lastSyncedAt === "string") base.lastSyncedAt = saved.lastSyncedAt;

    if (saved.windowState && typeof saved.windowState === "object") {
      base.windowState = Object.assign({}, base.windowState, saved.windowState);
    }

    if (saved.playback && typeof saved.playback === "object") {
      base.playback = Object.assign({}, base.playback, saved.playback);
    }

    return base;
  }

  class TuneBoxDesktopStore {
    constructor() {
      this._state = mergeInitialState();
      this._listeners = new Set();
      this.applyTheme(this._state.theme);
    }

    getState() {
      return cloneState(this._state);
    }

    subscribe(listener) {
      if (typeof listener !== "function") {
        return function noop() {};
      }
      this._listeners.add(listener);
      return () => {
        this._listeners.delete(listener);
      };
    }

    _notify() {
      const snapshot = this.getState();
      this._listeners.forEach((fn) => {
        try {
          fn(snapshot);
        } catch (_err) {
          // Keep subscriber errors isolated
        }
      });
    }

    setState(updater) {
      const prev = this._state;
      const patch = typeof updater === "function" ? updater(cloneState(prev)) : updater;
      if (!patch || typeof patch !== "object") return this.getState();

      this._state = Object.assign({}, prev, patch, {
        windowState: patch.windowState
          ? Object.assign({}, prev.windowState, patch.windowState)
          : prev.windowState,
        playback: patch.playback
          ? Object.assign({}, prev.playback, patch.playback)
          : prev.playback
      });

      savePersistedState(this._state);
      this._notify();
      return this.getState();
    }

    setTracks(tracks) {
      const list = Array.isArray(tracks) ? tracks : [];
      const tagSet = new Set(this._state.tags);
      list.forEach((item) => {
        if (item && Array.isArray(item.tags)) {
          item.tags.forEach((t) => {
            if (typeof t === "string" && t.trim()) tagSet.add(t.trim());
          });
        }
      });
      return this.setState({
        tracks: list,
        tags: Array.from(tagSet),
        error: null
      });
    }

    upsertTrack(track) {
      if (!track || !track.id) return this.getState();
      const existing = this._state.tracks.filter((t) => t.id !== track.id);
      existing.push(track);
      return this.setTracks(existing);
    }

    toggleFavorite(trackId) {
      if (!trackId) return this.getState();
      const exists = this._state.favorites.includes(trackId);
      const nextFavorites = exists
        ? this._state.favorites.filter((id) => id !== trackId)
        : this._state.favorites.concat(trackId);
      return this.setState({ favorites: nextFavorites });
    }

    createPlaylist(name, trackIds) {
      const trimmed = typeof name === "string" ? name.trim() : "";
      if (!trimmed) return this.getState();
      const playlist = {
        id: "pl_" + Date.now().toString(36),
        name: trimmed,
        trackIds: Array.isArray(trackIds) ? trackIds.slice() : []
      };
      return this.setState({
        playlists: this._state.playlists.concat(playlist)
      });
    }

    addTrackToPlaylist(playlistId, trackId) {
      if (!playlistId || !trackId) return this.getState();
      const nextPlaylists = this._state.playlists.map((pl) => {
        if (pl.id !== playlistId) return pl;
        if (pl.trackIds.includes(trackId)) return pl;
        return Object.assign({}, pl, { trackIds: pl.trackIds.concat(trackId) });
      });
      return this.setState({ playlists: nextPlaylists });
    }

    setActiveTag(tag) {
      return this.setState({ activeTag: tag || "all" });
    }

    setSearchQuery(query) {
      return this.setState({ searchQuery: typeof query === "string" ? query : "" });
    }

    setPlayback(partialPlayback) {
      if (!partialPlayback || typeof partialPlayback !== "object") return this.getState();
      return this.setState((curr) => ({
        playback: Object.assign({}, curr.playback, partialPlayback)
      }));
    }

    setWindowState(partialWindowState) {
      if (!partialWindowState || typeof partialWindowState !== "object") return this.getState();
      return this.setState((curr) => ({
        windowState: Object.assign({}, curr.windowState, partialWindowState)
      }));
    }

    applyTheme(themeName) {
      const theme = typeof themeName === "string" && themeName.trim() ? themeName.trim() : "system";
      try {
        if (global.document && global.document.documentElement) {
          global.document.documentElement.setAttribute("data-theme", theme);
        }
      } catch (_err) {
        // Ignore DOM errors outside browser contexts
      }
      if (this._state && this._state.theme !== theme) {
        this.setState({ theme });
      }
      return theme;
    }

    getFilteredTracks() {
      const q = (this._state.searchQuery || "").trim().toLowerCase();
      const tag = this._state.activeTag;

      return this._state.tracks.filter((track) => {
        if (!track) return false;
        const matchesTag =
          !tag ||
          tag === "all" ||
          (Array.isArray(track.tags) && track.tags.includes(tag));
        if (!matchesTag) return false;

        if (!q) return true;
        const title = String(track.title || "").toLowerCase();
        const artist = String(track.artist || "").toLowerCase();
        const album = String(track.album || "").toLowerCase();
        return title.includes(q) || artist.includes(q) || album.includes(q);
      });
    }

    async syncWithBridge(bridgeName) {
      const name = typeof bridgeName === "string" && bridgeName.trim() ? bridgeName.trim() : "tunebox";
      const bridge = global[name];
      if (!bridge || typeof bridge !== "object") return this.getState();

      try {
        if (typeof bridge.getState === "function") {
          const remote = await bridge.getState();
          if (remote && typeof remote === "object") {
            return this.setState(remote);
          }
        }
      } catch (err) {
        return this.setState({
          error: err && err.message ? err.message : "Desktop bridge sync failed"
        });
      }
      return this.getState();
    }

    async fetchCatalog(url, parser) {
      if (!url || typeof global.fetch !== "function") return this.getState();
      this.setState({ loading: true, error: null });
      try {
        const res = await global.fetch(url);
        if (!res.ok) {
          throw new Error("Request failed with status " + res.status);
        }
        const data = await res.json();
        const normalized = typeof parser === "function" ? parser(data) : data;
        const tracks = Array.isArray(normalized)
          ? normalized
          : Array.isArray(normalized && normalized.tracks)
          ? normalized.tracks
          : [];

        this.setTracks(tracks);
        return this.setState({
          loading: false,
          error: null,
          lastSyncedAt: new Date().toISOString()
        });
      } catch (err) {
        return this.setState({
          loading: false,
          error: err && err.message ? err.message : "Failed to load catalog"
        });
      }
    }

    reset() {
      this._state = cloneState(DEFAULT_STATE);
      savePersistedState(this._state);
      this._notify();
      return this.getState();
    }
  }

  const instance = new TuneBoxDesktopStore();
  global.TuneBoxDesktopStore = instance;
})(typeof window !== "undefined" ? window : globalThis);
