import { devicePhotoShapes } from './device-photo-shapes.js?v=20261129.12';

const svgNamespace = 'http://www.w3.org/2000/svg';
const revision = new URL(import.meta.url).search;

const captures = new Map([
  ['seeder-sticks3', ['Seeder', 'Dice Seed and Coin Seed menu']],
  ['seeder-waveshare175c', ['Seeder', 'public twelve-word test example generated from fifty dice rolls of 1']],
  ['blackjack-sticks3', ['Blackjack Trainer', 'two-card hand with a $5 bet and $995 bankroll']],
  ['blackjack-blood-sticks3', ['Blackjack Trainer in Blood', 'two of hearts and queen of diamonds on red felt']],
  ['blackjack-blood-waveshare175c', ['Blackjack Trainer in Blood', 'two of hearts and queen of diamonds on red felt']],
  ['blackjack-phoenix-link-sticks3', ['Blackjack + Phoenix Link', 'the two-game selector with Blackjack and Confucius Say']],
  ['blackjack-waveshare175c', ['Blackjack Trainer', 'two-card hand with a $5 bet and $995 bankroll']],
  ['phoenix-sticks3', ['Phoenix Link', 'Confucius Say reels and credit meter']],
  ['stopwatch-waveshare175c', ['Stopwatch', 'running time of 1 minute and 23.47 seconds']],
  ['wanted-dead-or-a-wild-waveshare175c', ['Wanted Dead or a Wild', 'zero-credit reels on the round display']],
  ['scenic-flight-waveshare175c', ['Scenic Flight', 'bald eagle above a river winding through a mountain valley']]
]);

let nextPreviewId = 0;
const displayLayouts = new Map([['sticks3', 'lcd'], ['waveshare175c', 'round']]);
const pendingPreviews = new WeakMap();

function svgNode(tag, attributes) {
  const node = document.createElementNS(svgNamespace, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

export function hasProjectPreview(release) {
  return Boolean(release && displayLayouts.has(release.device) && captures.has(`${release.project}-${release.device}`));
}

export function renderProjectPreview(device, release) {
  const key = release ? `${release.project}-${device.id}` : '';
  const metadata = captures.get(key);
  const layout = displayLayouts.get(device.id);
  const blood = release?.project === 'blackjack-blood';
  const capture = `images/previews/${key}.${blood ? 'png' : 'webp'}${revision}`;
  const previewId = ++nextPreviewId;
  const viewBox = device.viewBox.trim().split(/\s+/).map(Number);
  const [x, y, width, height] = viewBox;
  const preview = svgNode('svg', {
    viewBox: viewBox.join(' '),
    class: 'project-preview-art',
    role: 'img',
    'aria-label': metadata && layout ? `${device.name} showing ${metadata[0]}. ${metadata[1]}.` : device.name
  });
  // Clip around the actual product, including buttons and side connectors.
  const photoClipId = `project-preview-photo-${previewId}`;
  const photoClip = svgNode('clipPath', { id: photoClipId });
  const outline = devicePhotoShapes[device.id];
  photoClip.append(outline
    ? svgNode('path', { d: outline })
    : svgNode('rect', { x, y, width, height }));
  const defs = svgNode('defs', {});
  defs.append(photoClip);
  preview.append(defs, svgNode('image', {
    href: device.image,
    width: 1774,
    height: 887,
    class: 'project-preview-photo',
    'clip-path': `url(#${photoClipId})`
  }));
  if(!metadata || !layout)return preview;
  preview.dataset.project=release.project;

  if (layout === 'round') {
    // Project the 466-pixel active circle inside the original photographed glass.
    const apertureId = `project-preview-amoled-${previewId}`;
    const aperture = svgNode('clipPath', { id: apertureId });
    aperture.append(svgNode('circle', { cx: 233, cy: 233, r: 233 }));
    defs.append(aperture);
    const display = svgNode('g', {
      transform: 'matrix(1.13122482 .07017960 -.13475338 1.06635289 1067.31259 129.26000)',
      'clip-path': `url(#${apertureId})`
    });
    // Slight overscan hides the gallery matte's pixel fringe at the aperture.
    // Blood's original 530 px gallery tile has a 32 px matte on each side.
    const margin = blood ? 32 : 0;
    const image=svgNode('image', {
      href: capture,
      x: -.55 - margin,
      y: -.55 - margin,
      width: 467.1 + 2 * margin,
      height: 467.1 + 2 * margin,
      class: 'project-preview-amoled'
    });
    // A mild lens reflection belongs to the active glass, never the steel rim.
    const glassId = `project-preview-glass-${previewId}`;
    const glass = svgNode('radialGradient', { id: glassId, cx: '.2', cy: '.1', r: '1' });
    glass.append(svgNode('stop', { offset: '0', 'stop-color': '#c7d7e4', 'stop-opacity': '.055' }),
      svgNode('stop', { offset: '.65', 'stop-color': '#c7d7e4', 'stop-opacity': '.012' }),
      svgNode('stop', { offset: '1', 'stop-color': '#c7d7e4', 'stop-opacity': '0' }));
    defs.append(glass);
    const reflection = svgNode('circle', { cx: 233, cy: 233, r: 233,
      fill: `url(#${glassId})`, class: 'project-preview-glass', 'pointer-events': 'none' });
    display.append(image, reflection);
    preview.append(display);
  } else {
    // The Stick front is ray-traced and registered to the original body photo.
    // The asset already includes the physical blue button from that photograph.
    const render = svgNode('image', {
      href: `images/previews/${blood ? 'blackjack-sticks3' : key}-render.webp${revision}`,
      x, y, width, height,
      class: 'project-preview-stick-render',
      'clip-path': `url(#${photoClipId})`
    });
    preview.append(render);
    if (blood) {
      // Reuse the registered Stick body and project the 480 × 270 Blood
      // screen from the centre of its gallery tile into the LCD aperture.
      const id = `project-preview-lcd-${previewId}`;
      const aperture = svgNode('clipPath', { id });
      aperture.append(svgNode('path', { d:'M214 114 Q216 110 222 111 L551 181 Q558 183 556 190 L491 374 Q489 380 483 378 L149 303 Q144 302 146 296 Z' }));
      defs.append(aperture);
      const display = svgNode('g', { transform:`translate(${x} ${y})`, 'clip-path':`url(#${id})` });
      display.append(svgNode('image', {
        href: capture, x:-25, y:-130, width:530, height:530,
        transform:'matrix(.715 .149 -.254 .708 214.5 111)'
      }), svgNode('rect', { x:140, y:104, width:425, height:282, fill:'#545665', opacity:.18 }));
      preview.append(display);
    }
  }

  return preview;
}

// Keep the current image on top of any loading state. Each SVG includes the
// original photo, so revealing it before its display image loads would flash
// the screen captured in that photo.
export async function showProjectPreview(frame, device, release) {
  pendingPreviews.get(frame)?.abort();
  const current = frame.querySelector('.project-preview-current');
  if (current && current.dataset.project === release?.project) return true;

  const load = new AbortController();
  const { signal } = load;
  pendingPreviews.set(frame, load);
  const next = renderProjectPreview(device, release);
  next.classList.add('project-preview-pending');
  next.setAttribute('aria-hidden', 'true');
  const ready = new Promise(resolve => {
    const images = next.querySelectorAll('image');
    let remaining = images.length;
    signal.addEventListener('abort', () => { next.remove(); resolve(false); }, { once: true });
    for (const image of images) {
      image.addEventListener('load', () => {
        if (--remaining === 0) resolve(true);
      }, { once: true, signal });
      image.addEventListener('error', () => resolve(false), { once: true, signal });
    }
  });
  frame.append(next);
  const loaded = await ready;
  if (signal.aborted) return;
  pendingPreviews.delete(frame);
  if (!loaded || !frame.isConnected) {
    load.abort();
    return frame.isConnected ? false : undefined;
  }

  next.classList.replace('project-preview-pending', 'project-preview-current');
  next.removeAttribute('aria-hidden');
  if (current) {
    current.classList.remove('project-preview-current');
    current.setAttribute('aria-hidden', 'true');
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      current.remove();
    } else {
      const fade = next.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'ease-out' });
      const removeOld = () => current.remove();
      fade.finished.then(removeOld, removeOld);
    }
  }
  return true;
}
