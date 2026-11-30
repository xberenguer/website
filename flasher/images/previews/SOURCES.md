# Project preview captures

The renderer places project captures into the original photographs in the device picker. It trims the project gallery margins and stores the display pixels as lossless WebP.

| Device | Project | Capture source |
| --- | --- | --- |
| StickS3 | Seeder | [Project gallery](https://github.com/xberenguer/Seeder-Fork/blob/99da1bb121ff5d18af30256e53c7323bf6b4b347/Images/StickS3-menu.png) |
| Waveshare AMOLED 1.75C | Seeder | Native production-UI capture after entering fifty 1s in Dice Seed → 12 words. The public example is documented in [Seeder test vectors](https://github.com/xberenguer/Seeder-Fork/blob/99da1bb121ff5d18af30256e53c7323bf6b4b347/TESTVECTORS.md). |
| StickS3 | Blackjack Trainer | [Project gallery](https://github.com/xberenguer/blackjack-trainer/blob/v0.12.5/docs/media/compare/stick-table.png) |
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

The device bodies are the original `images/devices.png` photograph, not 3D models.
Screen captures stay separate and interchangeable. The Stick's measured display
aperture covers the old top and right green fringe and seats the bottom corners
against the photographed lip. A restrained optical layer adds LCD softness,
stationary grain, a contact shadow and directional glass reflection. The round
display retains the measured active circle, black border and metal casing.
Measured silhouette clips remove the photographic backdrop while retaining the
side connectors, case edge and round button shoulders. The image file itself is
unchanged. Black-screen browser checks found no strongly green original LCD
fringe or original cyan OLED glyphs remaining in the replacement regions.
These are presentation effects; they do not modify the native game captures.
