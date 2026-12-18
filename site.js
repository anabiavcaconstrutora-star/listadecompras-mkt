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
 function telaLogin(modo,msg){
  const f=$('#lform');$('#login').hidden=false;
  if(modo==='senha'){
   f.innerHTML=`<h1>Crie sua senha</h1><p>Escolha uma senha para entrar no app.</p>
   <label class="fld" style="margin-top:22px"><span>Nova senha</span><input id="lgP1" type="password" autocomplete="new-password" minlength="8" required></label>
   <label class="fld"><span>Repita a senha</span><input id="lgP2" type="password" autocomplete="new-password" minlength="8" required></label>
   <p class="lg-e" id="lgE" role="alert"></p><button class="btn pri" type="submit">Salvar senha e entrar</button>`;
  }else{
   f.innerHTML=`<h1>Entrar</h1><p>Lista de compras das obras · marketing VCA</p>
   <label class="fld" style="margin-top:22px"><span>E-mail</span><input id="lgM" type="email" autocomplete="username" required></label>
   <label class="fld"><span>Senha</span><input id="lgS" type="password" autocomplete="current-password" required></label>
   <p class="lg-e" id="lgE" role="alert">${msg||''}</p><button class="btn pri" type="submit">Entrar</button>
   <button type="button" class="lg-x" id="lgR">Esqueci minha senha</button>`;
   $('#lgR').onclick=async()=>{const m=$('#lgM').value.trim();if(!m){$('#lgE').textContent='Digite seu e-mail acima primeiro.';return}
    await sb.auth.resetPasswordForEmail(m,{redirectTo:location.origin+location.pathname});$('#lgE').textContent='Se o e-mail estiver cadastrado, chega um link para criar uma nova senha.'};
  }
  f.dataset.modo=modo;
 }
 $('#lform').addEventListener('submit',async e=>{
  e.preventDefault();const f=$('#lform'),er=$('#lgE');er.textContent='';
  if(f.dataset.modo==='senha'){const a=$('#lgP1').value,b=$('#lgP2').value;if(a.length<8){er.textContent='Use pelo menos 8 caracteres.';return}if(a!==b){er.textContent='As senhas não são iguais.';return}
   const {error}=await sb.auth.updateUser({password:a});if(error){er.textContent='Não deu para salvar a senha. Abra o link do e-mail de novo.';return}
   history.replaceState(null,'',location.pathname);entrou();return}
  const {data,error}=await sb.auth.signInWithPassword({email:$('#lgM').value.trim(),password:$('#lgS').value});
  if(error){er.textContent='E-mail ou senha incorretos.';return}
  usuario=data.user;entrou();
 },true);
 function entrou(){$('#login').hidden=true;ok();try{window.__aoEntrar&&window.__aoEntrar()}catch{}}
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
