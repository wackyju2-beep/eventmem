import { createElement, Fragment } from 'react'
export { Fragment }
export function jsx(type, props, key) {
  return createElement(type, key === undefined ? props : { ...props, key })
}
// JSX runtime's static children are variadic in createElement, not a list
// that React should ask callers to key. Nested dynamic arrays still need keys.
export function jsxs(type, props, key) {
  const { children, ...rest } = props
  return createElement(type, key === undefined ? rest : { ...rest, key }, ...children)
}
