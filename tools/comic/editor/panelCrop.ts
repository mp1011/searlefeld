import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import type { GeneratedImage } from './characterGenerated';
import type { OnepassPlan } from './characterOnepass';

export function ratioWarning({ fullComic: edit, request }: OnepassPlan): string {
  const size = edit ? edit.basis ? edit.rect : edit.canvasSize
    : request && { width: request.imageWidth, height: request.imageHeight };
  if (!size || Math.max(size.width, size.height) <= 3 * Math.min(size.width, size.height)) return '';
  return `${size.width} × ${size.height} exceeds the generator’s 1:3 to 3:1 range. The result may have borders. Check the framing before accepting.`;
}

export const sourceDigest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

export async function cropPanel(dir: string, g: GeneratedImage, form?: URLSearchParams) {
  const bytes = readFileSync(join(dir, g.rawPanel ?? g.image));
  if (!g.digest || g.digest !== form?.get('digest') || sourceDigest(bytes) !== g.digest)
    throw new Error('The generated image changed. Reload the review.');
  const image = sharp(bytes);
  const meta = await image.metadata();
  const [left, top, width, height] = ['left', 'top', 'width', 'height'].map(key => {
    const value = form.get(key) ?? '';
    return /^\d+$/.test(value) ? Number(value) : NaN;
  });
  if (meta.width !== g.actual.width || meta.height !== g.actual.height ||
      ![left, top, width, height].every(Number.isSafeInteger) || width < 1 || height < 1 ||
      left + width > meta.width || top + height > meta.height ||
      width * g.expected.height !== height * g.expected.width)
    throw new Error('Select a crop inside the image that matches the panel ratio.');
  return image.extract({ left, top, width, height }).resize(g.expected.width, g.expected.height).png().toBuffer();
}

export function cropControls(base: string, g: GeneratedImage): string {
  if (!g.digest) return '';
  const { width, height } = g.expected;
  return `<button type="button" id="open-crop">Adjust crop</button>
  <dialog id="panel-crop" data-file="${encodeURIComponent(g.rawPanel ?? g.image)}" aria-label="Adjust panel crop" style="width:min(90vw,1100px);max-height:90vh;overflow:auto">
  <form method="post" action="${base}/crop">
  <input type="hidden" name="digest" value="${g.digest}">
  ${['left','top','width','height'].map(key => `<input type="hidden" name="${key}">`).join('')}
  <strong>Drag the frame or use arrow keys · ${g.actual.width} × ${g.actual.height} → ${width} × ${height}</strong>
  <canvas tabindex="0" aria-label="Crop position" style="display:block;margin:auto;max-width:100%;max-height:38vh;touch-action:none;cursor:move"></canvas>
  <label>Zoom <input type="range" min="0" value="0"></label> <output></output>
  <canvas width="${width}" height="${height}" aria-label="Panel preview" style="display:block;margin:10px auto;max-width:100%;max-height:30vh"></canvas>
  <button type="button" data-reset>Reset</button><button type="button" data-close>Cancel</button>
  <button type="submit" disabled>Crop and accept</button></form></dialog>`;
}

export const cropScript = `(function(){
  const dialog = document.getElementById?.('panel-crop');
  if (!dialog) return;
  const form = dialog.querySelector('form'), [source, preview] = dialog.querySelectorAll('canvas');
  const zoom = dialog.querySelector('input[type=range]'), output = dialog.querySelector('output');
  const ctx = source.getContext('2d'), image = new Image();
  const gcd = (a,b) => b ? gcd(b,a%b) : a;
  const divisor = gcd(preview.width,preview.height);
  const dx = preview.width/divisor, dy = preview.height/divisor;
  let left, top, width, height, drag;
  function draw(x,y) {
    left = Math.max(0,Math.min(Math.round(x),source.width-width));
    top = Math.max(0,Math.min(Math.round(y),source.height-height));
    ctx.drawImage(image,0,0);
    ctx.fillStyle = 'rgba(0,0,0,.65)';
    ctx.fillRect(0,0,source.width,source.height);
    const rect = [left,top,width,height];
    ctx.drawImage(image,...rect,...rect);
    ctx.strokeStyle = 'cyan';
    ctx.lineWidth = 2*source.width/source.getBoundingClientRect().width;
    ctx.strokeRect(...rect);
    preview.getContext('2d').drawImage(image,...rect,0,0,preview.width,preview.height);
    for (const [key,value] of Object.entries({left,top,width,height})) form.elements.namedItem(key).value = value;
    output.textContent = 'Trim (px)  Left '+left+' · Top '+top+' · Right '+(source.width-left-width)+' · Bottom '+(source.height-top-height);
  }
  function reset(){
    zoom.value = 0;
    width = dx*(Number(zoom.max)+1);
    height = dy*(Number(zoom.max)+1);
    draw(Math.floor((source.width-width)/2),Math.floor((source.height-height)/2));
  }
  image.onload = () => {
    source.width = image.naturalWidth;
    source.height = image.naturalHeight;
    const steps = Math.floor(Math.min(source.width/dx,source.height/dy));
    if (!steps) { output.textContent = 'Source too small for an exact crop.'; return; }
    zoom.max = steps-1;
    reset();
    dialog.querySelector('[type=submit]').disabled = false;
    source.focus();
  };
  image.onerror = () => output.textContent = 'Cannot load the original panel.';
  document.getElementById('open-crop').onclick = () => {
    dialog.showModal();
    image.src = new URL(dialog.dataset.file+'?v='+form.elements.namedItem('digest').value,document.querySelector('#generated-image img').src).href;
  };
  dialog.querySelector('[data-close]').onclick = () => dialog.close();
  dialog.querySelector('[data-reset]').onclick = reset;
  zoom.oninput = () => {
    const x = left+width/2, y = top+height/2;
    const scale = Number(zoom.max)+1-Number(zoom.value);
    width = dx*scale;
    height = dy*scale;
    draw(x-width/2,y-height/2);
  };
  source.onpointerdown = e => {
    source.focus();
    source.setPointerCapture(e.pointerId);
    drag = {x:e.clientX,y:e.clientY,left,top};
  };
  source.onlostpointercapture = () => drag = null;
  source.onpointermove = e => {
    if (!drag) return;
    const box = source.getBoundingClientRect();
    draw(drag.left+(e.clientX-drag.x)*source.width/box.width,drag.top+(e.clientY-drag.y)*source.height/box.height);
  };
  source.onkeydown = e => {
    const step = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
    if (step) { e.preventDefault(); draw(left+step[0],top+step[1]); }
  };
})();\n`;
