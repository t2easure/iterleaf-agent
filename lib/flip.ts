"use client";
import { useLayoutEffect, useRef, type RefObject } from "react";

// FLIP (First-Last-Invert-Play): 목록이 바뀌면 [data-flip] 요소가 원래 자리에서 새 자리로 미끄러져 간다.
// 새로 생긴 것은 살짝 떠오르고, 자리가 바뀐 것은 flash 옵션이면 잠깐 테두리가 빛나 "여기가 바뀌었다"를 알린다.
// 위치는 감싸는 요소 기준이라 스크롤과 상관없다. 움직임 줄이기를 켜면 아무것도 하지 않는다.
const css = (v: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

export function useFlip(ref: RefObject<HTMLElement | null>, key: unknown, opts: { flash?: boolean; long?: boolean } = {}) {
  const prev = useRef<Map<string, { x: number; y: number; group?: string }>>(new Map());
  const lastKey = useRef<unknown>(undefined);
  const ready = useRef(false);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const base = root.getBoundingClientRect();
    const now = new Map<string, { x: number; y: number; group?: string }>();
    const changed = ready.current && key !== lastKey.current && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dur = parseFloat(css(opts.long ? "--dur-l" : "--dur-m")) || 320;
    const ease = css("--ease-in-out") || "ease";
    for (const el of root.querySelectorAll<HTMLElement>("[data-flip]")) {
      const r = el.getBoundingClientRect();
      const pos = { x: r.left - base.left, y: r.top - base.top, group: el.dataset.flipGroup }; // group: 예) 날짜. 다른 묶음으로 옮겨 갔을 때만 강조
      now.set(el.dataset.flip!, pos);
      if (!changed) continue;
      const old = prev.current.get(el.dataset.flip!);
      if (!old) {
        el.animate([{ opacity: 0, transform: "translateY(6px) scale(.97)" }, { opacity: 1, transform: "none" }], { duration: dur, easing: css("--ease-out") });
        if (opts.flash) flash(el, dur);
        continue;
      }
      const dx = old.x - pos.x, dy = old.y - pos.y;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      el.animate([{ transform: `translate(${dx}px, ${dy}px)`, zIndex: 5 }, { transform: "none", zIndex: 5 }], { duration: dur, easing: ease });
      if (opts.flash && old.group !== pos.group) flash(el, dur);
    }
    prev.current = now;
    lastKey.current = key;
    ready.current = true;
  });
}

function flash(el: HTMLElement, after: number) {
  const c = css("--color-accent") || "#6253dc";
  el.animate([{ boxShadow: `0 0 0 2px ${c}` }, { boxShadow: `0 0 0 2px ${c}`, offset: 0.35 }, { boxShadow: "0 0 0 2px transparent" }], { duration: 1400, delay: after * 0.6, easing: "ease-out" });
}
