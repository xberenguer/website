import { devicePhotoShapes } from './device-photo-shapes.js?v=20261129.12';

const svgNamespace = 'http://www.w3.org/2000/svg';
const revision = new URL(import.meta.url).search;

const captures = new Map([
  ['seeder-sticks3', ['Seeder', 'Dice Seed and Coin Seed menu']],
  ['seeder-waveshare175c', ['Seeder', 'public twelve-word test example generated from fifty dice rolls of 1']],
  ['blackjack-sticks3', ['Blackjack Trainer', 'two-card hand with a $5 bet and $995 bankroll']],
  ['blackjack-waveshare175c', ['Blackjack Trainer', 'two-card hand with a $5 bet and $995 bankroll']],
  ['phoenix-sticks3', ['Phoenix Link', 'Confucius Say reels and credit meter']],
  ['stopwatch-waveshare175c', ['Stopwatch', 'running time of 1 minute and 23.47 seconds']],
  ['wanted-dead-or-a-wild-waveshare175c', ['Wanted Dead or a Wild', 'zero-credit reels on the round display']],
  ['scenic-flight-waveshare175c', ['Scenic Flight', 'bald eagle above a river winding through a mountain valley']]
]);

let nextPreviewId = 0;
const displayLayouts = new Map([['sticks3', 'lcd'], ['waveshare175c', 'round']]);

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
  const capture = `images/previews/${key}.webp${revision}`;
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
  // The original photograph and its enclosure pixels stay unchanged.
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
  const fallback=()=>{
    preview.removeAttribute('data-project');
    preview.setAttribute('aria-label',device.name);
    preview.dispatchEvent(new CustomEvent('preview-unavailable',{
      bubbles:true,detail:{device:device.id,project:release.project}
    }));
  };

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
    const image=svgNode('image', {
      href: capture,
      x: -.55,
      y: -.55,
      width: 467.1,
      height: 467.1,
      class: 'project-preview-amoled'
    });
    image.addEventListener('error',()=>{display.remove();fallback();},{once:true});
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
    const screen = svgNode('foreignObject', { width: 960, height: 790 });
    const display = document.createElement('div');
    display.className = 'project-preview-stick-display';
    const frame = document.createElement('img');
    frame.alt = '';
    frame.src = capture;
    frame.addEventListener('error',()=>{screen.remove();fallback();},{once:true});
    display.append(frame);
    screen.append(display);
    preview.append(screen);
  }

  return preview;
}
