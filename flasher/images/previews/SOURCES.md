# Project preview captures

The source WebP files preserve the project display pixels after trimming gallery margins.

| Device | Project | Capture source |
| --- | --- | --- |
| StickS3 | Seeder | [Project gallery](https://github.com/xberenguer/Seeder-Fork/blob/99da1bb121ff5d18af30256e53c7323bf6b4b347/Images/StickS3-menu.png) |
| Waveshare AMOLED 1.75C | Seeder | Native production-UI capture after entering fifty 1s in Dice Seed → 12 words. The public example is documented in [Seeder test vectors](https://github.com/xberenguer/Seeder-Fork/blob/99da1bb121ff5d18af30256e53c7323bf6b4b347/TESTVECTORS.md). |
| StickS3 | Blackjack Trainer | [Project gallery](https://github.com/xberenguer/blackjack-trainer/blob/v0.12.5/docs/media/compare/stick-table.png) |
| StickS3 | Blackjack Trainer in Blood | [Blood gallery](https://github.com/xberenguer/blackjack-trainer-blood/blob/f449122f60ff1f21b1d00cc058dcc00863dcc729/docs/media/compare/stick-table.png) |
| Waveshare AMOLED 1.75C | Blackjack Trainer in Blood | [Blood gallery](https://github.com/xberenguer/blackjack-trainer-blood/blob/f449122f60ff1f21b1d00cc058dcc00863dcc729/docs/media/compare/waveshare-table.png) |
| StickS3 | Blackjack + Phoenix Link | [Native two-game selector](https://github.com/xberenguer/blackjack-phoenix-link/blob/v0.1.0/media/selector.png) |
| Waveshare AMOLED 1.75C | Blackjack Trainer | [Project gallery](https://github.com/xberenguer/blackjack-trainer/blob/v0.12.5/docs/media/compare/waveshare-table.png) |
| Waveshare AMOLED 1.75C | Stopwatch | [Project gallery](https://github.com/xberenguer/stopwatch/blob/d323a2443ff1a0b6f49aeba3d614129e26b23dcb/previews/running-charcoal.png) |
| StickS3 | Phoenix Link | [Actual play from the shared game renderer](https://github.com/xberenguer/phoenix-link-confucius-say/blob/62685af515d03d3eb88d374b8c51fe7d9122dee4/docs/media/gameplay/screens/primary/base-ready.png) |
| Waveshare AMOLED 1.75C | Scenic Flight | Single frame from the [v0.1.142 renderer](https://github.com/xberenguer/scenic-flight/tree/1039421811c453158b9c79cd737f72742bdd0cd2) with its bald eagle model |

### Wanted Dead or a Wild

`wanted-dead-or-a-wild-waveshare175c.webp` is a lossless 466×466 conversion of
[`docs/media/v0.2.18/reels-zero.png`](https://github.com/xberenguer/wanted-dead-or-a-wild/blob/22b10c97e6d3128c5826f593df32449cf1ddf64b/docs/media/v0.2.18/reels-zero.png),
an actual native device framebuffer capture. The game pixels are unchanged.
It shows the unfunded reels, not a simulated winning outcome.

## Photo compositing

The Blood PNGs are unchanged synthetic hands from the port's illustrated guide.
The preview projects the game area onto the existing Stick body and round
display. Red felt is a selectable color on the Waveshare.

The three `*-sticks3-render.webp` files use a Blender Cycles render of the
front face and LCD registered to the original `images/devices.png` photo.
The original blue button, lower shell and side controls are retained from that
photo. All three 900×630 images share the same crop and measured screen
perspective so switching projects keeps the hardware in place.

The Waveshare projects use the existing round display projection, with the
active screen inset from the photographed black bezel. Both device cards clip
the photos to the hardware silhouette.
