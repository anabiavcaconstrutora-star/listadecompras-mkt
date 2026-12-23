// Ponte entre o app e o Supabase (banco, login e pesquisa de preços)
(function(){
 const C=window.COMPRAS_CONFIG||{};
 const sb=window.supabase.createClient(C.url,C.anonKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
 const T='registros';
 const cache={},subs={};let pronto,ok;pronto=new Promise(r=>ok=r);
 const $=s=>document.querySelector(s);
 const snap=c=>{const docs=[...(cache[c]||new Map()).entries()].map(([id,d])=>({id,data:()=>d}));return{docs,size:docs.length,empty:!docs.length,metadata:{fromCache:false,hasPendingWrites:false}}};
 const emit=c=>(subs[c]||[]).forEach(f=>{try{f(snap(c))}catch(e){console.error(e)}});
 async function carregar(c){await pronto;const {data,error}=await sb.from(T).select('id,dados').eq('colecao',c);if(error)throw error;cache[c]=new Map(data.map(r=>[r.id,r.dados]));emit(c)}
 async function gravar(c,id,d){const {error}=await sb.from(T).upsert({colecao:c,id,dados:d});if(error)throw {code:'invalid_argument',message:error.message};(cache[c]??=new Map()).set(id,d);emit(c)}
 const novoId=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
 const ref=(c,id)=>({id,path:c+'/'+id,
  get:async()=>{const d=cache[c]?.get(id);return{id,exists:!!d,data:()=>d,metadata:{fromCache:false}}},
  set:d=>gravar(c,id,d),
  update:async d=>{const cur=cache[c]?.get(id);if(!cur)throw {code:'invalid_argument'};await gravar(c,id,{...cur,...d})},
  delete:async()=>{const {error}=await sb.from(T).delete().eq('colecao',c).eq('id',id);if(error)throw error;cache[c]?.delete(id);emit(c)}});
 const DB={
  collection:c=>({path:c,doc:id=>ref(c,id||novoId()),
   add:async d=>{const id=novoId();await gravar(c,id,d);return ref(c,id)},
   onSnapshot:(cb,err)=>{(subs[c]??=[]).push(cb);carregar(c).catch(e=>err&&err({code:'unavailable',message:String(e?.message||e)}));return()=>{subs[c]=(subs[c]||[]).filter(f=>f!==cb)}}}),
  doc:p=>{const [c,id]=p.split('/');return ref(c,id)}};
 // tempo real: mudanças feitas por outras pessoas aparecem sozinhas
 sb.channel('registros').on('postgres_changes',{event:'*',schema:'public',table:T},p=>{
  const r=p.eventType==='DELETE'?p.old:p.new;if(!r?.colecao)return;
  const m=(cache[r.colecao]??=new Map());if(p.eventType==='DELETE')m.delete(r.id);else m.set(r.id,r.dados);emit(r.colecao)}).subscribe();
 let usuario=null;
 window.claude={use:async n=>n==='db'?DB:n==='user'?{me:async()=>({name:usuario?.user_metadata?.nome||usuario?.email||''})}:null};

 const tipoLink=(location.hash.match(/type=(invite|recovery)/)||[])[1]||null;
 const SVGI=p=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
 const I_MAIL=SVGI('<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m3.5 7 8.5 6 8.5-6"/>'),I_LOCK=SVGI('<rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>');
 const I_EYE=SVGI('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),I_EYEX=SVGI('<path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.7 8.3 2 12 2 12s3.6 7 10 7a9.7 9.7 0 0 0 4.4-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>');
 const I_BAG=SVGI('<path d="M5 8h14l-1.2 12.2a1 1 0 0 1-1 .8H7.2a1 1 0 0 1-1-.8z"/><path d="M9 10V6.5a3 3 0 0 1 6 0V10"/>'),SETA=SVGI('<path d="M5 12h14M13 6l6 6-6 6"/>');
 const campo=(id,rot,tipo,ac,ic,extra='')=>`<label class="fld"><span>${rot}</span><span class="lg-in">${ic}<input id="${id}" type="${tipo}" autocomplete="${ac}" ${extra} required>${tipo==='password'?`<button type="button" class="lg-olho" data-olho="${id}" aria-label="Mostrar senha">${I_EYE}</button>`:''}</span></label>`;
 document.addEventListener('click',e=>{const b=e.target.closest('[data-olho]');if(!b)return;const i=document.getElementById(b.dataset.olho);const ver=i.type==='password';i.type=ver?'text':'password';b.innerHTML=ver?I_EYEX:I_EYE;b.setAttribute('aria-label',ver?'Esconder senha':'Mostrar senha')});
 function erroLogin(t){const f=$('#lform');$('#lgE').textContent=t;f.classList.remove('erro');void f.offsetWidth;f.classList.add('erro');carregando(false)}
 function carregando(on){const b=$('#lform .pri');if(b)b.classList.toggle('carregando',on)}
 function telaLogin(modo,msg){
  const f=$('#lform');$('#login').hidden=false;
  if(modo==='senha'){
   f.innerHTML=`<div class="lg-ico">${I_LOCK}</div><h1>Crie sua senha</h1><p>Escolha uma senha para entrar no app.</p>
   <div style="margin-top:22px">${campo('lgP1','Nova senha','password','new-password',I_LOCK,'minlength="8"')}${campo('lgP2','Repita a senha','password','new-password',I_LOCK,'minlength="8"')}</div>
   <p class="lg-e" id="lgE" role="alert"></p><button class="btn pri" type="submit">Salvar senha e entrar <span class="seta">${SETA}</span></button>`;
  }else{
   f.innerHTML=`<div class="lg-ico">${I_BAG}</div><h1>Entrar</h1><p>Lista de compras das obras · marketing VCA</p>
   <div style="margin-top:22px">${campo('lgM','E-mail','email','username',I_MAIL,'inputmode="email"')}${campo('lgS','Senha','password','current-password',I_LOCK)}</div>
   <p class="lg-e" id="lgE" role="alert">${msg||''}</p><button class="btn pri" type="submit">Entrar <span class="seta">${SETA}</span></button>
   <button type="button" class="lg-x" id="lgR">Esqueci minha senha</button>`;
   $('#lgR').onclick=async()=>{const m=$('#lgM').value.trim();if(!m){$('#lgE').textContent='Digite seu e-mail acima primeiro.';return}
    await sb.auth.resetPasswordForEmail(m,{redirectTo:location.origin+location.pathname});$('#lgE').textContent='Se o e-mail estiver cadastrado, chega um link para criar uma nova senha.'};
  }
  f.dataset.modo=modo;
 }
 $('#lform').addEventListener('submit',async e=>{
  e.preventDefault();const f=$('#lform'),er=$('#lgE');er.textContent='';
  if(f.dataset.modo==='senha'){const a=$('#lgP1').value,b=$('#lgP2').value;if(a.length<8){erroLogin('Use pelo menos 8 caracteres.');return}if(a!==b){erroLogin('As senhas não são iguais.');return}
   carregando(true);const {error}=await sb.auth.updateUser({password:a});if(error){erroLogin('Não deu para salvar a senha. Abra o link do e-mail de novo.');return}
   history.replaceState(null,'',location.pathname);entrou();return}
  carregando(true);
  const {data,error}=await sb.auth.signInWithPassword({email:$('#lgM').value.trim(),password:$('#lgS').value});
  if(error){erroLogin('E-mail ou senha incorretos.');return}
  usuario=data.user;entrou();
 },true);
 function entrou(){
  const l=$('#login');ok();
  const fim=()=>{l.hidden=true;l.classList.remove('sai');carregando(false);try{window.__aoEntrar&&window.__aoEntrar()}catch{}};
  if(l.hidden||matchMedia('(prefers-reduced-motion: reduce)').matches){fim();return}
  l.classList.add('sai');setTimeout(fim,430);
 }
 window.SITE={
  async initLogin(){
   const {data:{session}}=await sb.auth.getSession();usuario=session?.user||null;
   if(session&&tipoLink){telaLogin('senha');return}
   if(session){entrou();return}
   telaLogin('entrar');
  },
  async logout(){await sb.auth.signOut();location.hash='';location.reload()},
  async pesquisar(q,ctx){
   const {data,error}=await sb.functions.invoke('pesquisar-precos',{body:{q,detalhe:ctx.detalhe,qtd:ctx.qtd}});
   if(error){let code='falha';try{const j=await error.context.json();code=j.erro||code}catch{}throw {code}}
   if(data?.erro)throw {code:data.erro};
   return data;
  },
  // Fotos dos itens: ficam no Supabase Storage (bucket privado "fotos")
  async enviarFoto(file){
   const blob=await reduzir(file);
   const path=`itens/${Date.now()}-${Math.random().toString(36).slice(2,8)}.jpg`;
   const {error}=await sb.storage.from('fotos').upload(path,blob,{contentType:'image/jpeg',upsert:false});
   if(error)throw error;
   return path;
  },
  // Nota fiscal e documentos: PDF vai como está; imagem é reduzida como as fotos
  async enviarArquivo(file){
   const pdf=file.type==='application/pdf'||/\.pdf$/i.test(file.name||'');
   if(!pdf&&!String(file.type).startsWith('image/'))throw new Error('tipo');
   const blob=pdf?file:await reduzir(file);
   const tipo=pdf?'application/pdf':'image/jpeg';
   const path=`anexos/${Date.now()}-${Math.random().toString(36).slice(2,8)}.${pdf?'pdf':'jpg'}`;
   const {error}=await sb.storage.from('fotos').upload(path,blob,{contentType:tipo,upsert:false});
   if(error)throw error;
   return {path,tipo,tam:blob.size};
  },
  async urlFoto(path){
   if(urlsFoto[path]&&urlsFoto[path].ate>Date.now())return urlsFoto[path].url;
   const {data,error}=await sb.storage.from('fotos').createSignedUrl(path,3600);
   if(error)return '';
   urlsFoto[path]={url:data.signedUrl,ate:Date.now()+3300000};
   return data.signedUrl;
  },
  async apagarFoto(path){if(path)await sb.storage.from('fotos').remove([path])}
 };
 const urlsFoto={};
 // diminui a foto (no máximo 1600 px, JPEG) para enviar mais rápido e ocupar pouco espaço
 async function reduzir(file){
  try{
   const bmp=await createImageBitmap(file,{imageOrientation:'from-image'});
   const k=Math.min(1,1600/Math.max(bmp.width,bmp.height));
   const c=document.createElement('canvas');c.width=Math.round(bmp.width*k);c.height=Math.round(bmp.height*k);
   c.getContext('2d').drawImage(bmp,0,0,c.width,c.height);
   return await new Promise((ok,er)=>c.toBlob(b=>b?ok(b):er(new Error('foto')),'image/jpeg',.82));
  }catch{return file}
 }
 sb.auth.onAuthStateChange((ev,s)=>{usuario=s?.user||usuario;if(ev==='PASSWORD_RECOVERY')telaLogin('senha')});
})();
