// The keyboard shrinks the web view, and rows measured then would reflow the layout for good. Kept across pages, so one mounted with the keyboard up knows the full height.
// A full-screen Mini App hides the system bars and leaves the web view taller until it closes, so a window shorter than that by no more than the bars still counts.
const SYSTEM_BARS_PX = 96
const fullHeight = { width: 0, height: 0 }

export function isWindowFullHeight() {
  if (window.innerWidth !== fullHeight.width)
    Object.assign(fullHeight, { width: window.innerWidth, height: 0 })
  fullHeight.height = Math.max(fullHeight.height, window.innerHeight)
  return window.innerHeight >= fullHeight.height - SYSTEM_BARS_PX
}
