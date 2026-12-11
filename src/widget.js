const api = window.grokSuite;
const by = id => document.getElementById(id);
const easterEggs = ['眨眼','得意','鼓脸','惊讶','闭眼笑','委屈',null,'害羞抿笑','挑眉质疑','召唤X斧','傲娇忍笑','闭眼偷笑','眯眼坏笑','挑眉挑衅'];
const effects = ['X斧头','X斧光','Q版小蝙蝠','金色闪光'];
const linkedDialogues = [
  ['已找到篇', '已找到篇'],
  ['来一斧头要不要', '来一斧头要不要'],
  ['我去 X 上看看谁先急了。', '我去X上看看谁先急了'],
  ['别催，脑子正在加载。', '别催脑子正在加载'],
  ['你问一条，我查了十二条。夸我。', '你问一条我查了十二条'],
  ['你继续说，小蝙蝠都来围观了。', '小蝙蝠都来围观了'],
];
const dialogues = [
  ...linkedDialogues.map(([line]) => line),
  "本小姐替你盯着。",
  "你刚刚是不是抄了我的思路？",
  "斧头只拿来撑场面。",
  "谁说蝙蝠只在夜里工作？",
];
function randomDialogue(previous) {
  const pick = Math.floor(Math.random() * (dialogues.length - 1));
  return pick >= previous ? pick + 1 : pick;
}
const asset = (folder, id, names) => '../assets/' + folder + '/' + String(id + 1).padStart(2,'0') + '-' + names[id] + '.png';
const dialogueFiles = linkedDialogues.map(([, file]) => file);
const sprite = by('sprite');
const idleSprite = sprite.getAttribute('src');
const dialogueImages = linkedDialogues.map((_, i) => {
  const image = new Image();
  image.dataset.src = asset('碎碎念联动', i, dialogueFiles);
  return image;
});
let activeDialogueImage = null;

function syncDialogueSprite() {
  const image = page === 1 && !state.compact && !state.bubbleClosing ? dialogueImages[dialogue] : null;
  if (image && !image.getAttribute('src')) image.src = image.dataset.src;
  if (activeDialogueImage === (image || null)) return;
  activeDialogueImage = image || null;
  if (!image) {
    sprite.setAttribute('src', idleSprite);
    return;
  }
  clearTimeout(faceTimeout);
  face(null);
  const show = () => {
    if (activeDialogueImage === image && image.naturalWidth) sprite.src = image.src;
  };
  if (image.complete && image.naturalWidth) show();
  else {
    sprite.setAttribute('src', idleSprite);
    if (!image.complete) image.addEventListener('load', show, { once: true });
  }
}
let state, page = 0, dialogue = Math.floor(Math.random() * dialogues.length), last = -Infinity, lastRare = -Infinity, faceTimeout, press, dragged, audio;
let previousDock,dockEffect;
let lastActivity=performance.now();
let lastIdleCheck=lastActivity;
const pose = by('pose');
const expression = by('expression');
let shownFace = null;
const faceImages = easterEggs.map((name, i) => {
  if (!name) return null;
  const art = new Image();
  art.dataset.src = asset('表情图层',i,easterEggs);
  return art;
});
function face(index) {
  shownFace = index;
  if (index == null) { expression.hidden = true; return; }
  const art = faceImages[index];
  if (!art) return;
  if (!art.getAttribute('src')) art.src = art.dataset.src;
  const show = () => {
    if (shownFace !== index) return;
    expression.src = art.src;
    expression.hidden = false;
  };
  if (art.complete && art.naturalWidth) show();
  else art.addEventListener('load',show,{once:true});
}
function temporary(index, ms) {
  if (activeDialogueImage) return;
  clearTimeout(faceTimeout);
  face(index);
  faceTimeout = setTimeout(() => face(null), ms);
}
function effect(index, spread = 0) {
  const node = document.createElement('span');
  node.className = 'effect';
  const petRect = by('pet').getBoundingClientRect();
  const jitter = (Math.random() - .5) * petRect.width * .16;
  node.style.left = petRect.x + petRect.width * (.5 + spread) + jitter + 'px';
  node.style.top = petRect.y + petRect.height * (.24 + Math.random() * .22) + 'px';
  node.style.setProperty('--drift', (spread * 120 + (Math.random() - .5) * 42) + 'px');
  node.style.setProperty('--rise', (-27 - Math.random() * 25) + 'px');
  if (index == null) node.textContent = '♥';
  else {
    const art = new Image();
    art.src = asset('独立特效', index, effects);
    if (index === 2) art.className = 'bat';
    node.append(art);
  }
  by('effects').append(node);
  setTimeout(() => node.remove(),1220);
}
function ensureAudio() {
  try {
    audio ||= new AudioContext();
    if (audio.state === 'suspended') audio.resume().catch(() => {});
  } catch {}
  return audio;
}
function playSound(release = false) {
  if (!state?.settings.sound || !state.settings.volume) return;
  const ctx = ensureAudio();
  if (!ctx) return;
  const note = ctx.createOscillator();
  const gain = ctx.createGain();
  note.type = 'sine';
  note.frequency.setValueAtTime(release ? 710 : 520, ctx.currentTime);
  note.frequency.linearRampToValueAtTime(release ? 970 : 660, ctx.currentTime + .09);
  gain.gain.setValueAtTime(.065 * state.settings.volume / 100, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(.001, ctx.currentTime + .11);
  note.connect(gain).connect(ctx.destination);
  note.start();
  note.stop(ctx.currentTime + .12);
}
function sound(release = false) {
  const run = () => playSound(release);
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
  else setTimeout(run, 0);
}
function formatAge(sampledAt) {
  const ts = Number(sampledAt);
  if (!ts) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin}分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}小时前`;
  return `${Math.floor(diffHr / 24)}天前`;
}

function formatResetCountdown(nextResetMs) {
  const ts = Number(nextResetMs);
  if (!ts) return '';
  const diff = ts - Date.now();
  if (diff <= 0) return '即将重置';
  const totalHours = Math.floor(diff / 3600000);
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  if (days > 0) return `距重置还有 ${days}天${hours}时`;
  if (hours > 0) return `距重置还有 ${hours}时`;
  const mins = Math.max(1, Math.floor(diff / 60000));
  return `距重置还有 ${mins}分`;
}

function formatTokenParts(tokens) {
  const n = Math.max(0, Number(tokens) || 0);
  if (n >= 10000) {
    return { num: `${(n / 10000).toFixed(1)}万`, unit: 'tokens' };
  }
  return { num: n.toLocaleString('en-US'), unit: 'tokens' };
}

function draw(value) {
  state = value;
  const stage=by('stage');
  stage.style.setProperty('--pet-size', value.settings.size + 'px');
  stage.dataset.dock=value.activeDock || '';
  stage.classList.toggle('expanded',!value.compact);
  if (value.activeDock && value.activeDock!==previousDock) {
    stage.classList.add('dock-enter');
    clearTimeout(dockEffect);
    dockEffect=setTimeout(()=>stage.classList.remove('dock-enter'),235);
  }
  previousDock=value.activeDock;
  by('toggle').setAttribute('aria-expanded',String(!value.compact && !value.bubbleClosing));
  stage.classList.toggle('bubble-closing',!!value.bubbleClosing);
  stage.style.setProperty('--bleed', Math.round(value.settings.size / 20) + 'px');
  if (press && (value.pass || value.settings.follow && !value.info.visible)) cancelPress();
  by('stage').classList.toggle('left',value.side==='left');
  by('stage').classList.toggle('reduce', !value.settings.motion);
  const live=value.accountQuota;
  const primary=live ? Math.round(live.remaining*10)/10 : value.settings.quotaCurrent;
  const resetText = formatResetCountdown(live?.nextResetMs);
  let quotaSub = '';
  if (value.quotaStatus === 'refreshing') {
    quotaSub = resetText ? `正在刷新… · ${resetText}` : '正在刷新额度…';
  } else if (live) {
    if (resetText) {
      quotaSub = resetText;
    } else {
      const srcLabel = live.source === 'grok-client'
        ? (live.planLabel ? `Grok Bot · ${live.planLabel}` : 'Grok Bot 同步')
        : '官网已同步';
      const age = formatAge(live.sampledAt);
      quotaSub = age ? `${srcLabel} · ${age}` : srcLabel;
    }
  } else if (!value.settings.manualQuota && value.quotaMessage) {
    quotaSub = value.quotaStatus === 'login' ? '未同步，点 ⚙ 打开官方用量登录' : value.quotaMessage;
  }
  const usage = value.localUsage;
  const usageValue = usage ? `${usage.totalMessages}条` : '—';
  const usageSub = usage
    ? (usage.totalMessages > 0
      ? `发 ${usage.userMessages} · 回 ${usage.assistantMessages} · ${usage.activeSessions}个会话`
      : '今日暂无本地对话记录')
    : '暂无可验证的用量数据';
  const tokParts = usage ? formatTokenParts(usage.estimatedTokens) : null;
  const tokSub = usage
    ? (usage.totalMessages > 0
      ? `本机对话估算 · ${usage.totalMessages}条 · ${usage.activeSessions}会话`
      : '今日暂无本地对话记录')
    : '暂无可验证的用量数据';
  const data = [
    ['Grok 额度',live || value.settings.manualQuota ? primary+'%' : '—', quotaSub],
    ['Grok 碎碎念',dialogues[dialogue],'点气泡换一句 · 点挂件回额度'],
    ['今日对话 · 本机', usageValue, usageSub],
    ['TODAY · 今日用量', tokParts ? `${tokParts.num} ${tokParts.unit}` : '—', tokSub]
  ][page];
  ['title','value','sub'].forEach((id, i) => by(id).textContent = data[i]);
  syncDialogueSprite();
  by('bubble').dataset.page = page;
  const hasQuota = page === 0 && !!(live || value.settings.manualQuota);
  by('bubble').classList.toggle('quota-page', page === 0);
  by('bubble').classList.toggle('quota-reading', hasQuota);
  if (hasQuota) {
    const unit = document.createElement('span');
    unit.className = 'quota-unit';
    unit.textContent = '%';
    by('value').replaceChildren(String(primary), unit);
  } else if (page === 3 && tokParts) {
    const unit = document.createElement('span');
    unit.className = 'token-unit';
    unit.textContent = tokParts.unit;
    by('value').replaceChildren(tokParts.num, unit);
  }
  by('meter').hidden = page !== 0;
  by('sub').hidden = page === 0 && !quotaSub;
  const week=by('quota-week');
  week.hidden=page!==0 || !!live || !value.settings.manualQuota;
  by('week-value').textContent=value.settings.quotaWeek+'%';
  by('week-fill').style.width=value.settings.quotaWeek+'%';
  const bar = by('meter').firstElementChild;
  bar.hidden = !live && !value.settings.manualQuota;
  bar.style.width = primary+'%';
  by('page').textContent = (page + 1) + ' / 4';
}
function setPage(delta) {
  page = (page + delta + 4) % 4;
  if (page === 1) dialogue = randomDialogue(dialogue);
  if (state) draw(state);
}
by('prev').onclick = () => setPage(-1);
by('next').onclick = () => setPage(1);
by('bubble').onclick = event => {
  if (!state || state.compact || state.bubbleClosing) return;
  if (event.target.closest('button, a, input, nav')) return;
  const now = performance.now();
  if (page === 0) {
    page = 1;
    dialogue = randomDialogue(dialogue);
    draw(state);
    sound(true);
    interaction();
  } else if (page === 1 && now - last >= 125) {
    dialogue = randomDialogue(dialogue);
    draw(state);
    sound(true);
    interaction();
  }
};
by('settings').onclick = () => api.call('open');
by('toggle').onclick = () => api.call('bubble', !state?.compact);
const pet = by('pet');
pet.oncontextmenu = event => { event.preventDefault(); api.call('menu'); };
const tools = by('tools');
let toolsTimer;
function showTools() {
  clearTimeout(toolsTimer);
  by('stage').classList.add('tools-visible');
}
function hideTools(event) {
  if (pet.contains(event.relatedTarget) || tools.contains(event.relatedTarget)) return;
  clearTimeout(toolsTimer);
  toolsTimer = setTimeout(() => by('stage').classList.remove('tools-visible'),170);
}
for (const target of [pet,tools]) {
  target.addEventListener('pointerenter',showTools);
  target.addEventListener('pointerleave',hideTools);
}
pet.onpointerdown = event => {
  if (event.button !== 0) return;
  lastActivity=performance.now();
  if (press) cancelPress();
  press = { x:event.screenX, y:event.screenY, at:performance.now() };
  dragged = false;
  try { pet.setPointerCapture(event.pointerId); } catch {}
  by('stage').classList.add('pressing');
  pose.classList.add("pressed");
  sound();
  publishHit(event);
  api.call('drag-start', { x:event.screenX, y:event.screenY });
};
pet.onpointermove = event => {
  if (!press) return;
  if (!(event.buttons & 1)) { release(event); return; }
  if (Math.hypot(press.x-event.screenX,press.y-event.screenY)>=6) dragged = true;
  if (dragged) api.call('drag', { x:event.screenX, y:event.screenY });
};
function release(event, hard=false) {
  if (!press) return;
  // Unfocusable owned widgets lose capture when the Grok Bot owner activates mid-click.
  if (!hard && event.type==='lostpointercapture' && !dragged && performance.now()-press.at<650) return;
  dragged ||= performance.now()-press.at>=650;
  press = null;
  pose.classList.remove('pressed');
  by('stage').classList.remove('pressing');
  const shouldActivate=!hard && !dragged;
  api.call(shouldActivate || event.type==='pointerup' ? 'drag-end' : 'drag-cancel');
  if (event.type==='pointerup' || shouldActivate) {
    if (shouldActivate) activatePet();
    sound(true);
  }
}
function cancelPress() {
  release({type:'cancel'}, true);
}
pet.onpointerup = pet.onpointercancel = pet.onlostpointercapture = release;
window.addEventListener('blur',() => {
  if (press) release({type:'blur'});
  clearTimeout(toolsTimer);
  by('stage').classList.remove('tools-visible');
});
window.addEventListener('pointerup', event => { if (press && event.button === 0) release(event); });
window.addEventListener('pointermove', event => { if (press && !(event.buttons & 1)) release(event); });
document.addEventListener('visibilitychange',() => { if (document.hidden) cancelPress(); });
api.onCancelPress(cancelPress);
api.onCommitClick(() => {
  if (press) release({ type: 'pointerup' });
  else activatePet();
});
function hitTarget(x, y) {
  const el = document.elementFromPoint(x, y);
  if (!el) return null;
  if (el.closest('#tools button, #bubble button, #quota-settings')) return 'pointer';
  if (el.closest('#bubble') && by('stage').classList.contains('expanded') && !by('stage').classList.contains('bubble-closing')) return 'pointer';
  if (el.closest('#pet')) return press ? 'grabbing' : 'pointer';
  return null;
}
let lastHit = { capture:false, cursor:'default' };
function publishHit(event) {
  const cursor = event && event.type !== 'pointerleave' ? hitTarget(event.clientX, event.clientY) : null;
  const next = { capture:!!cursor, cursor: cursor || 'default' };
  if (next.capture === lastHit.capture && next.cursor === lastHit.cursor) return;
  lastHit = next;
  api.hit(next);
}
window.addEventListener('pointermove', publishHit, {passive:true});
window.addEventListener('pointerdown', publishHit, {passive:true});
window.addEventListener('pointerup', publishHit, {passive:true});
document.addEventListener('pointerleave', publishHit);

function affection() {
  effect(null,-.25); effect(null,.24);
  setTimeout(() => effect(null,.04),95);
}
function interaction() {
  lastActivity=performance.now();
  const now=lastActivity;
  if (now-last < 125) return;
  last=now; affection();
  if (Math.random() < .1) {
    effect(Math.random()<.5 ? 0 : 2, Math.random()<.5 ? -.27 : .27);
  }
  if (now-lastRare > 3200 && Math.random() < .12) {
    lastRare=now;
    const choices=easterEggs.flatMap((name,index)=>name?[index]:[]);
    const chosen=choices[Math.floor(Math.random()*choices.length)];
    temporary(chosen,3100);
    if (chosen===9) { effect(0,-.18); setTimeout(() => effect(1,.18),180); }
    if (chosen===1) effect(3,.13);
  }
}
let lastActivate = -Infinity;
function activatePet() {
  if (!state) return;
  const now = performance.now();
  if (now - lastActivate < 180) return;
  lastActivate = now;
  requestQuotaRefresh();
  if (state.compact || state.bubbleClosing) {
    page = 0;
    draw(state);
    api.call('bubble', false);
  } else if (page !== 0) {
    page = 0;
    draw(state);
  }
  interaction();
}
pet.onclick = () => { if (!dragged) activatePet(); };
by('love').onclick=()=>{lastActivity=performance.now();affection();};
function requestQuotaRefresh() {
  lastActivity=performance.now();
  if (state?.settings.motion && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const icon=by('refresh').firstElementChild;
    for (const animation of icon.getAnimations()) animation.cancel();
    icon.animate([{transform:'rotate(0deg)'},{transform:'rotate(360deg)'}],{duration:430,easing:'ease-out'});
  }
  return api.call('refresh-quota').then(res => {
    if (res?.state) draw(res.state);
    return res;
  });
}
by('refresh').onclick=requestQuotaRefresh;
setInterval(()=>{
  const now=performance.now();
  if (!state || press || document.hidden || now-lastActivity<25000 || now-lastIdleCheck<14000) return;
  lastIdleCheck=now;
  if (Math.random()<.55) effect(2,Math.random()<.5 ? -.27 : .25);
  else { const idleFaces=[0,4,7,11]; temporary(idleFaces[Math.floor(Math.random()*idleFaces.length)],3000); }
},5000);
api.onUpdate(draw);
api.call('get').then(draw);
face(null);
function prewarm() {
  ensureAudio();
  const images = [...document.images, ...faceImages.filter(Boolean)];
  for (const img of images) {
    if (img.decode) img.decode().catch(() => {});
  }
  void by('bubble').offsetWidth;
  void by('ornaments').offsetWidth;
}
prewarm();
pet.addEventListener('pointerenter', prewarm, { once: true });

