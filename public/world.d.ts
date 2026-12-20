// Types for the drawing code the server shares with the browser.
export interface Ctx2D {
  fillStyle: string;
  fillRect(x: number, y: number, w: number, h: number): void;
}
export function drawBackground(ctx: Ctx2D, map: unknown, houses: unknown[]): void;
export function drawNight(ctx: Ctx2D, map: unknown, houses: unknown[], people: unknown[], dark: number): void;
export function drawPerson(ctx: Ctx2D, look: unknown, stage: string, x: number, y: number, opts?: { step?: number; facing?: number }): void;
export function darkness(hour: number): number;
export function spot(map: unknown, houses: unknown[], person: unknown, place: string): { x: number; y: number };
