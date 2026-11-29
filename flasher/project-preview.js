const svgNamespace = 'http://www.w3.org/2000/svg';
const revision = new URL(import.meta.url).search;

const captures = new Map([
  ['seeder-sticks3', ['Seeder', 'Dice Seed and Coin Seed menu']],
  ['seeder-waveshare175c', ['Seeder', 'Dice Seed and Coin Seed menu']],
  ['blackjack-sticks3', ['Blackjack Trainer', 'two-card hand with a $5 bet and $995 bankroll']],
  ['blackjack-waveshare175c', ['Blackjack Trainer', 'two-card hand with a $5 bet and $995 bankroll']],
  ['phoenix-sticks3', ['Phoenix Link', 'Confucius Say reels and credit meter']],
  ['stopwatch-waveshare175c', ['Stopwatch', 'running time of 1 minute and 23.47 seconds']],
  ['scenic-flight-waveshare175c', ['Scenic Flight', 'bald eagle above a river winding through a mountain valley']]
]);

let nextPreviewId = 0;

function svgNode(tag, attributes) {
  const node = document.createElementNS(svgNamespace, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

export function hasProjectPreview(release) {
  return captures.has(`${release.project}-${release.device}`);
}

export function renderProjectPreview(device, release) {
  const key = `${release.project}-${device.id}`;
  const [title, description] = captures.get(key);
  const capture = `images/previews/${key}.webp${revision}`;
  const round = device.id === 'waveshare175c';
  const previewId = ++nextPreviewId;
  const viewBox = round ? [930, 72, 763, 670] : [52, 111, 902, 678];
  const [x, y, width, height] = viewBox;
  const preview = svgNode('svg', {
    viewBox: viewBox.join(' '),
    class: 'project-preview-art',
    'data-project': release.project,
    role: 'img',
    'aria-label': `${device.name} showing ${title}: ${description}`
  });
  // The original photograph holds both devices. Hide its other half even when
  // the SVG uses letterboxing to fit a constrained preview stage.
  const photoClipId = `project-preview-photo-${previewId}`;
  const photoClip = svgNode('clipPath', { id: photoClipId });
  photoClip.append(svgNode('rect', { x, y, width, height }));
  const defs = svgNode('defs', {});
  defs.append(photoClip);
  preview.append(defs, svgNode('image', {
    href: device.image,
    width: 1774,
    height: 887,
    class: 'project-preview-photo',
    'clip-path': `url(#${photoClipId})`
  }));

  if (round) {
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
    display.append(svgNode('image', {
      href: capture,
      x: -.55,
      y: -.55,
      width: 467.1,
      height: 467.1,
      class: 'project-preview-amoled'
    }));
    preview.append(display);
  } else {
    const screen = svgNode('foreignObject', { width: 960, height: 790 });
    const display = document.createElement('div');
    display.className = 'project-preview-stick-display';
    const frame = document.createElement('img');
    frame.alt = '';
    frame.src = capture;
    display.append(frame);
    screen.append(display);
    preview.append(screen);
  }

  return preview;
}
