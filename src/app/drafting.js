// Millimetre based SVG engineering drafting mode and local Codex bridge chat.
(() => {
  const $ = s => document.querySelector(s);
  const STORE = 'mcc-engineering-drawing-v1';
  const NS = 'http://www.w3.org/2000/svg';
  const sheet = { A4: { w: 297, h: 210 }, A3: { w: 420, h: 297 } };
  let data = { name: 'Untitled drawing', paper: 'A4', snap: true, items: [] };
  let tool = 'select', selected = null, start = null, preview = null, undoStack = [], zoom = 1, busy = false;
  const svg = $('#draftSvg'), stage = $('#draftStage'), status = $('#draftStatus');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
  const num = n => Math.round(Number(n) * 10) / 10;
  const id = () => globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2);
  try { const saved = JSON.parse(localStorage.getItem(STORE)); if (saved && Array.isArray(saved.items)) data = { ...data, ...saved }; } catch {}
  $('#draftName').value = data.name;
  $('#draftPaper').value = data.paper;
  $('#draftSnap').checked = data.snap;

  function save() { data.name = $('#draftName').value || 'Untitled drawing'; data.paper = $('#draftPaper').value; data.snap = $('#draftSnap').checked; try { localStorage.setItem(STORE, JSON.stringify(data)); } catch {} }
  function point(e) { const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; const q = p.matrixTransform(svg.getScreenCTM().inverse()); const s = data.snap ? 1 : 0.1; return { x: num(Math.round(q.x / s) * s), y: num(Math.round(q.y / s) * s) }; }
  function setStatus(text) { status.textContent = text; }
  function render() {
    const { w, h } = sheet[data.paper] || sheet.A4;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`); svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    svg.innerHTML = `<defs><pattern id="minorGrid" width="1" height="1" patternUnits="userSpaceOnUse"><path d="M 1 0 L 0 0 0 1" fill="none" stroke="#e7ece9" stroke-width=".16"/></pattern><pattern id="majorGrid" width="10" height="10" patternUnits="userSpaceOnUse"><rect width="10" height="10" fill="url(#minorGrid)"/><path d="M 10 0 L 0 0 0 10" fill="none" stroke="#d2dbd5" stroke-width=".28"/></pattern><marker id="arrow" markerWidth="4" markerHeight="4" refX="2" refY="2" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M 4 0 L 0 2 L 4 4" fill="none" stroke="#263b35" stroke-width=".45"/></marker></defs><rect width="${w}" height="${h}" fill="#fff"/><rect width="${w}" height="${h}" fill="url(#majorGrid)"/><rect x="5" y="5" width="${w-10}" height="${h-10}" fill="none" stroke="#aab7af" stroke-width=".35"/>` + data.items.map(itemHTML).join('') + (preview ? itemHTML(preview, true) : '');
    svg.querySelectorAll('[data-id]').forEach(el => { el.onclick = e => { e.stopPropagation(); selected = el.dataset.id; render(); showProperties(); }; });
    showProperties();
  }
  function itemHTML(o, ghost = false) {
    const common = `data-id="${esc(o.id)}" class="draft-item ${selected===o.id?'is-selected':''} ${ghost?'is-ghost':''}"`;
    const stroke = ghost ? '#168b75' : '#172b25';
    if (o.type === 'line') return `<line ${common} x1="${o.x1}" y1="${o.y1}" x2="${o.x2}" y2="${o.y2}" stroke="${stroke}" stroke-width=".45" vector-effect="non-scaling-stroke"/>`;
    if (o.type === 'rect') return `<rect ${common} x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" fill="none" stroke="${stroke}" stroke-width=".45" vector-effect="non-scaling-stroke"/>`;
    if (o.type === 'circle') return `<circle ${common} cx="${o.cx}" cy="${o.cy}" r="${o.r}" fill="none" stroke="${stroke}" stroke-width=".45" vector-effect="non-scaling-stroke"/>`;
    if (o.type === 'diam') { const ex=o.cx+o.r*.72, ey=o.cy-o.r*.72; return `<g ${common} fill="none" stroke="${stroke}" stroke-width=".32" vector-effect="non-scaling-stroke"><line x1="${o.cx}" y1="${o.cy}" x2="${ex}" y2="${ey}" marker-start="url(#arrow)"/><text x="${ex+2}" y="${ey-1}" stroke="none" fill="#263b35" font-size="3.2" font-family="Arial">Ø ${(o.r*2).toFixed(1)}</text></g>`; }
    if (o.type === 'dim') { const mid=(o.x1+o.x2)/2, my=(o.y1+o.y2)/2-3; return `<g ${common} fill="none" stroke="${stroke}" stroke-width=".32" vector-effect="non-scaling-stroke"><line x1="${o.x1}" y1="${o.y1}" x2="${o.x2}" y2="${o.y2}" marker-start="url(#arrow)" marker-end="url(#arrow)"/><line x1="${o.x1}" y1="${o.y1-2}" x2="${o.x1}" y2="${o.y1+2}"/><line x1="${o.x2}" y1="${o.y2-2}" x2="${o.x2}" y2="${o.y2+2}"/><text x="${mid}" y="${my}" text-anchor="middle" stroke="none" fill="#263b35" font-size="3.2" font-family="Arial">${(Math.hypot(o.x2-o.x1,o.y2-o.y1)).toFixed(1)}</text></g>`; }
    if (o.type === 'text') return `<text ${common} x="${o.x}" y="${o.y}" fill="${stroke}" font-size="${o.size||4}" font-family="Arial">${esc(o.text||'Note')}</text>`;
    return '';
  }
  function showProperties() {
    const o = data.items.find(i => i.id === selected); $('#draftSelection').textContent = o ? o.type.toUpperCase() : 'No selection';
    const host = $('#draftProperties');
    if (!o) { host.innerHTML = '<p>Select a drawing item to inspect its exact coordinates and dimensions.</p>'; return; }
    const fields = o.type==='line'||o.type==='dim' ? [['x1','X1'],['y1','Y1'],['x2','X2'],['y2','Y2']] : o.type==='rect' ? [['x','X'],['y','Y'],['w','Width'],['h','Height']] : o.type==='circle'||o.type==='diam' ? [['cx','Center X'],['cy','Center Y'],['r','Radius']] : [['x','X'],['y','Y'],['text','Text']];
    host.innerHTML = `<div class="draft-fields">${fields.map(([key,label])=>`<label>${label}<input data-prop="${key}" ${key==='text'?'type="text"':'type="number" step="0.1"'} value="${esc(o[key])}"></label>`).join('')}</div><button type="button" id="draftApplyProps">Apply exact values</button><p>All geometry is stored in mm.</p>`;
    $('#draftApplyProps').onclick = () => { host.querySelectorAll('[data-prop]').forEach(input => { const key=input.dataset.prop; o[key]=key==='text'?input.value:num(input.value); }); save(); render(); };
  }
  function setTool(t) { tool=t; document.querySelectorAll('.draft-tools [data-tool]').forEach(b=>b.classList.toggle('active',b.dataset.tool===t)); svg.style.cursor=t==='select'?'default':'crosshair'; }
  function add(item) { undoStack.push(JSON.stringify(data.items)); data.items.push({id:id(),...item}); selected=data.items.at(-1).id; save(); render(); }
  function geometry(a,b) { return {x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),w:num(Math.abs(a.x-b.x)),h:num(Math.abs(a.y-b.y))}; }
  svg.addEventListener('pointermove', e => { try { const p=point(e); $('#draftCoordinate').textContent=`X ${p.x.toFixed(1)} · Y ${p.y.toFixed(1)} mm`; if (!start) return; if(tool==='line'||tool==='dim') preview={id:'preview',type:tool,x1:start.x,y1:start.y,x2:p.x,y2:p.y}; else if(tool==='rect') preview={id:'preview',type:'rect',...geometry(start,p)}; else if(tool==='circle') preview={id:'preview',type:'circle',cx:start.x,cy:start.y,r:num(Math.hypot(p.x-start.x,p.y-start.y))}; render(); } catch {} });
  svg.addEventListener('pointerdown', e => { if(e.button!==0)return; const p=point(e); if(tool==='select'){const hit=e.target.closest('[data-id]'); selected=hit?.dataset.id||null; showProperties(); render(); return;} if(tool==='text'){const text=prompt('Drawing note:'); if(text)add({type:'text',x:p.x,y:p.y,text,size:4}); return;} start=p; preview=null; svg.setPointerCapture(e.pointerId); });
  svg.addEventListener('pointerup', e => { if(!start)return; const p=point(e), a=start; start=null; preview=null; if(tool==='line')add({type:'line',x1:a.x,y1:a.y,x2:p.x,y2:p.y}); else if(tool==='dim')add({type:'dim',x1:a.x,y1:a.y,x2:p.x,y2:p.y}); else if(tool==='rect'){const g=geometry(a,p);if(g.w>0&&g.h>0)add({type:'rect',...g});} else if(tool==='circle'){const r=num(Math.hypot(p.x-a.x,p.y-a.y));if(r>0)add({type:'circle',cx:a.x,cy:a.y,r});} render(); });
  document.querySelectorAll('.draft-tools [data-tool]').forEach(b=>b.onclick=()=>setTool(b.dataset.tool));
  $('#draftDelete').onclick=()=>{if(!selected)return;undoStack.push(JSON.stringify(data.items));data.items=data.items.filter(i=>i.id!==selected);selected=null;save();render();};
  $('#draftUndo').onclick=()=>{if(!undoStack.length)return;data.items=JSON.parse(undoStack.pop());selected=null;save();render();};
  $('#draftPaper').onchange=()=>{save();render();}; $('#draftSnap').onchange=()=>{save();setStatus(data.snap?'Snap on · 1 mm':'Snap off · 0.1 mm');}; $('#draftName').onchange=save;
  $('#draftZoomIn').onclick=()=>{zoom=Math.min(2,zoom+.1);svg.style.transform=`scale(${zoom})`;}; $('#draftZoomOut').onclick=()=>{zoom=Math.max(.5,zoom-.1);svg.style.transform=`scale(${zoom})`;}; $('#draftZoomFit').onclick=()=>{zoom=1;svg.style.transform='';};
  $('#draftExport').onclick=()=>{const {w,h}=sheet[data.paper];const body=data.items.map(o=>itemHTML(o).replace(/ class="draft-item [^"]*"/,'')).join('');const defs='<defs><marker id="arrow" markerWidth="4" markerHeight="4" refX="2" refY="2" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M 4 0 L 0 2 L 4 4" fill="none" stroke="#263b35" stroke-width=".45"/></marker></defs>';const out=`<svg xmlns="${NS}" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}">${defs}<rect width="${w}" height="${h}" fill="white"/>${body}</svg>`;download(out,(data.name||'drawing').replace(/[^\w.-]+/g,'_')+'.svg','image/svg+xml');};
  $('#draftSave').onclick=()=>download(JSON.stringify({format:'mcc-engineering-drawing',version:1,...data},null,2),(data.name||'drawing').replace(/[^\w.-]+/g,'_')+'.json','application/json');
  function download(content,name,type){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([content],{type}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}
  function appendMessage(role,text){const m=document.createElement('div');m.className=`draft-msg ${role}`;m.textContent=text;$('#draftMessages').append(m);$('#draftMessages').scrollTop=$('#draftMessages').scrollHeight;}
  async function bridgeStatus(){try{const r=await fetch('/api/codex/status');const d=await r.json();$('#codexStatus').textContent=d.available?`Connected · ${d.version}`:(d.error||'Codex CLI unavailable');}catch{$('#codexStatus').textContent='Local server unavailable';}}
  $('#codexReconnect').onclick=bridgeStatus; void bridgeStatus();
  $('#draftChat').onsubmit=async e=>{e.preventDefault();if(busy)return;const promptText=$('#draftPrompt').value.trim();if(!promptText)return;$('#draftPrompt').value='';appendMessage('user',promptText);busy=true;$('#draftSend').disabled=true;$('#draftSend').textContent='Codex is thinking…';setStatus('Waiting for local Codex…');try{const r=await fetch('/api/codex/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt:promptText,drawing:{name:data.name,paper:data.paper,units:'mm',items:data.items}})});const d=await r.json();if(!r.ok)throw Error(d.error||'Codex bridge request failed');let reply=d.reply||'Done.';try{const parsed=JSON.parse(reply);if(Array.isArray(parsed.actions)){for(const a of parsed.actions){const type=a.type;if(!['line','rect','circle','dim','diam','text'].includes(type))continue;const item={...a,id:id()};delete item.action;if(type==='rect'){item.x=num(item.x);item.y=num(item.y);item.w=num(item.w);item.h=num(item.h);}if(type==='circle'||type==='diam'){item.cx=num(item.cx);item.cy=num(item.cy);item.r=num(item.r);}if(type==='line'||type==='dim'){for(const k of ['x1','y1','x2','y2'])item[k]=num(item[k]);}if(type==='text'){item.x=num(item.x);item.y=num(item.y);item.size=num(item.size||4);item.text=String(item.text||'Note').slice(0,120);}data.items.push(item);}if(parsed.actions.length){undoStack.push(JSON.stringify(data.items.slice(0,-parsed.actions.length)));selected=data.items.at(-1).id;save();render();}reply=parsed.reply||`${parsed.actions.length} drawing item(s) added. Review the geometry and dimensions.`;}}catch{}appendMessage('assistant',reply);setStatus('Codex replied · Drawing is editable');}catch(error){appendMessage('assistant',`Bridge error: ${error.message}`);setStatus('Bridge request failed');}finally{busy=false;$('#draftSend').disabled=false;$('#draftSend').textContent='Ask Codex ↗';}};
  document.addEventListener('keydown',e=>{if(e.target.matches('input,textarea,select'))return;const keys={v:'select',l:'line',r:'rect',c:'circle',d:'dim',t:'text'};if(keys[e.key.toLowerCase()])setTool(keys[e.key.toLowerCase()]);if(e.key==='Delete'||e.key==='Backspace')$('#draftDelete').click();});
  $('#toggleDrafting').onclick=()=>{const open=$('#engineeringMode').hidden;$('#engineeringMode').hidden=!open;$('.app').hidden=open;$('#toggleDrafting').setAttribute('aria-pressed',String(open));if(open)render();};
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('#engineeringMode').hidden){$('#engineeringMode').hidden=true;$('.app').hidden=false;$('#toggleDrafting').setAttribute('aria-pressed','false');}});
  render();
})();
