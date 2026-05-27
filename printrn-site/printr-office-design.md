# PRINTRN Office Game Design

## Product Direction

Build a modern, high-quality social game room on the PRINTRN website. The reference is closer to Club Penguin / Habbo / old handheld social games than an arcade runner.

The first version is one shared office room where users enter with an X handle, walk around, and talk through chat bubbles above their character.

## First Playable Version

The first build should prove the social loop:

1. User connects a Solana wallet.
2. Server checks whether the wallet has a PRINTRN badge or at least `$10` worth of PRINTRN held/staked.
3. Eligible user appears in the shared Printr Office.
4. User walks with four-direction controls.
5. User chats.
6. Chat appears in the side chat and as a speech bubble above the character.
7. Other users in the room see the movement and chat live.

This replaces the Paperboy-style paper delivery game as the main direction.

## Controls

Keep controls simple and old-school.

- Mobile: four on-screen movement buttons plus chat.
- Desktop: arrow keys / WASD plus chat.
- No virtual joystick.
- No complex gestures.
- Later: nearby objects can be clicked/tapped once the player walks close enough.

The feel should be Gameboy-simple: walk up, down, left, right, then talk.

## Room Design

Start with one scene: the main PRINTRN office.

Required areas:

- Spawn / entrance area.
- Desks and computers.
- Printer/copier station.
- Meeting table.
- Shop counter placeholder.
- Staking/badge terminal placeholder.
- Project character hangout spots.

The room should work on desktop and mobile. Mobile should show a scrollable or fitted room with controls always reachable.

## Character System

There are two character classes:

1. Normal users: intern base character.
2. Project handles: unique project characters tied to specific X handles.

Examples:

- `@printrn`: PRINTRN official character.
- `@cheeto`: yellow/orange Cheeto-themed character.
- `@ket`: KET-themed character.

For the MVP, project characters can be special colorways or simple custom skins. Full custom bodies can come later.

## Customization Direction

Start simple:

- Base intern body.
- Shirt color.
- Pants color.
- Hat color.
- Badge/accessory.
- Optional project shirt/logo.

Later:

- Paid clothing.
- Paid furniture.
- Paid effects.
- Holder-only cosmetics.
- Project-specific unlocks.

This keeps art production realistic while still leaving many places to spend `PRINTRN`.

## Art Style

Target a polished 16-bit / handheld social-game look, not programmer art.

The room should feel:

- Clean and modern.
- Office-themed.
- Funny without looking cheap.
- Readable on mobile.
- Built from strong silhouettes.
- High contrast enough for tiny screens.

Avoid tiny over-detailed faces. Readability matters more than micro detail.

## Sprite Sheet Needs

Recommended first sprite pack:

- Tile size: `48x48` or `64x64`.
- Transparent PNG.
- Pixel-aligned.
- No blur.
- No anti-aliased edges if using pixel art.

### Intern Base

Required directions:

- Idle down.
- Idle up.
- Idle left.
- Idle right.
- Walk down, 2-4 frames.
- Walk up, 2-4 frames.
- Walk left, 2-4 frames.
- Walk right, 2-4 frames.

### Clothing Layers

If possible, make these separate layers:

- Body/head base.
- Shirt.
- Pants.
- Hat.
- Badge/accessory.

Separate layers make customization much easier.

### Project Characters

Each project character should provide:

- Idle down/up/left/right.
- Walk down/up/left/right.
- One small icon/avatar for roster/chat.

Start with PRINTRN, Cheeto, and KET examples.

## Room Art Assets

Required first office tile/prop set:

- Floor tiles.
- Wall tiles.
- Windows.
- Desk.
- Computer monitor.
- Office chair.
- Printer/copier.
- Paper stacks.
- Meeting table.
- Plant.
- Shop counter placeholder.
- Badge/staking terminal placeholder.
- Door/elevator/entrance.

Props should be modular so the room can be expanded without repainting everything.

## Interaction Roadmap

Phase 1:

- Wallet sign-in.
- Badge holder access.
- `$10` worth of PRINTRN held/staked access.
- Live room presence.
- Four-direction movement.
- Chat bubbles.

Phase 2:

- Real X OAuth.
- Name ownership verification.
- Basic character selection.
- Project skins tied to configured X handles.

Phase 3:

- Shops.
- Badge terminal.
- Staking terminal.
- `PRINTRN` purchases.
- Holder-only items.

Phase 4:

- Multiple rooms.
- Private project rooms.
- Furniture placement.
- Quests / office tasks.
- Seasonal items.

## Monetization

The monetization should be utility-first and cosmetic-heavy:

- Clothes.
- Hats.
- Project shirts.
- Office items.
- Profile badges.
- Room effects.
- Access to special rooms.
- Badge/staking shortcuts or displays.

Avoid blocking the basic social room behind a fee at first. The room should create social proof and give people reasons to return.

## Technical Notes

Current implementation direction:

- One static site page: `game.html`.
- One websocket room endpoint: `/api/office/ws`.
- In-memory presence and chat for prototype speed.
- No database persistence yet.
- Current access uses signed Solana wallet auth.
- The office websocket recomputes access server-side; the browser cannot self-approve.
- Entry rule: wallet has a PRINTRN badge OR held/staked PRINTRN value is at least `GATE_USD_THRESHOLD` (`$10` now).

Production requirements:

- Real X OAuth flow when X is ready.
- Persistent user profiles.
- Moderation tools.
- Rate limits.
- Chat logging policy.
- Better identity rules for project handles.
- Database-backed rooms/presence if needed.
