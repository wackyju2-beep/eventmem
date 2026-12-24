/**
 * eventmem / antigravity — "one session, one project", persisted in the daemon.
 *
 * The authority is the daemon's `session_project` table, accessed via
 * `POST /api/mem/session/project`. `SessionStore` holds the local cross-process cache;
 * failures degrade silently to "no inherited project" and mark `projectDirty` for retry.
 */

/**
 * @param {{net: any, cfg: any, store: any, tag: (raw: string) => string, warn: (message: string) => void}} deps
 */
export function makeSticky({ net, cfg, store, tag, warn }) {
  const reason = (error) => (error && error.message ? error.message : String(error))

  return {
    /**
     * Load the session's sticky project (retrying any earlier failed write first).
     * Never throws.
     * @param {string} raw
     * @returns {Promise<string>}
     */
    async ensure(raw) {
      if (!raw) return ''
      const state = store.get(raw)
      if (state.projectDirty) {
        await this.save(raw, state.project)
        const after = store.get(raw)
        if (after.projectDirty) return after.project
      }
      if (state.projectLoaded) return state.project
      store.update(raw, (s) => { s.projectLoaded = true })
      try {
        const data = await net.post(
          '/api/mem/session/project',
          { session: tag(raw) },
          { timeoutMs: cfg.timeoutMs },
        )
        const name = String((data && data.project) || '').trim()
        if (name) {
          store.update(raw, (s) => {
            s.project = name
            s.projectLoaded = true
          })
          return name
        }
        return store.get(raw).project
      } catch (error) {
        store.update(raw, (s) => { s.projectLoaded = false })
        warn(`session project read failed (${reason(error)})`)
        return store.get(raw).project
      }
    },

    /**
     * Persist the session's project (empty string clears it). Never throws.
     * @param {string} raw
     * @param {string} name
     * @returns {Promise<string>}
     */
    async save(raw, name) {
      if (!raw) return ''
      const value = String(name || '').trim()
      store.update(raw, (s) => {
        s.project = value
        s.projectLoaded = true
      })
      try {
        await net.post(
          '/api/mem/session/project',
          { session: tag(raw), project: value || null },
          { timeoutMs: cfg.timeoutMs },
        )
        store.update(raw, (s) => { s.projectDirty = false })
      } catch (error) {
        store.update(raw, (s) => { s.projectDirty = true })
        warn(`session project write failed (${reason(error)})`)
      }
      return value
    },
  }
}
