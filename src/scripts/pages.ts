// Inner pages: the heading rises in, then each block as it comes into view. With
// prefers-reduced-motion: reduce nothing is set up and the page is as the HTML draws it.

import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

gsap.registerPlugin(ScrollTrigger);

gsap.matchMedia().add("(prefers-reduced-motion: no-preference)", () => {
  document.documentElement.classList.add("motion-ready");
  gsap.fromTo(".page-head .wrap > *", { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: 0.8, stagger: 0.07, ease: "power3.out" });
  for (const block of document.querySelectorAll(".block")) {
    gsap.fromTo(block.querySelectorAll(".wrap > *, .cards > *"), { opacity: 0, y: 32 }, {
      opacity: 1, y: 0, duration: 0.8, stagger: 0.06, ease: "power3.out",
      scrollTrigger: { trigger: block, start: "top 85%" },
    });
  }
});
