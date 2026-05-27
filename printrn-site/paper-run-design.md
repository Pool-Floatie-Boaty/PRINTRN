# PRINTRN Paper Run Game Design

Status: superseded by `printr-office-design.md`. This was the earlier arcade runner direction before the pivot to the PRINTRN Office social room.

## Goal

Build a mobile-first retro arcade game inspired by classic Paperboy, but set inside the PRINTRN office. The player is the print intern delivering printer papers to office workers at their desks.

The game should feel like a small 8-bit/16-bit arcade cabinet: punchy, readable, funny, and fast. Visual quality should be closer to the Pool Floatie overlay/banner treatment: pixel art, CRT scanlines, glow, framed screen, and cohesive palette.

## Core Loop

1. Player starts a shift.
2. Intern moves through office lanes while desks, workers, printers, and hazards scroll toward/around them.
3. Player taps one simple control to change lane / move, and one simple control to throw printer paper.
4. Delivering paper to a worker scores points.
5. Missing wastes paper.
6. Hazards reduce time, papers, or score.
7. Shift ends when timer runs out or papers run out.

## Mobile Inputs

Keep inputs very simple:

- Left side tap: change lane / move.
- Right side tap: throw paper.
- Optional swipe later, but the first version should be tap-only.

No virtual joystick. No complex buttons.

## Camera / Layout

Preferred direction: Paperboy-like forward scrolling office aisle.

The game view should show:

- Intern near lower-left / lower-center.
- Office desks and workers approaching in lanes.
- Papers thrown diagonally/sideways toward workers.
- Clear hit zones around desks/workers.

The screen should be fixed aspect ratio and pixel-perfect scaled for mobile.

Suggested internal resolution:

- `320x180` for wide arcade view, or
- `256x224` for more classic vertical arcade framing.

## Visual Style

Retro pixel art, but polished. Avoid primitive rectangle programmer art.

Target:

- 8-bit/16-bit pixel sprites.
- Strong silhouettes.
- Limited palette.
- No anti-aliased edges.
- Funny office details.
- CRT scanlines and mild vignette overlay.
- Neon/glow frame around the playfield.

Use PRINTRN palette:

- Toner black / office dark: `#050816`, `#0F172A`
- Printer purple: `#4F46E5`
- Paper white: `#F8FAFC`
- Warning amber: `#F59E0B`
- Error red: `#EF4444`
- Dim monitor blue/gray: `#94A3B8`

## Sprite Sheet Requirements

Use one transparent PNG sprite sheet.

Recommended grid:

- Tile size: `32x32` for compact arcade.
- Use `48x48` if character detail needs more room.
- Transparent background.
- Pixel-aligned, no blur, no anti-aliasing.
- Consistent spacing.

Suggested layout:

```text
row 0: intern walk / lane movement frames
row 1: intern throw frames
row 2: office workers idle / receive-paper frames
row 3: desks, cubicles, office props
row 4: paper projectile, paper stack, hit/miss effects
row 5: hazards
row 6: UI icons / bonus pickups
```

## Required Sprites

### Intern

- Idle pose.
- Walking / moving, 3-4 frames.
- Throwing paper, 2-3 frames.
- Optional hit/stumble frame.

The intern should wear or imply PRINTRN branding: hat, badge, tie, or printer-office uniform.

### Office Workers

- Worker at desk idle, 2 frames.
- Worker receiving paper / happy, 1-2 frames.
- Optional annoyed/missed frame.

Workers should be clearly readable as targets.

### Props

- Desk.
- Cubicle wall pieces.
- Printer/copier, ideally `2x2` tiles.
- Paper stack.
- Filing cabinet.
- Office plant.
- Monitor.
- Trash bin.

### Hazards

- Coffee spill.
- Rolling office chair.
- Toner box.
- Jammed printer.
- Angry manager / deadline alert, optional.

### Projectiles / Effects

- Flying paper, 2-4 frames.
- Hit sparkle / stamp effect.
- Miss puff / paper scatter.
- Score popup, optional.

## UI / Overlay Direction

The game shell should borrow from the Pool Floatie page overlay style:

- CRT scanlines.
- Flicker layer.
- Vignette.
- Pixel grid / subtle background drift.
- Neon framed screen.
- Dashed outer frame.
- Small bob/glow animation.

HUD should be readable:

- Score.
- Time.
- Papers remaining.

Keep HUD compact and arcade-like.

## Tone

Funny office chaos, not serious combat.

Examples:

- “Shift Start”
- “Paper Delivered”
- “Printer Jam”
- “Missed Desk”
- “Toner Bonus”
- “Manager Approaching”

## Monetization Gate

Production behavior:

- Costs `1000 PRINTRN` per play.
- Payment is a real Solana PRINTRN token transfer.

Current local testing:

- Free-play bypass can be enabled while gameplay/art is being built.

## Implementation Notes

The current rectangle placeholder art should be replaced by sprite rendering.

Likely implementation direction:

- Keep the existing `game.html` page and navigation.
- Keep the payment/free-play gate.
- Replace hand-drawn canvas rectangles with sprite-sheet draw calls.
- Use a lightweight game loop or LittleJS for sprite animation, collisions, spawning, and mobile input.

This game does not need complex pathfinding. It needs scripted arcade movement:

- Workers/desks move along lanes.
- Papers travel in arcs.
- Hazards use simple patterns.
- Hit boxes determine score.
