// The marketplace page's filters and featured row. The HTML lists every plugin; this only
// hides and reorders the cards (each carries what it is filtered and sorted by in data-*
// attributes, see PluginCard.astro), and keeps the filters in the query string so a
// filtered list can be linked. The featured row scrolls by itself with CSS scroll
// snapping; the buttons here only move it a slide at a time.

const form = document.querySelector<HTMLFormElement>("[data-filters]");
const list = document.querySelector<HTMLElement>("[data-cards]");

if (form && list) {
  const cards = [...list.querySelectorAll<HTMLElement>(".pcard")];
  // The sort menu sits above the list and joins the form through its form attribute.
  const sort = document.querySelector<HTMLSelectElement>('select[name="sort"]');
  const count = document.querySelector<HTMLElement>("[data-count]");
  const empty = document.querySelector<HTMLElement>("[data-empty]");
  const clear = document.querySelector<HTMLButtonElement>("[data-clear]");
  const box = document.querySelector<HTMLDetailsElement>("[data-filters-box]");
  const KEYS = ["q", "sort", "category", "level", "publisher"];

  // On narrow screens the filters start folded above the list.
  if (box && window.matchMedia("(max-width: 899px)").matches) box.open = false;

  const state = () => {
    const values = new FormData(form);
    return {
      q: String(values.get("q") ?? "").trim().toLowerCase(),
      sort: String(values.get("sort") ?? "downloads"),
      categories: values.getAll("category").map(String),
      level: String(values.get("level") ?? ""),
      publishers: values.getAll("publisher").map(String),
    };
  };

  const by: Record<string, (a: HTMLElement, b: HTMLElement) => number> = {
    downloads: (a, b) => Number(b.dataset.downloads) - Number(a.dataset.downloads),
    updated: (a, b) => Number(b.dataset.updated) - Number(a.dataset.updated),
    released: (a, b) => Number(b.dataset.released) - Number(a.dataset.released),
    name: () => 0,
  };

  const apply = () => {
    const s = state();
    let shown = 0;
    for (const card of cards) {
      const d = card.dataset;
      const match =
        (!s.q || (d.search ?? "").includes(s.q)) &&
        (s.categories.length === 0 || (d.categories ?? "").split("|").some((c) => s.categories.includes(c))) &&
        (s.level === "" || Number(d.level) <= Number(s.level)) &&
        (s.publishers.length === 0 || s.publishers.includes(d.publisher ?? ""));
      card.hidden = !match;
      if (match) shown++;
    }
    const sorted = [...cards].sort((a, b) => by[s.sort]?.(a, b) || (a.dataset.name ?? "").localeCompare(b.dataset.name ?? ""));
    list.append(...sorted);
    if (count) count.textContent = `${shown} ${shown === 1 ? "plugin" : "plugins"}`;
    if (empty) empty.hidden = shown > 0;
    const filtered = s.q !== "" || s.categories.length > 0 || s.level !== "" || s.publishers.length > 0;
    if (clear) clear.hidden = !filtered && s.sort === "downloads";

    const query = new URLSearchParams();
    if (s.q) query.set("q", s.q);
    if (s.sort !== "downloads") query.set("sort", s.sort);
    for (const c of s.categories) query.append("category", c);
    if (s.level) query.set("level", s.level);
    for (const p of s.publishers) query.append("publisher", p);
    const search = query.toString();
    history.replaceState(null, "", `${location.pathname}${search ? `?${search}` : ""}${location.hash}`);
  };

  // The filters a link names, applied once; unknown names and values are ignored.
  const params = new URLSearchParams(location.search);
  for (const key of KEYS) {
    const values = params.getAll(key);
    if (values.length === 0) continue;
    if (key === "sort" && sort) {
      if ([...sort.options].some((o) => o.value === values[0])) sort.value = values[0];
      continue;
    }
    for (const field of form.querySelectorAll<HTMLInputElement>(`input[name="${key}"]`)) {
      if (field.type === "search") field.value = values[0];
      else field.checked = values.includes(field.value);
    }
  }

  form.addEventListener("input", apply);
  sort?.addEventListener("change", apply);
  form.addEventListener("submit", (event) => event.preventDefault());
  clear?.addEventListener("click", () => {
    form.reset();
    apply();
  });
  apply();
}

const carousel = document.querySelector<HTMLElement>("[data-carousel]");
const track = carousel?.querySelector<HTMLElement>("[data-track]");
if (carousel && track && track.children.length > 1) {
  const nav = carousel.querySelector<HTMLElement>("[data-nav]");
  const prev = carousel.querySelector<HTMLButtonElement>("[data-prev]");
  const next = carousel.querySelector<HTMLButtonElement>("[data-next]");
  const slides = [...track.children] as HTMLElement[];
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (nav) nav.hidden = false;

  const current = () => {
    const left = track.scrollLeft;
    return slides.reduce((best, slide, i) => (Math.abs(slide.offsetLeft - track.offsetLeft - left) < Math.abs(slides[best].offsetLeft - track.offsetLeft - left) ? i : best), 0);
  };
  const go = (i: number) => {
    const slide = slides[Math.max(0, Math.min(slides.length - 1, i))];
    track.scrollTo({ left: slide.offsetLeft - track.offsetLeft, behavior: reduced ? "auto" : "smooth" });
  };
  const update = () => {
    const i = current();
    if (prev) prev.disabled = i === 0;
    if (next) next.disabled = i === slides.length - 1;
  };
  prev?.addEventListener("click", () => go(current() - 1));
  next?.addEventListener("click", () => go(current() + 1));
  track.addEventListener("scroll", () => window.requestAnimationFrame(update), { passive: true });
  update();
}
