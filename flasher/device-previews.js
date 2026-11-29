// Published project captures. The gallery borders are cropped within the display.
const screens = {
  sticks3: {
    seeder: { alt:'Seeder dice and coin menu' },
    phoenix: { alt:'Phoenix Link reels and credit meter' },
    blackjack: { alt:'Blackjack hand on the StickS3', crop:[25,130,480,270,530,530] }
  },
  waveshare175c: {
    seeder: { alt:'Seeder dice and coin menu' },
    stopwatch: { alt:'Stopwatch running at one minute and 23.47 seconds', crop:[32,32,466,466,530,530] },
    blackjack: { alt:'Blackjack hand on the round display', crop:[32,32,466,466,530,530] },
    'scenic-flight': { alt:'Scenic Flight with a bald eagle over a river in a mountain valley', crop:[6,0,298,298,310,308] }
  }
};

const svgNode = (tag, attributes) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
};

export function devicePreview(device, project) {
  const frame = document.createElement('span');
  frame.className = 'device-image';
  frame.dataset.device = device.id;

  const photo = svgNode('svg', {viewBox:device.viewBox, class:'device-photo', 'aria-hidden':'true'});
  const cropId = `device-photo-crop-${device.id}`;
  const [x,y,width,height] = device.viewBox.split(' ');
  const photoClip = svgNode('clipPath', {id:cropId});
  photoClip.append(svgNode('rect', {x,y,width,height}));
  const photoDefs = svgNode('defs', {});
  photoDefs.append(photoClip);
  const photoImage = svgNode('image', {width:1774, height:887, 'clip-path':`url(#${cropId})`});
  photoImage.addEventListener('load',()=>frame.classList.add('photo-ready'),{once:true});
  photoImage.setAttribute('href',device.image);
  photo.append(photoDefs,photoImage);

  const display = svgNode('svg', {viewBox:device.viewBox, class:'device-display', 'aria-hidden':'true'});
  const screen = svgNode('foreignObject', {width:1774, height:887});
  const viewport = document.createElement('div');
  viewport.className = 'device-screen-viewport';
  const image = document.createElement('img');
  image.className='screen-art';
  viewport.append(image);
  if(device.id==='waveshare175c'){
    const eagle=document.createElement('img');
    eagle.className='scenic-eagle';
    eagle.alt='';
    eagle.hidden=true;
    viewport.append(eagle);
  }
  screen.append(viewport);
  if (device.id === 'waveshare175c') {
    // The visible glass follows the tilted inner rim in devices.png.
    const outline = 'M1322 120 C1485 106 1588 224 1598 369 C1605 522 1470 664 1294 669 C1120 676 1005 579 1005 436 C1004 285 1144 136 1322 120Z';
    const clip = svgNode('clipPath', {id:'device-screen-round'});
    clip.append(svgNode('path', {d:outline, transform:'translate(26 8) scale(.98)'}));
    const defs = svgNode('defs', {});
    defs.append(clip);
    display.append(defs, svgNode('path', {d:outline, fill:'#070708'}));
    screen.setAttribute('clip-path','url(#device-screen-round)');
  }
  display.append(screen);
  frame.append(photo, display);
  setDevicePreview(frame, project);
  return frame;
}

export function setDevicePreview(frame, project) {
  const model = frame.dataset.device;
  const artwork = screens[model];
  const key = artwork[project] ? project : 'seeder';
  if (frame.dataset.project === key) return;
  frame.dataset.project = key;
  const image = frame.querySelector('img');
  const {alt,crop} = artwork[key];
  image.alt = alt;
  image.style.cssText = '';
  if (crop) {
    const [x,y,width,height,sourceWidth,sourceHeight] = crop;
    Object.assign(image.style,{
      left:`${-x/width*100}%`,top:`${-y/height*100}%`,
      width:`${sourceWidth/width*100}%`,height:`${sourceHeight/height*100}%`
    });
  }
  image.src = `images/screens/${key}-${model}.png`;
  const eagle = frame.querySelector('.scenic-eagle');
  if(eagle){
    eagle.hidden=key!=='scenic-flight';
    if(!eagle.hidden) eagle.src='images/screens/scenic-eagle.png';
  }
}
