'use strict'

const { themeCss } = require('./tokens')
const { nextThemeMode, observeThemeMode } = require('./mode')

const CONSOLE_THEME_CSS = themeCss(['.em-console', '.em-console-launcher'])

/** The console owns the manual preference; a graph tab receives it as a prop. */
function useConsoleTheme(React, rootRef, host) {
  const [mode, setMode] = React.useState('host')
  React.useLayoutEffect(() => observeThemeMode(rootRef.current, { mode, host }), [rootRef, mode, host])
  const cycleTheme = React.useCallback(() => setMode(nextThemeMode), [])
  return { mode, setMode, cycleTheme }
}

module.exports = { CONSOLE_THEME_CSS, useConsoleTheme }
