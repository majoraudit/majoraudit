import { useLayoutEffect, useRef } from "react";
import type { AuditResult } from "@/api/majors";
import type { MQLQueryFile } from "@/types/schema/mql/mql";
import { groupRequirements } from "@/utils/groupRequirements";
import { pullTether, stepZone, type ZoneBody } from "./requirementsZonePhysics";

interface Bubble extends ZoneBody {
  element: HTMLElement;
  originX: number;
  originY: number;
}

interface Tether {
  anchor: Bubble;
  course: Bubble;
  line: HTMLElement;
  originX: number;
  originY: number;
  restX: number;
  restY: number;
}

function layoutPosition(element: HTMLElement, scene: HTMLElement) {
  let x = 0;
  let y = 0;
  for (let node: HTMLElement | null = element; node && node !== scene; node = node.offsetParent as HTMLElement | null) {
    x += node.offsetLeft;
    y += node.offsetTop;
  }
  return { x, y };
}

function renderTether({ anchor, course, line, originX, originY }: Tether) {
  const x = anchor.x + anchor.width / 2;
  const y = anchor.y + anchor.height / 2;
  const dx = course.x + course.width / 2 - x;
  const dy = course.y + course.height / 2 - y;
  line.style.width = `${Math.hypot(dx, dy)}px`;
  line.style.transform = `translate(${x - originX}px, ${y - originY}px) rotate(${Math.atan2(dy, dx)}rad)`;
}

interface Drag {
  bubble: Bubble;
  pointerId: number;
  offsetX: number;
  offsetY: number;
  clientX: number;
  clientY: number;
}

const KEY_DIRECTIONS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

function renderBubble(bubble: Bubble) {
  bubble.element.style.translate =
    `${bubble.x - bubble.originX}px ${bubble.y - bubble.originY}px`;
}

export default function RequirementsZone({
  mqlData,
  auditResult,
}: {
  mqlData: MQLQueryFile;
  auditResult: AuditResult | null;
}) {
  const sceneRef = useRef<HTMLDivElement>(null);
  const items = groupRequirements(mqlData.requirements, mqlData.choices);
  const auditById = new Map(auditResult?.per_requirement.map((audit) => [audit.requirement_id, audit]));

  useLayoutEffect(() => {
    const currentScene = sceneRef.current;
    if (!currentScene) return;
    const scene = currentScene;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let bubbles: Bubble[] = [];
    let tethers: Tether[] = [];
    let bounds = { width: 0, height: 0 };
    let drag: Drag | undefined;
    let frame = 0;
    let previousTime = 0;

    function wake() {
      if (frame) return;
      previousTime = performance.now();
      frame = requestAnimationFrame(tick);
    }

    function tick(time: number) {
      frame = 0;
      const elapsed = Math.max(0, Math.min((time - previousTime) / 1000, 1 / 30));
      previousTime = time;
      const rect = drag && scene.getBoundingClientRect();

      // Small steps keep fast drags from skipping over nearby bubbles.
      const steps = Math.max(1, Math.ceil(elapsed * 120));
      for (let i = 0; i < steps; i++) {
        if (drag && rect) {
          const { bubble } = drag;
          const targetX = drag.clientX - rect.left - drag.offsetX;
          const targetY = drag.clientY - rect.top - drag.offsetY;
          bubble.vx = Math.max(-1800, Math.min(1800, (targetX - bubble.x) * 55));
          bubble.vy = Math.max(-1800, Math.min(1800, (targetY - bubble.y) * 55));
        }
        const seconds = elapsed / steps;
        for (const { anchor, course, restX, restY } of tethers) {
          pullTether(anchor, course, restX, restY, seconds);
        }
        stepZone(bubbles, bounds, seconds);
      }
      bubbles.forEach(renderBubble);
      tethers.forEach(renderTether);
      if (drag || bubbles.some(({ vx, vy }) => Math.hypot(vx, vy) > 2)) {
        frame = requestAnimationFrame(tick);
      } else {
        for (const bubble of bubbles) bubble.vx = bubble.vy = 0;
      }
    }

    function stopDrag() {
      if (!drag) return;
      const { bubble, pointerId } = drag;
      drag = undefined;
      bubble.inverseMass = 1;
      const carry = reducedMotion.matches ? 0 : 0.18;
      bubble.vx *= carry;
      bubble.vy *= carry;
      delete bubble.element.dataset.dragging;
      if (bubble.element.hasPointerCapture(pointerId)) {
        bubble.element.releasePointerCapture(pointerId);
      }
    }

    function measure() {
      const width = scene.clientWidth;
      const height = scene.clientHeight;
      const layout = [...scene.querySelectorAll<HTMLElement>("[data-zone-body]")].map((element) => {
        const { x: originX, y: originY } = layoutPosition(element, scene);
        return { element, originX, originY, width: element.offsetWidth, height: element.offsetHeight };
      });
      if (width === bounds.width && height === bounds.height && layout.length === bubbles.length &&
        layout.every((box, index) => {
          const bubble = bubbles[index];
          return box.element === bubble.element && box.originX === bubble.originX &&
            box.originY === bubble.originY && box.width === bubble.width && box.height === bubble.height;
        })) return;

      stopDrag();
      cancelAnimationFrame(frame);
      frame = 0;
      bounds = { width, height };
      const previous = new Map(bubbles.map((body) => [body.element, body]));
      bubbles = width ? layout.map((box) => {
        const prior = previous.get(box.element);
        const x = box.originX + (prior ? prior.x - prior.originX : 0);
        const y = box.originY + (prior ? prior.y - prior.originY : 0);
        return { ...box, x, y, vx: 0, vy: 0, inverseMass: 1 };
      }) : [];
      const byElement = new Map(bubbles.map((body) => [body.element, body]));
      tethers = [];
      for (const course of bubbles) {
        if (course.element.dataset.zoneBody !== "course") continue;
        const line = course.element.previousElementSibling as HTMLElement;
        const handle = course.element.closest("[data-requirement-bubble]")?.querySelector<HTMLElement>("button");
        const anchor = handle && byElement.get(handle);
        if (!anchor) continue;
        const { x: originX, y: originY } = layoutPosition(line, scene);
        tethers.push({
          anchor, course, line, originX, originY,
          restX: course.originX - anchor.originX,
          restY: course.originY - anchor.originY,
        });
      }
      stepZone(bubbles, bounds, 0);
      bubbles.forEach(renderBubble);
      tethers.forEach(renderTether);
      if (bubbles.length) wake();
    }

    function startDrag(event: PointerEvent) {
      if (event.button !== 0 || drag) return;
      if (!(event.target instanceof HTMLButtonElement)) return;
      const bubble = bubbles.find(({ element }) => element === event.target);
      if (!bubble) return;

      const rect = bubble.element.getBoundingClientRect();
      drag = {
        bubble, pointerId: event.pointerId,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top,
        clientX: event.clientX, clientY: event.clientY,
      };
      bubble.inverseMass = 0.35;
      bubble.element.setPointerCapture(event.pointerId);
      bubble.element.dataset.dragging = "";
      wake();
    }

    function moveDrag(event: PointerEvent) {
      if (!drag || drag.pointerId !== event.pointerId) return;
      drag.clientX = event.clientX;
      drag.clientY = event.clientY;
    }

    function endDrag(event: PointerEvent) {
      if (drag?.pointerId === event.pointerId) stopDrag();
    }

    function moveWithKeyboard(event: KeyboardEvent) {
      const direction = KEY_DIRECTIONS[event.key];
      if (!Array.isArray(direction) || drag) return;
      if (!(event.target instanceof HTMLButtonElement)) return;
      const bubble = bubbles.find(({ element }) => element === event.target);
      if (!bubble) return;
      event.preventDefault();
      bubble.vx = direction[0] * 220;
      bubble.vy = direction[1] * 220;
      wake();
    }

    const observer = new ResizeObserver(measure);
    function observeLayout() {
      observer.disconnect();
      observer.observe(scene);
      scene.querySelectorAll("[data-zone-body]").forEach((element) => observer.observe(element));
      measure();
    }
    observeLayout();
    const mutations = new MutationObserver(observeLayout);
    mutations.observe(scene, { childList: true, subtree: true });
    scene.addEventListener("pointerdown", startDrag);
    window.addEventListener("pointermove", moveDrag);
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);
    window.addEventListener("blur", stopDrag);
    scene.addEventListener("keydown", moveWithKeyboard);

    return () => {
      mutations.disconnect();
      observer.disconnect();
      stopDrag();
      cancelAnimationFrame(frame);
      scene.removeEventListener("pointerdown", startDrag);
      window.removeEventListener("pointermove", moveDrag);
      window.removeEventListener("pointerup", endDrag);
      window.removeEventListener("pointercancel", endDrag);
      window.removeEventListener("blur", stopDrag);
      scene.removeEventListener("keydown", moveWithKeyboard);
    };
  }, [mqlData]);

  if (!items.length) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-gray-400">
        No requirements available.
      </div>
    );
  }

  return (
    <section aria-label="Requirements zone" className="min-h-0 flex-1 overflow-auto">
      <div
        ref={sceneRef}
        className="relative isolate grid min-h-full grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] content-center items-center gap-5 overflow-hidden p-4"
      >
        {items.map((item, index) => {
          const requirements = item.kind === "choice" ? item.branches : [item.requirement];
          const name = item.kind === "choice" ? item.description :
            item.requirement.meta?.description ?? item.requirement.description ??
              item.requirement.meta?.id ?? "Requirement";
          const audits = requirements.flatMap((requirement) => {
            const audit = auditById.get(requirement.requirement_id ?? requirement.meta?.id ?? "");
            return audit ? [audit] : [];
          });
          const matchedAudits = item.kind === "choice" ? audits.filter((audit) => audit.active) : audits;
          const satisfied = matchedAudits.some((audit) => audit.satisfied);
          const courses = [...new Set(matchedAudits.flatMap((audit) => audit.selected.map((course) => course.course_id)))];
          const status = audits.length ? satisfied ? "Satisfied" : "Unsatisfied" : undefined;
          const color = !status ? "border-gray-200 bg-white text-gray-800"
            : satisfied ? "border-green-300 bg-green-50 text-green-900"
              : "border-red-300 bg-red-50 text-red-900";
          const courseRows = Array.from({ length: Math.ceil(courses.length / 2) }, (_, row) =>
            courses.slice(row * 2, row * 2 + 2),
          );
          return (
            <div
              key={`${item.id}:${index}`}
              data-requirement-bubble
              className="relative w-full max-w-52 justify-self-center select-none"
            >
              <button
                type="button"
                data-zone-body="requirement"
                aria-label={status ? `${name}, ${status}` : undefined}
                aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight"
                className={`relative z-2 min-h-12 w-full cursor-grab touch-none data-dragging:cursor-grabbing data-dragging:z-20 focus-visible:z-10 break-words rounded-full border px-5 py-3 text-center text-sm font-medium shadow-sm focus-visible:outline-2 focus-visible:outline-blue-500 ${color}`}
              >
                {name}
              </button>
              {courseRows.length > 0 && (
                <div aria-label="Matched courses" role="group" className="relative">
                  {courseRows.map((row) => (
                    <div key={row[0]} className="flex justify-center">
                      {row.map((course) => (
                        <div key={course} className="relative flex w-1/2 justify-center pt-5">
                          <span aria-hidden="true" className="pointer-events-none absolute top-0 left-0 h-px origin-left bg-green-400" />
                          <span data-zone-body="course" className="relative z-1 rounded-full border border-green-300 bg-green-50 px-2 py-1 text-center font-mono text-xs font-medium text-green-800">
                            {course}
                          </span>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
