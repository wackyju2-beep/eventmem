    const Graph = createGraphPage(React)
    const graphApi = {
      read: () => api('mem/graph'),
      semantic: (body) => api('mem/graph/semantic', body),
      createEvent: (body) => api('mem/events', body),
      deleteEvent: (id) => api(`mem/events/${id}/forget`, {}),
      updateEvent: (body) => api('mem/graph/event', body),
      updateEvents: (body) => api('mem/graph/events', body),
      putEdge: (body) => api('mem/graph/edge', body),
      deleteEdge: (body) => api('mem/graph/edge/delete', body),
      savePositions: (body) => api('mem/graph/positions', body),
      clearPositions: () => api('mem/graph/positions/clear', {}),
    }
    // A graph-only render failure must not take the other Console tabs down.
    const GraphBoundary = React.Component ? class extends React.Component {
      constructor(props) { super(props); this.state = { error: null } }
      static getDerivedStateFromError(error) { return { error } }
      render() {
        if (!this.state.error) return this.props.children
        const { t } = this.props
        return h('div', { className: 'emc-section', role: 'alert' },
          h('p', null, t('图谱渲染失败'), '：', String(this.state.error.message || this.state.error)),
          h(Btn, { onClick: () => this.setState({ error: null }) }, t('重试')))
      }
    } : null
