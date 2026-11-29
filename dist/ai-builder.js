'use strict';
(()=>{
 const $=s=>document.querySelector(s);
 const link=document.createElement('link');link.rel='stylesheet';link.href='ai-builder.css?v=20261128.2';document.head.append(link);
 const main=document.querySelector('main');
 const panel=document.createElement('section');panel.id='aiBuilder';panel.className='ai-builder ai-compact';panel.setAttribute('aria-label','AI circuit builder');
 panel.innerHTML=`<div class="ai-heading"><div class="ai-title"><span class="ai-spark" aria-hidden="true">✳</span><small id="aiState">Choose a sign-in method</small></div><div class="ai-auth-options"><button type="button" id="apiKeyMode" class="ai-auth-choice active">API key</button><button type="button" id="geminiMode" class="ai-auth-choice">Gemini</button><button type="button" id="chatGPTMode" class="ai-auth-choice">ChatGPT</button></div><div class="ai-actions"><a id="aiChatUsage" class="ai-usage" href="https://chatgpt.com/settings/usage" target="_blank" rel="noopener" hidden>Usage</a><button type="button" id="aiDisconnect" class="ai-disconnect" hidden>Clear key</button><button type="button" id="aiChatDisconnect" class="ai-disconnect" hidden>Disconnect</button><button type="button" id="closeAI" class="dock-close" aria-label="Close AI chat">×</button></div></div><p id="chatGPTNotice" class="ai-auth-notice" hidden>ChatGPT plan sign-in works in local MCC. <a href="https://openai.com/form/sign-in-with-chatgpt-interest/" target="_blank" rel="noopener">Request hosted access</a></p><div id="aiMessages" class="ai-messages" aria-live="polite" hidden></div><form id="aiForm" class="ai-form"><label class="sr-only" id="aiInputLabel" for="aiPrompt">OpenAI or Gemini API key</label><input id="aiPrompt" type="password" autocomplete="off" spellcheck="false" maxlength="1200" placeholder="Paste your OpenAI or Gemini API key" title="API keys stay in this tab. Check part ratings before wiring real hardware." required><button id="aiSend" class="primary" type="submit" aria-label="Check API key">Connect</button></form>`;
 main.append(panel);
 const keyStatus=$('#aiState'),disconnect=$('#aiDisconnect'),chatDisconnect=$('#aiChatDisconnect'),chatUsage=$('#aiChatUsage'),form=$('#aiForm'),prompt=$('#aiPrompt'),send=$('#aiSend'),messages=$('#aiMessages'),inputLabel=$('#aiInputLabel'),apiMode=$('#apiKeyMode'),geminiMode=$('#geminiMode'),chatMode=$('#chatGPTMode'),chatNotice=$('#chatGPTNotice');
 $('#closeAI').onclick=()=>window.setChatOpen(false);
 let apiKey='',geminiApiKey='',busy=false,history=[],provider='apiKey',chatSession=null,chatModels=[],geminiLocal=null,userChoseMode=false;
 function setActiveButton(btn){for(const b of [apiMode,geminiMode,chatMode])b.classList.toggle('active',b===btn)}
 function addMessage(role,text,sources=[]){messages.hidden=false;const el=document.createElement('div');el.className=`ai-message ${role}`;el.textContent=text;messages.append(el);if(role==='assistant'&&sources.length){const refs=document.createElement('div');refs.className='ai-sources';const label=document.createElement('strong');label.textContent='Research sources';refs.append(label);for(const source of sources.slice(0,5)){if(!source||typeof source.url!=='string'||!/^https:\/\//.test(source.url))continue;const a=document.createElement('a');a.href=source.url;a.target='_blank';a.rel='noopener noreferrer';a.textContent=source.title||new URL(source.url).hostname;refs.append(a)}if(refs.childElementCount>1)messages.append(refs)}messages.scrollTop=messages.scrollHeight}
 function setApiKeyView(){provider='apiKey';setActiveButton(apiMode);chatNotice.hidden=true;chatDisconnect.hidden=true;chatUsage.hidden=true;disconnect.hidden=!apiKey;prompt.disabled=false;prompt.type=apiKey?'text':'password';prompt.placeholder=apiKey?'Describe a circuit idea…':'Paste your OpenAI or Gemini API key';inputLabel.textContent=apiKey?'Describe a circuit idea':'OpenAI or Gemini API key';keyStatus.textContent=apiKey?(apiKey.startsWith('AIza')?'Gemini API connected · MCC AI ready':'API key connected · MCC AI ready'):'OpenAI API key (or Gemini) · Connect to build';send.disabled=false;send.textContent=apiKey?'Build':'Connect';send.setAttribute('aria-label',apiKey?'Build this idea':'Check API key');panel.classList.toggle('ai-ready',!!apiKey)}
 function setGeminiView(){setActiveButton(geminiMode);chatNotice.hidden=true;chatDisconnect.hidden=true;chatUsage.hidden=true;if(geminiLocal?.available){provider='gemini';disconnect.hidden=true;prompt.disabled=false;prompt.type='text';prompt.placeholder='Describe a circuit idea…';inputLabel.textContent='Describe a circuit idea';keyStatus.textContent=`Using local Gemini · ${geminiLocal.model||'agy'}`;send.disabled=false;send.innerHTML='Build <span>↗</span>';send.setAttribute('aria-label','Build this idea');panel.classList.add('ai-ready');return}provider='geminiApi';disconnect.hidden=!geminiApiKey;prompt.disabled=false;prompt.type=geminiApiKey?'text':'password';prompt.placeholder=geminiApiKey?'Describe a circuit idea…':'Paste your Gemini API key';inputLabel.textContent=geminiApiKey?'Describe a circuit idea':'Gemini API key';keyStatus.textContent=geminiApiKey?'Gemini API connected · MCC AI ready':'Gemini API key · Connect to build';send.disabled=false;send.textContent=geminiApiKey?'Build':'Connect';send.setAttribute('aria-label',geminiApiKey?'Build this idea':'Check Gemini API key');panel.classList.toggle('ai-ready',!!geminiApiKey)}
 function setChatGPTView(){provider='chatgpt';setActiveButton(chatMode);disconnect.hidden=true;chatUsage.hidden=!chatSession?.sharing;chatNotice.hidden=localOnly;chatDisconnect.hidden=!chatSession?.sharing;prompt.disabled=!chatSession?.sharing;prompt.type='text';prompt.placeholder=chatSession?.sharing?'Describe a circuit idea…':'Choose ChatGPT plan to sign in';inputLabel.textContent='Describe a circuit idea';keyStatus.textContent=chatSession?.sharing?`Using ChatGPT plan · ${chatSession.profileLabel||'Connected'}`:localOnly?'Sign in with ChatGPT to build':'Hosted ChatGPT sign-in needs approval';send.disabled=!chatSession?.sharing;send.textContent=chatSession?.sharing?'Build':'Connect';send.setAttribute('aria-label',chatSession?.sharing?'Build this idea':'Connect ChatGPT');panel.classList.toggle('ai-ready',!!chatSession?.sharing)}
 function setConnected(isGeminiKey=false){prompt.value='';if(isGeminiKey){setGeminiView()}else{provider='apiKey';setApiKeyView()}addMessage('assistant','Your key works. Describe a circuit and I’ll add the supported parts and connections.')}
 apiMode.onclick=()=>{userChoseMode=true;setApiKeyView()};
 geminiMode.onclick=()=>{userChoseMode=true;setGeminiView();if(geminiLocal?.available||geminiApiKey)prompt.focus()};
 disconnect.onclick=()=>{if(provider==='geminiApi'){geminiApiKey='';history=[];prompt.value='';setGeminiView()}else{apiKey='';history=[];prompt.value='';setApiKeyView()}addMessage('assistant','The API key was cleared from this tab. Paste a key to reconnect.')};
 const localOnly=['localhost','127.0.0.1'].includes(location.hostname);
 async function refreshLocalProviders(){if(!localOnly)return;const [chatRes,gemRes]=await Promise.allSettled([(async()=>{const response=await fetch('/api/chatgpt/session');if(!response.ok)return null;const data=await response.json();chatSession=data.session;if(chatSession?.sharing){const models=await fetch('/api/chatgpt/models');const list=await models.json();chatModels=list.models||[];return true}return false})(),(async()=>{const response=await fetch('/api/gemini/status');if(!response.ok)return null;const data=await response.json();if(data?.available){geminiLocal=data;return true}return false})()]);if(userChoseMode)return;if(chatRes.status==='fulfilled'&&chatRes.value){setChatGPTView()}else if(gemRes.status==='fulfilled'&&gemRes.value){setGeminiView()}}
 async function connectChatGPT(){if(!localOnly||busy)return;busy=true;chatMode.disabled=true;chatMode.textContent='Signing in…';keyStatus.textContent='Complete sign-in in the browser that opens…';try{const response=await fetch('/api/chatgpt/sign-in',{method:'POST'});const data=await response.json();if(!response.ok)throw Error(data.error||'ChatGPT sign-in did not complete.');chatSession=data.session;const modelResponse=await fetch('/api/chatgpt/models');const modelData=await modelResponse.json();if(!modelResponse.ok)throw Error(modelData.error||'Could not load ChatGPT models.');chatModels=modelData.models||[];history=[];prompt.value='';setChatGPTView();addMessage('assistant',`Connected to ${chatSession.profileLabel||'ChatGPT'}. Using your ChatGPT plan with MCC.`)}catch(error){keyStatus.textContent='ChatGPT sign-in failed';addMessage('assistant',error.message)}finally{busy=false;chatMode.disabled=false;chatMode.textContent='ChatGPT'}};
 chatMode.onclick=()=>{userChoseMode=true;setChatGPTView();if(localOnly&&!chatSession?.sharing)void connectChatGPT()};
 chatDisconnect.onclick=async()=>{chatDisconnect.disabled=true;try{const response=await fetch('/api/chatgpt/disconnect',{method:'POST'}),data=await response.json();if(!response.ok)throw Error(data.error||'Could not disconnect ChatGPT.');chatSession=data.session;chatModels=[];history=[];prompt.value='';if(geminiLocal?.available)setGeminiView();else setApiKeyView();addMessage('assistant','ChatGPT was disconnected from MCC.')}catch(error){addMessage('assistant',error.message)}finally{chatDisconnect.disabled=false}};
 setApiKeyView();void refreshLocalProviders();
 function currentState(){return {components:window.CanvasAI.current()}}
 async function ask(idea){
  const endpoint=window.CANVAS_AI_ENDPOINT||'/api/build';
  const activeKey=provider==='geminiApi'?geminiApiKey:provider==='apiKey'?apiKey:'';
  const canStream=typeof window.CanvasAI?.beginStream==='function';
  const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'build',provider,apiKey:activeKey,idea,context:currentState(),history:history.slice(-8),stream:canStream})});
  const contentType=(response.headers?.get?.('content-type')||'').toLowerCase();
  if(response.ok&&canStream&&contentType.includes('text/event-stream')){
   window.CanvasAI.beginStream();
   let summary='Build added.',sources=[],streamError=null;
   const handleFrame=rawFrame=>{
    let ev='message',dataLines=[];
    for(const raw of rawFrame.split(/\r?\n/)){
     if(raw.startsWith('event:'))ev=raw.slice(6).trim();
     else if(raw.startsWith('data:'))dataLines.push(raw.slice(5).trim());
    }
    if(!dataLines.length)return;
    let payload;try{payload=JSON.parse(dataLines.join('\n'))}catch{return}
    if(ev==='status'&&payload.message){keyStatus.textContent=payload.message}
    else if(ev==='component'&&payload.component){
     const info=window.CanvasAI.addComponent(payload.component,payload.definition||null);
     keyStatus.textContent=`Placed ${info.label} (${info.added})…`;
    }else if(ev==='wire'&&payload.wire){
     const info=window.CanvasAI.addWire(payload.wire);
     if(!info.skipped)keyStatus.textContent=`Wired connection ${info.connected}…`;
    }else if(ev==='done'){
     if(payload.summary)summary=payload.summary;
     if(Array.isArray(payload.sources))sources=payload.sources;
    }else if(ev==='error'){
     streamError=payload.error||'Streaming build failed.';
    }
   };
   try{
    let buf='';
    if(response.body&&typeof response.body.getReader==='function'&&typeof TextDecoder==='function'){
     const reader=response.body.getReader(),decoder=new TextDecoder();
     while(true){
      const {value,done}=await reader.read();
      if(done)break;
      buf+=decoder.decode(value,{stream:true});
      let sep;
      while((sep=buf.search(/\r?\n\r?\n/))!==-1){
       const frame=buf.slice(0,sep);
       buf=buf.slice(sep+(buf[sep]==='\r'?4:2));
       handleFrame(frame);
      }
     }
    }else{
     buf=await response.text();
    }
    if(buf.trim())for(const frame of buf.split(/\r?\n\r?\n/))handleFrame(frame);
    const counts=window.CanvasAI.endStream();
    if(streamError&&!counts.added&&!counts.connected)throw Error(streamError);
    if(streamError)summary=`${summary} (Stopped early: ${streamError})`;
    return {summary,...counts,sources};
   }catch(err){
    window.CanvasAI.abortStream();
    throw err;
   }
  }
  let data;try{data=await response.json()}catch{throw Error(response.status===404?'No AI server is deployed at this site. Deploy the project server or configure its HTTPS URL in dist/ai-config.js.':'The project server returned an unreadable response.')}
  if(!response.ok)throw Error(data?.error||`The project server could not complete this request (${response.status}).`);
  if(!data?.plan)throw Error('The project server did not return a build plan. Try describing the circuit more simply.');
  if(Array.isArray(data.definitions)&&data.definitions.length){
   const definitions=new Map(ComponentRegistry.all().map(def=>[def.id,def]));
   for(const def of data.definitions)definitions.set(def.id,def);
   window.refreshComponentRegistry([...definitions.values()]);
  }
  const applied=window.CanvasAI.apply(data.plan);return {summary:data.plan.summary, ...applied,sources:Array.isArray(data.sources)?data.sources:[]};
 }
 async function checkKey(candidate,mode='apiKey'){const endpoint=window.CANVAS_AI_ENDPOINT||'/api/build';const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'check',provider:mode,apiKey:candidate})});let data;try{data=await response.json()}catch{throw Error(response.status===404?'No AI server is deployed at this site. Configure its HTTPS URL in dist/ai-config.js.':'The project server returned an unreadable response.')};if(!response.ok||!data?.valid)throw Error(data?.error||`The project server could not check this key (${response.status}).`)}
 form.onsubmit=async e=>{e.preventDefault();if(busy)return;const value=prompt.value.trim();if(!value)return;
  if(provider==='chatgpt'&&!chatSession?.sharing)return;
  if((provider==='apiKey'&&!apiKey)||(provider==='geminiApi'&&!geminiApiKey)){const isGem=provider==='geminiApi';busy=true;send.disabled=true;send.textContent='Checking…';keyStatus.textContent='Checking whether the key works…';try{await checkKey(value,provider);if(isGem)geminiApiKey=value;else apiKey=value;setConnected(isGem)}catch(err){keyStatus.textContent='Could not verify key';addMessage('assistant',`I couldn’t connect that key: ${err.message}`)}finally{busy=false;send.disabled=false;if((isGem&&!geminiApiKey)||(!isGem&&!apiKey))send.textContent='Connect';prompt.focus()}return}
  const idea=value;
  prompt.value='';addMessage('user',idea);busy=true;send.disabled=true;send.textContent='Building…';keyStatus.textContent=provider==='gemini'?'Gemini is designing your circuit…':'Thinking and checking connections…';
  try{const result=await ask(idea);const parts=result.added?`${result.added} part${result.added===1?'':'s'}`:'existing parts';const wires=result.connected?` and ${result.connected} connection${result.connected===1?'':'s'}`:'';const note=`${result.summary||'Build added.'} Added ${parts}${wires}. Press Run simulation when you’re ready.`;addMessage('assistant',note,result.sources);history.push({role:'user',content:idea},{role:'assistant',content:note});history=history.slice(-12)}catch(err){addMessage('assistant',`I couldn’t build that yet: ${err.message}`)}finally{busy=false;if(provider==='chatgpt')setChatGPTView();else if(provider==='gemini'||provider==='geminiApi')setGeminiView();else setApiKeyView();if((provider==='chatgpt'&&chatSession?.sharing)||(provider==='gemini'&&geminiLocal?.available)||(provider==='geminiApi'&&geminiApiKey)||(provider==='apiKey'&&apiKey))send.innerHTML='Build <span>↗</span>';prompt.focus()}
 };
 prompt.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();form.requestSubmit()}});
})();
