// Before the first paint: says whether the page may move, so the stylesheet can hold the
// opening's pieces where its animation starts. If the animation never starts (no
// script, a failed load), the stylesheet shows them after a moment anyway.
if (window.matchMedia("(prefers-reduced-motion: no-preference)").matches) {
  document.documentElement.classList.add("motion");
}
