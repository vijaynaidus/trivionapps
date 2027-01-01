export const browserReliability = String.raw`
let remoteRevision=null,remoteLoaded=false,syncPending=false,syncBlocked=false,syncDirty=false,syncRunning=false,syncMessage='Loading workspace',syncAccount='',lastSynced=null;
let syncGeneration=0,editVersion=0,recoveryUrl=null;
function draftKey(){return KEY+':draft:'+state.account;}
function showSync(){
 let panel=document.getElementById('saveStatus');
 if(!panel){panel=document.createElement('aside');panel.id='saveStatus';panel.setAttribute('role','status');panel.style.cssText='position:fixed;bottom:16px;right:16px;z-index:9999;max-width:min(520px,90vw);padding:12px 16px;border:1px solid #c9d5e2;border-radius:12px;background:white;box-shadow:0 4px 24px #17203322;font:13px sans-serif;';document.body.append(panel);}
 panel.hidden=!state.authenticated;
 panel.replaceChildren(document.createTextNode(syncMessage));
 if(syncBlocked||syncDirty){const button=document.createElement('button');button.textContent='Download unsaved changes';button.style.marginLeft='12px';button.onclick=()=>{const blob=new Blob([JSON.stringify({state,revision:remoteRevision},null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='dbvault-unsaved-workspace.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};panel.append(button);}
 if(recoveryUrl){const a=document.createElement('a');a.textContent='Download previous unsaved draft';a.href=recoveryUrl;a.download='dbvault-recovered-draft.json';a.style.display='block';panel.append(a);}
}
function keepDraft(){try{localStorage.setItem(draftKey(),JSON.stringify({state,revision:remoteRevision,savedAt:new Date().toISOString()}));}catch{syncMessage+=' Local recovery storage is unavailable; download your changes.';}}
function saveLocal(){
 if(!state.authenticated)return;
 syncDirty=true;editVersion++;keepDraft();
 if(!remoteLoaded||syncBlocked){syncMessage='Not saved. Reload the workspace before making more changes.';showSync();return;}
 if(state.transactionSnapshot){syncMessage='Local transaction draft. Not committed to the server.';showSync();return;}
 syncPending=true;syncMessage='Saving changes...';showSync();void flushSaves();
}
async function flushSaves(){
 if(syncRunning)return;
 syncRunning=true;
 const generation=syncGeneration,account=state.account;
 try{
  while(syncPending&&!syncBlocked&&!state.transactionSnapshot&&account===state.account&&generation===syncGeneration){
   syncPending=false;
   const snapshot=JSON.parse(JSON.stringify(state)),version=editVersion;
   const response=await fetch('/api/workspace',{method:'PUT',credentials:'same-origin',headers:{'Content-Type':'application/json','If-Match':remoteRevision},body:JSON.stringify({state:snapshot}),signal:AbortSignal.timeout(30000)});
   const body=await response.json();
   if(!response.ok)throw Error(body.error?.message||body.error||'Save failed.');
   if(account!==state.account||generation!==syncGeneration)return;
   const etag=response.headers.get('ETag');if(!etag)throw Error('Server did not confirm the saved revision.');
   remoteRevision=etag;lastSynced=snapshot;
   if(!syncPending&&version===editVersion){syncDirty=false;syncMessage='Saved to server';try{localStorage.removeItem(draftKey());}catch{}}
  }
 }catch(error){
  syncBlocked=true;syncPending=false;syncDirty=true;syncMessage='Not confirmed saved: '+error.message+' Download your changes before reloading.';keepDraft();
 }finally{syncRunning=false;showSync();}
}
async function loadRemote(){
 if(syncRunning||syncDirty)throw Error('Unsaved changes exist. Download them before reloading the server workspace.');
 remoteLoaded=false;syncMessage='Loading workspace...';showSync();
 try{
  const response=await fetch('/api/workspace',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(30000)});
  const body=await response.json();if(!response.ok)throw Error(body.error?.message||body.error||'Workspace unavailable.');
  const etag=response.headers.get('ETag');if(!etag)throw Error('Workspace version is unavailable.');
  if(body.state!==null&&(!body.state||!Array.isArray(body.state.databases)))throw Error('Invalid workspace returned. No data was replaced.');
  const account=state.account;
  state={...state,...(body.state||{databases:[]}),account,authenticated:true,result:null,transactionSnapshot:''};
  remoteRevision=etag;remoteLoaded=true;syncBlocked=false;syncAccount=account;lastSynced=JSON.parse(JSON.stringify(state));syncGeneration++;
  syncMessage='Loaded from server';
  if(recoveryUrl){URL.revokeObjectURL(recoveryUrl);recoveryUrl=null;}
  try{const draft=localStorage.getItem(draftKey());if(draft){syncMessage='A previous unsaved draft is available. Export it before making changes.';recoveryUrl=URL.createObjectURL(new Blob([draft],{type:'application/json'}));}}catch{syncMessage+=' Browser recovery storage is unavailable.';}
  showSync();return true;
 }catch(error){syncBlocked=true;syncMessage='Workspace could not load: '+error.message+' No empty workspace has been saved.';showSync();throw error;}
}
window.addEventListener('beforeunload',event=>{if(syncDirty||syncRunning){event.preventDefault();event.returnValue='';}});
document.addEventListener('click',event=>{if((event.target.closest('#logout')||event.target.closest('[data-restore]'))&&(syncDirty||syncRunning)){event.preventDefault();event.stopImmediatePropagation();syncMessage='Wait for saving to finish, or download unsaved changes before leaving or restoring.';showSync();}},true);
new MutationObserver(showSync).observe(app,{childList:true});
`;
