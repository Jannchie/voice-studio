export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

let uid = 0;
export const nextId = (prefix: string) => `${prefix}-${++uid}`;

export const decimalsOf = (step: number) => (String(step).split(".")[1] || "").length;
