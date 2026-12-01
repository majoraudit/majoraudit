export interface ZoneBody {
  x: number;
  y: number;
  width: number;
  height: number;
  vx: number;
  vy: number;
  inverseMass: number;
}

export interface ZoneBounds {
  width: number;
  height: number;
}

export const ZONE_INSET = 6;

function contain(body: ZoneBody, bounds: ZoneBounds) {
  const right = Math.max(ZONE_INSET, bounds.width - body.width - ZONE_INSET);
  const bottom = Math.max(ZONE_INSET, bounds.height - body.height - ZONE_INSET);
  if (body.x < ZONE_INSET || body.x > right) body.vx = 0;
  if (body.y < ZONE_INSET || body.y > bottom) body.vy = 0;
  body.x = Math.min(right, Math.max(ZONE_INSET, body.x));
  body.y = Math.min(bottom, Math.max(ZONE_INSET, body.y));
}

function collide(a: ZoneBody, b: ZoneBody) {
  const dx = b.x + b.width / 2 - (a.x + a.width / 2);
  const dy = b.y + b.height / 2 - (a.y + a.height / 2);
  const overlapX = (a.width + b.width) / 2 - Math.abs(dx);
  const overlapY = (a.height + b.height) / 2 - Math.abs(dy);
  const inverseMassSum = a.inverseMass + b.inverseMass;
  if (overlapX <= 0 || overlapY <= 0 || inverseMassSum === 0) return;

  const axis = overlapX < overlapY ? "x" : "y";
  const velocity = axis === "x" ? "vx" : "vy";
  const direction = (axis === "x" ? dx : dy) < 0 ? -1 : 1;
  const correction = Math.min(overlapX, overlapY) * direction / inverseMassSum;
  a[axis] -= correction * a.inverseMass;
  b[axis] += correction * b.inverseMass;

  const closingSpeed = (a[velocity] - b[velocity]) * direction;
  if (closingSpeed <= 0) return;
  const impulse = 1.12 * closingSpeed * direction / inverseMassSum;
  a[velocity] -= impulse * a.inverseMass;
  b[velocity] += impulse * b.inverseMass;
}

export function stepZone(bodies: ZoneBody[], bounds: ZoneBounds, seconds: number) {
  const damping = Math.exp(-11 * seconds);
  for (const body of bodies) {
    body.x += body.vx * seconds;
    body.y += body.vy * seconds;
    body.vx *= damping;
    body.vy *= damping;
    contain(body, bounds);
  }
  // Revisit contacts so a pushed bubble can transfer motion through its neighbors.
  for (let pass = 0; pass < 6; pass++) {
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        collide(bodies[i], bodies[j]);
      }
    }
    for (const body of bodies) contain(body, bounds);
  }
}

export function pullTether(
  anchor: ZoneBody,
  course: ZoneBody,
  restX: number,
  restY: number,
  seconds: number,
) {
  const dx = course.x - anchor.x - restX;
  const dy = course.y - anchor.y - restY;
  // The resting offset fans out neighboring strings. Stretch builds tension
  // while damping lets the course settle after the anchor comes to rest.
  const strength = 82;
  const damping = 6;
  course.vx -= (dx * strength + (course.vx - anchor.vx) * damping) * seconds;
  course.vy -= (dy * strength + (course.vy - anchor.vy) * damping) * seconds;
}
