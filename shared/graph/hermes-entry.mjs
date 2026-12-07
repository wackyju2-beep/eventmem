// Hermes disk plugins are loaded from a blob. The build inlines the shared graph
// modules here; only the host's own React singleton remains an external import.
import * as React from 'react'

/* ATLAS SHARED MODULES */

const Graph = createGraphPage(React)
function apiFor(ctx) {
  return {
    read: () => ctx.rest('/graph'),
    semantic: (body) => ctx.rest('/semantic', { method: 'POST', body }),
    createEvent: (body) => ctx.rest('/events', { method: 'POST', body }),
    deleteEvent: (id) => ctx.rest(`/events/${id}`, { method: 'DELETE' }),
    updateEvent: ({ id, ...body }) => ctx.rest(`/events/${id}`, { method: 'PATCH', body }),
    updateEvents: (body) => ctx.rest('/events/batch', { method: 'POST', body }),
    putEdge: (body) => ctx.rest('/edges', { method: 'PATCH', body }),
    deleteEdge: ({ src, dst, rel }) => ctx.rest(`/edges?${new URLSearchParams({ src, dst, rel })}`, { method: 'DELETE' }),
    savePositions: (body) => ctx.rest('/positions', { method: 'PUT', body }),
    clearPositions: () => ctx.rest('/positions', { method: 'DELETE' }),
  }
}
function GraphPage({ ctx, themeMode, onCycleTheme, intent }) {
  const api = React.useMemo(() => apiFor(ctx), [ctx])
  return React.createElement(Graph, { api, host: 'hermes', themeMode, onCycleTheme, intent })
}

export default {
  id: 'eventmem-graph',
  name: 'eventmem graph',
  description: 'eventmem 的记忆星图，在「记忆后台 → 图谱」中按日期或项目探索。',
  register(ctx) {
    const view = { GraphPage, ctx, version: 1 }
    // Keep the existing, headless Graph tab provider and its independent REST context.
    globalThis.__eventmemGraph = view
    ctx.onDispose(() => {
      if (globalThis.__eventmemGraph === view) delete globalThis.__eventmemGraph
    })
  },
}
