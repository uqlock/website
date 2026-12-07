// The home page's motion: GSAP with ScrollTrigger and DrawSVG, moving only what the HTML
// already holds. Everything that moves runs inside gsap.matchMedia(), so with
// prefers-reduced-motion: reduce nothing is set up and the page stays the still layout
// the stylesheet draws. On wide screens one tab travels through the day as a fixed
// layer that follows the place it belongs in each part ([data-anchor]); on narrow ones
// each part shows its own copy and the changes are crossfades. Only transforms, opacity
// and clip-path are animated; the is-* and travels classes switch layouts, and are
// removed when the conditions stop matching.

import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { DrawSVGPlugin } from "gsap/DrawSVGPlugin";
import { paintGrounds } from "./grounds";

gsap.registerPlugin(ScrollTrigger, DrawSVGPlugin);

const root = document.documentElement;
const $ = <T extends Element = HTMLElement>(selector: string, scope: ParentNode = document) => scope.querySelector<T>(selector);
const $$ = <T extends Element = HTMLElement>(selector: string, scope: ParentNode = document) => [...scope.querySelectorAll<T>(selector)];
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

paintGrounds(window.matchMedia("(prefers-reduced-motion: reduce)").matches);

// The night's texture: the sealed bytes the page carries once, repeated to fill it.
for (const el of $$(".bytes")) el.textContent = Array(14).fill(el.dataset.bytes ?? "").join(" ");

function opening(wide: boolean) {
  const tl = gsap.timeline({ defaults: { ease: "power3.out" } });
  tl.set(".hero__logo", { opacity: 1 })
    .fromTo(".hero .logo__arc", { drawSVG: "0%" }, { drawSVG: "100%", duration: 1.1, stagger: 0.14, ease: "power2.inOut" })
    .fromTo(".hero .logo__letter", { opacity: 0 }, { opacity: 1, duration: 0.5, stagger: 0.05 }, "-=0.55")
    .fromTo(".hero .logo__word", { x: -30 }, { x: 0, duration: 0.9 }, "<")
    .fromTo(".hero h1 .w > span", { yPercent: 110, opacity: 1 }, { yPercent: 0, duration: 0.9, stagger: 0.05 }, "-=0.6")
    .fromTo([".hero .lead", ".hero .btn-row", ".hero__meta"], { opacity: 0, y: 16 }, { opacity: 1, y: 0, duration: 0.8, stagger: 0.08 }, "-=0.6")
    .fromTo(".hero__art", { opacity: 0, y: wide ? 60 : 30 }, { opacity: 1, y: 0, duration: 1.3 }, "-=1.1");
}

/** The light behind the page: morning, then dusk towards the evening, then morning again. */
function sky() {
  const morning = $(".sky__morning");
  const dusk = $(".sky__dusk");
  gsap.set(morning, { opacity: 1 });
  gsap.timeline({ scrollTrigger: { trigger: ".day", start: "top bottom", end: "bottom top", scrub: 1 } }).to(morning, { opacity: 0, ease: "none" });
  gsap.timeline({ scrollTrigger: { trigger: ".plugins", start: "center center", end: () => `+=${($(".evening")?.offsetHeight ?? 0) + window.innerHeight}`, scrub: 1 } })
    .fromTo(dusk, { opacity: 0 }, { opacity: 1, ease: "none" });
  gsap.timeline({ scrollTrigger: { trigger: ".morning", start: "top bottom", end: "center center", scrub: 1 } })
    .to(dusk, { opacity: 0, ease: "none" }, 0)
    .to(morning, { opacity: 1, ease: "none" }, 0);
}

/** The day: the sidebar a minute later, and the brand's arcs fading over it like a signal. */
function day(wide: boolean, progress: { rest: number }) {
  const section = $(".day");
  if (!section) return;
  const tl = gsap.timeline({
    defaults: { ease: "none" },
    scrollTrigger: wide
      ? { trigger: section, start: "top top", end: "+=110%", pin: true, scrub: 0.8, onUpdate: (self) => { progress.rest = self.progress; } }
      : { trigger: ".day__art", start: "top 70%", end: "bottom 40%", scrub: 0.8, onUpdate: (self) => { progress.rest = self.progress; } },
  });
  tl.fromTo(".day .shot--asleep", { opacity: 0 }, { opacity: 1, duration: 1 }, 0.2)
    .fromTo(".signal .logo__a3", { opacity: 1 }, { opacity: 0.12, duration: 0.3 }, 0.2)
    .fromTo(".signal .logo__a2", { opacity: 1 }, { opacity: 0.12, duration: 0.3 }, 0.5)
    .fromTo(".signal .logo__a1", { opacity: 1 }, { opacity: 0.12, duration: 0.3 }, 0.8)
    .to({}, { duration: 0.2 });
  gsap.fromTo(".day .beat__text > *", { opacity: 0, y: 24 }, { opacity: 1, y: 0, stagger: 0.1, duration: 0.8, ease: "power3.out", scrollTrigger: { trigger: section, start: "top 70%" } });
}

/** One tab, "Four days in Lisbon", follows its place through the day. */
function traveller(progress: { leave: number; rest: number; back: number }, cleanups: (() => void)[]) {
  const keep = $(".keep");
  const anchors = Object.fromEntries($$("[data-anchor]").map((a) => [a.dataset.anchor ?? "", a]));
  if (!keep || !anchors.hero || !anchors.day || !anchors.night || !anchors.end) return;
  root.classList.add("travels");
  cleanups.push(() => root.classList.remove("travels"));
  const pictures = $$("picture", keep);
  const night = $(".night");
  const heroArt = $(".hero__art");
  const width = 264;
  ScrollTrigger.create({ trigger: ".day", start: "top bottom", end: "top top", onUpdate: (self) => { progress.leave = self.progress; } });
  ScrollTrigger.create({ trigger: ".morning", start: "top bottom", end: "center center", onUpdate: (self) => { progress.back = self.progress; } });
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const ease = gsap.parseEase("power2.inOut");
  // The next morning's window comes in around the tab once it has landed on its own row,
  // so the two never show the same row twice.
  const endShot = $(".morning__shot picture");
  const LAND = 0.75;
  const update = () => {
    const box = (name: string) => anchors[name].getBoundingClientRect();
    const flight = clamp01(progress.back / LAND);
    const arrived = clamp01((progress.back - LAND) / (1 - LAND));
    let r: { left: number; top: number; width: number };
    if (progress.back > 0) {
      const a = box("night"), b = box("end"), t = ease(flight);
      r = { left: lerp(a.left, b.left, t), top: lerp(a.top, b.top, t), width: lerp(a.width, b.width, t) };
    } else if (night && night.getBoundingClientRect().top < window.innerHeight) {
      r = box("night");
    } else if (progress.leave < 1) {
      const a = box("hero"), b = box("day"), t = ease(progress.leave);
      r = { left: lerp(a.left, b.left, t), top: lerp(a.top, b.top, t), width: lerp(a.width, b.width, t) };
    } else {
      r = box("day");
    }
    // Until the tab leaves, it shows only as much as the screenshot it sits on.
    // Once the window is back in full, the tab is the window's own row again.
    const shown = progress.leave > 0 ? (arrived < 1 ? 1 : 0) : Number(gsap.getProperty(heroArt, "opacity"));
    gsap.set(keep, { x: r.left, y: r.top, scale: r.width / width, opacity: shown });
    gsap.set(endShot, { opacity: arrived });
    // 0 selected in the morning, 1 in the background, 2 asleep, 3 as it was left.
    const stage = progress.leave + progress.rest + flight;
    gsap.set(pictures[0], { opacity: clamp01(1 - stage) + clamp01(stage - 2) });
    gsap.set(pictures[1], { opacity: clamp01(1 - Math.abs(stage - 1)) });
    gsap.set(pictures[2], { opacity: clamp01(1 - Math.abs(stage - 2)) });
  };
  gsap.ticker.add(update);
  cleanups.push(() => { gsap.ticker.remove(update); gsap.set(keep, { clearProps: "all" }); [...pictures, endShot].forEach((p) => gsap.set(p, { clearProps: "opacity" })); });
}

/** Plugins: the install card's rows lit one by one, as the steps beside it are read. */
const ROWS: Record<string, [number, number]> = {
  low: [28.2, 60.2],
  medium: [40.4, 38.4],
  critical: [62.3, 23.4],
  risk: [21.4, 72.3],
};
const spotAt = (row: string) => `inset(${ROWS[row][0]}% 4% ${ROWS[row][1]}% 4% round 12px)`;

function plugins(wide: boolean, cleanups: (() => void)[]) {
  const section = $(".plugins");
  if (!section) return;
  section.classList.add("is-lit");
  cleanups.push(() => section.classList.remove("is-lit"));
  const steps = $$(".plugins__step", section);
  const order = steps.map((s) => s.dataset.row ?? "low");
  const light = (index: number) => steps.forEach((s, i) => s.classList.toggle("is-on", i === index));
  cleanups.push(() => steps.forEach((s) => s.classList.remove("is-on")));
  light(0);
  const onUpdate = (self: ScrollTrigger) => light(Math.min(order.length - 1, Math.floor(self.progress * order.length)));
  const tl = gsap.timeline({
    defaults: { ease: "power2.inOut" },
    scrollTrigger: wide
      ? { trigger: ".plugins__grid", start: "center center", end: "+=160%", pin: true, scrub: 0.8, onUpdate }
      : { trigger: ".card-shot", start: "top 65%", end: "bottom 35%", scrub: 0.8, onUpdate },
  });
  tl.set(".card-shot__spot", { clipPath: spotAt(order[0]) });
  order.slice(1).forEach((row) => tl.to(".card-shot__spot", { clipPath: spotAt(row), duration: 1 }).to({}, { duration: 0.4 }));
  gsap.fromTo(".plugins__after > *", { opacity: 0, y: 36 }, { opacity: 1, y: 0, stagger: 0.12, duration: 0.9, ease: "power3.out", scrollTrigger: { trigger: ".plugins__after", start: "top 80%" } });
}

/** Evening: the arcs draw in around what you keep. */
function evening() {
  gsap.fromTo(".seal path", { drawSVG: "0%" }, { drawSVG: "100%", stagger: 0.15, ease: "none", scrollTrigger: { trigger: ".evening", start: "top 75%", end: "center center", scrub: 0.8 } });
  gsap.fromTo(".evening .beat__text > *", { opacity: 0, y: 24 }, { opacity: 1, y: 0, stagger: 0.1, duration: 0.8, ease: "power3.out", scrollTrigger: { trigger: ".evening", start: "top 65%" } });
}

/** Night: the arcs close into rings around the tab, over a blur of what is kept sealed. */
function night() {
  const tl = gsap.timeline({ defaults: { ease: "none" }, scrollTrigger: { trigger: ".night", start: "top 80%", end: "bottom 60%", scrub: 0.8 } });
  tl.fromTo(".vault__ring path", { drawSVG: "0% 25%" }, { drawSVG: "0% 100%", stagger: 0.12, duration: 1 }, 0)
    .fromTo(".bytes", { opacity: 0 }, { opacity: 0.22, duration: 0.6 }, 0.2);
  gsap.fromTo(".night__grid > div:first-child > *", { opacity: 0, y: 24 }, { opacity: 1, y: 0, stagger: 0.15, duration: 0.9, ease: "power3.out", scrollTrigger: { trigger: ".night", start: "top 60%" } });
}

/** The next morning: the mark again. */
function morning() {
  gsap.fromTo(".morning .logo__arc", { drawSVG: "0%" }, { drawSVG: "100%", stagger: 0.14, ease: "none", scrollTrigger: { trigger: ".morning", start: "top 80%", end: "top 30%", scrub: 0.8 } });
  gsap.fromTo([".morning .title", ".morning .btn-row"], { opacity: 0, y: 24 }, { opacity: 1, y: 0, stagger: 0.12, duration: 0.9, ease: "power3.out", scrollTrigger: { trigger: ".morning", start: "top 60%" } });
}

function quiet() {
  for (const sel of [".engine", ".also", ".faq"]) {
    gsap.fromTo(`${sel} .wrap > *`, { opacity: 0, y: 28 }, { opacity: 1, y: 0, stagger: 0.1, duration: 0.8, ease: "power3.out", scrollTrigger: { trigger: sel, start: "top 75%" } });
  }
}

const mm = gsap.matchMedia();
mm.add(
  {
    wide: "(min-width: 900px) and (prefers-reduced-motion: no-preference)",
    narrow: "(max-width: 899px) and (prefers-reduced-motion: no-preference)",
  },
  (context) => {
    const wide = Boolean(context.conditions?.wide);
    const cleanups: (() => void)[] = [];
    const progress = { leave: 0, rest: 0, back: 0 };
    root.classList.add("motion-ready");
    opening(wide);
    sky();
    day(wide, progress);
    plugins(wide, cleanups);
    evening();
    night();
    morning();
    quiet();
    if (wide) traveller(progress, cleanups);
    // Heights change once the font arrives: measure the pins again then.
    document.fonts?.ready.then(() => ScrollTrigger.refresh());
    return () => cleanups.forEach((undo) => undo());
  },
);
