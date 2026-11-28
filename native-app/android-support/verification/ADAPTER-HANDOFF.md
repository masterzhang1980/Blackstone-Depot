# Parent / Plato adapter handoff — Android cold bookmarks

No adapter or parent source is modified here and no other chat has been messaged.
The parent can pass this contract to the adapter owner.

The native `getState()` now reads SharedPreferences directly when no service is running and no
operation is queued. It does not instantiate ExoPlayer just to expose the last bookmark.
It returns the last active episodeId, title/channel, fractional-second position/duration, volume,
ended flag and persisted sleep deadline with `loaded:false, paused:true, buffering:false`.
An expired sleep deadline is cleared. This behavior is tested at the storage/snapshot level with
actual SharedPreferences/JSObject interfaces and an in-memory backing store; device restart is
not tested.

When the service is already running, getState binds to it and returns its canonical live state.
When a binding is lost, the playbackState event now retains the saved episode/bookmark with
`loaded:false,paused:true,error:'player_disconnected'` instead of emitting empty metadata/zero time.

Parent adapter items identified by read-only inspection of `src/player-adapter.js`:

1. `refresh()` currently delegates to `apply()`, which drops a snapshot when `_episodeId` is empty.
   Adopt a valid saved episode when there is no newer user selection; otherwise a cold bookmark
   never reaches the UI. Preserve selection/generation checks so a late snapshot cannot replace
   the episode the user just selected.
2. `loaded:false` means audio is unavailable until the parent obtains a fresh ticket and calls
   native load with the saved position. The presence of episodeId/position alone does not permit
   play or seek. Refreshing a bookmark must not autoplay or immediately obtain a token.
3. `load()` currently sends explicit `position:0`. That intentionally starts from the beginning.
   For a cold resume, pass the captured saved position (or omit position for the native per-episode
   bookmark); do not accidentally reset it through the ordinary new-selection path.
4. Gate play/seek on fresh authenticated load, preserve pause during ticket renewal, and mark a
   disconnected snapshot as requiring reload. Continue applying returned command state/events.
5. If the last episode is unpublished/unavailable in the current catalog, keep the UI safe and
   do not play an arbitrary URL or resume a different episode at its stored position.

Parent reports root and Android `loggingBehavior:'none'` configured. The plugin additionally
turns off Capacitor's shared logger at registration using the verified Capacitor 8.6.3 API
`new CapConfig.Builder(context).setLoggingEnabled(false).create()`.
