// The keyboard shrinks the web view, and rows measured then would reflow the layout for good. Kept across pages, so one mounted with the keyboard up knows the full height.
const fullHeight = { width: 0, height: 0 }

export function isWindowFullHeight() {
  if (window.innerWidth !== fullHeight.width)
    Object.assign(fullHeight, { width: window.innerWidth, height: 0 })
  fullHeight.height = Math.max(fullHeight.height, window.innerHeight)
  return window.innerHeight === fullHeight.height
}
