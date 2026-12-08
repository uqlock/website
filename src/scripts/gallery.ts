// A plugin's screenshots: choosing a thumbnail shows it in the large frame. Without this
// script each thumbnail and the large frame link to the image itself.

for (const gallery of document.querySelectorAll<HTMLElement>("[data-gallery]")) {
  const main = gallery.querySelector<HTMLImageElement>("[data-main]");
  const link = gallery.querySelector<HTMLAnchorElement>("[data-main-link]");
  const caption = gallery.querySelector<HTMLElement>("[data-caption]");
  const thumbs = [...gallery.querySelectorAll<HTMLAnchorElement>("[data-thumb]")];
  if (!main || !link || !caption) continue;
  for (const thumb of thumbs) {
    thumb.addEventListener("click", (event) => {
      event.preventDefault();
      main.srcset = thumb.dataset.srcset ?? "";
      main.src = thumb.href;
      main.width = Number(thumb.dataset.width);
      main.height = Number(thumb.dataset.height);
      main.alt = thumb.dataset.caption ?? "";
      link.href = thumb.href;
      caption.textContent = thumb.dataset.caption ?? "";
      for (const other of thumbs) other.removeAttribute("aria-current");
      thumb.setAttribute("aria-current", "true");
    });
  }
}
