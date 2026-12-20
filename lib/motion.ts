import { flushSync } from "react-dom";

/** 화면 상태 바꾸기를 View Transition으로 감싼다: 지원하면 이전 화면에서 새 화면으로 이어지듯 바뀐다 */
export function withTransition(fn: () => void) {
  const d = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (!d.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return fn();
  d.startViewTransition(() => flushSync(fn));
}

/** .spot 요소 위에서 커서 위치를 CSS 변수로 넘긴다 (빛·기울기). 지운 함수를 돌려준다 */
export function installSpotlight() {
  let last: HTMLElement | null = null;
  const reset = (el: HTMLElement) => el.style.removeProperty("--tilt");
  const move = (e: PointerEvent) => {
    const el = (e.target as Element | null)?.closest?.(".spot") as HTMLElement | null;
    if (last && last !== el) reset(last);
    last = el;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    el.style.setProperty("--mx", `${x}px`);
    el.style.setProperty("--my", `${y}px`);
    if (el.classList.contains("tilt")) {
      // 등장 애니메이션(transform)과 겹치지 않게 개별 rotate 속성으로 기울인다: 커서 쪽이 살짝 눌린다
      const dx = x / r.width - 0.5, dy = y / r.height - 0.5;
      const deg = Math.min(4, Math.hypot(dx, dy) * 7);
      el.style.setProperty("--tilt", `${-dy.toFixed(3)} ${dx.toFixed(3)} 0 ${deg.toFixed(2)}deg`);
    }
  };
  const leave = () => { if (last) reset(last); last = null; };
  document.addEventListener("pointermove", move, { passive: true });
  document.documentElement.addEventListener("pointerleave", leave);
  return () => { document.removeEventListener("pointermove", move); document.documentElement.removeEventListener("pointerleave", leave); };
}
