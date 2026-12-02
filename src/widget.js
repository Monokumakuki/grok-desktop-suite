const api = window.grokSuite;
const by = id => document.getElementById(id);
const easterEggs = ['眨眼','得意','鼓脸','惊讶','闭眼笑','委屈',null,'害羞抿笑','挑眉质疑','召唤X斧','傲娇忍笑','闭眼偷笑','眯眼坏笑','挑眉挑衅'];
const effects = ['X斧头','X斧光','Q版小蝙蝠','金色闪光'];
const dialogues = [
  "本小姐替你盯着。", "再写一点？我等你。", "斧头有点重，秘密更重。", "嗯，接着说。",
  "我只是刚好在这里。", "不着急，先喝口水。", "你刚刚是不是抄了我的思路？", "再盯下去，皇冠都要戴歪了。",
  "有进展就叫我。", "这段挺像样。", "先试试看，说不定行。", "我听着呢。",
  "回答完记得伸个懒腰。", "你把问题拆开，我把斧头放下。", "谁说蝙蝠只在夜里工作？", "要我看一眼吗？",
  "这事儿可以再想想。", "今晚允许你早点睡。", "我看起来很严肃吗？", "好，轮到下一步。",
  "没关系，再来一遍。", "别熬得比我还晚。", "偶尔也要让脑子歇会儿。", "好奇是好事。",
  "我有一个更省力的点子。", "不用急着给答案。", "皇冠很轻，是你在紧张。", "你这儿少了一句解释。",
  "我把位置让给你。", "再喝一口水。", "我在这儿，没走。", "你继续，我先眨个眼。",
  "这步算过了。", "想好再动手。", "换个角度看看。", "我在数你改了几遍。",
  "斧头只拿来撑场面。", "这个问题有点意思。", "先存一下再试。", "刚才那个主意可以留着。",
  "我可没在打瞌睡。", "你也可以休息五分钟。", "哦？原来如此。", "这句说得明白。",
  "让我猜猜，你又在改细节。", "我最喜欢你认真说重点。", "小蝙蝠今天请假了。", "差一点点就能收工了。",
  "别忘了看结果。", "有空把桌面整理一下。", "不用替我扶皇冠。", "好像还有一种解法。",
  "我同意一半。", "把这次的想法记下来。", "不清楚就再检查一遍。", "别把计划写得比斧头还沉。",
  "刚才那下算给你加油。", "我想看你下一版。", "你说慢一点，我跟得上。", "留点时间给自己。",
  "试成了就告诉我。", "这页看完就休息？", "我陪你把最后一步做完。", "辛苦了，今天到这也可以。"
];
const asset = (folder, id, names) => '../assets/' + folder + '/' + String(id + 1).padStart(2,'0') + '-' + names[id] + '.png';
let state, page = 0, dialogue = 0, last = -Infinity, lastRare = -Infinity, faceTimeout, press, dragged, audio;
let previousDock,dockEffect;
let lastActivity=performance.now();
let lastIdleCheck=lastActivity;
const pose = by('pose');
const expression = by('expression');
let shownFace = null;
const faceImages = easterEggs.map((name, i) => {
  if (!name) return null;
  const art = new Image();
  art.src = asset('表情图层',i,easterEggs);
  return art;
});
function face(index) {
  shownFace = index;
  if (index == null) { expression.hidden = true; return; }
  const art = faceImages[index];
  if (!art) return;
  const show = () => {
    if (shownFace !== index) return;
    expression.src = art.src;
    expression.hidden = false;
  };
  if (art.complete && art.naturalWidth) show();
  else art.addEventListener('load',show,{once:true});
}
function temporary(index, ms) {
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
  const cached=live && (value.quotaStatus!=='ok' || Date.now()-live.sampledAt>120000);
  const quotaLabel=live ? (cached?'官网缓存 · 每周剩余':'官方账户 · 每周剩余') : '';
  const primary=live ? Math.round(live.remaining*10)/10 : value.settings.quotaCurrent;
  const quotaHint=live ? (cached && value.quotaMessage ? quotaLabel+' · '+value.quotaMessage : quotaLabel) : (value.quotaMessage || (value.settings.manualQuota ? '当前周期剩余 · 手动记录' : '请在插件内的官方用量窗口登录并打开 Usage（系统浏览器或 Grok Bot 的登录不会同步）'));
  const data = [
    ['Grok 额度',live || value.settings.manualQuota ? primary+'%' : '—',quotaHint],
    ['Grok 碎碎念',dialogues[dialogue],'点击角色换一句'],
    ['今日用量 · 本机','—','暂无可验证的用量数据'],
    ['最近一步','—',value.info.available ? '已检测到 Grok Bot · 步骤状态未知' : '等待 Grok Bot']
  ][page];
  ['title','value','sub'].forEach((id, i) => by(id).textContent = data[i]);
  by('meter').hidden = page !== 0;
  by('quota-settings').hidden=page!==0;
  by('quota-settings').textContent=live && value.quotaStatus==='ok' ? '刷新官方用量' : '打开官方用量';
  const week=by('quota-week');
  week.hidden=page!==0 || !!live || !value.settings.manualQuota;
  by('week-value').textContent=value.settings.quotaWeek+'%';
  by('week-fill').style.width=value.settings.quotaWeek+'%';
  const bar = by('meter').firstElementChild;
  bar.hidden = !live && !value.settings.manualQuota;
  bar.style.width = primary+'%';
  by('page').textContent = (page + 1) + ' / 4';
}
function setPage(delta) { page = (page + delta + 4) % 4; if (state) draw(state); }
by('prev').onclick = () => setPage(-1);
by('next').onclick = () => setPage(1);
by('quota-settings').onclick=()=>state?.accountQuota && state.quotaStatus==='ok' ? requestQuotaRefresh() : api.call('official-usage');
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
  if (state.compact || state.bubbleClosing) api.call('bubble',false);
  else if (page===1 && now-last>=125) { dialogue=(dialogue+1)%dialogues.length; draw(state); }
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
  return api.call('refresh-quota');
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

