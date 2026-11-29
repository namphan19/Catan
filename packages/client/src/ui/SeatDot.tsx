// A seat's identity mark: a disc in the player colour (PO 2026-11-29: the per-seat emblems are gone,
// the colour is what players recognise). An ink ring and a pale halo keep every colour (ivory too)
// visible on the parchment cards and on the dark HUD alike.
import { playerColor } from './colors';

export function SeatDot({ seat, size = 14, className }: { seat: string; size?: number; className?: string }) {
  return (
    <span
      className={className ? `seat-dot ${className}` : 'seat-dot'}
      style={{ width: size, height: size, background: playerColor(seat) }}
      aria-hidden="true"
    />
  );
}
