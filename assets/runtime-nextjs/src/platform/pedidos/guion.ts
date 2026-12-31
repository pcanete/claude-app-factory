/**
 * El código que corre en el navegador del cliente para mandar archivos.
 *
 * El archivo va directo al almacén, sin pasar por este servidor, que no admite más de unos
 * megas por pedido. El MD5 va firmado en la dirección de subida, así que el almacén rechaza
 * cualquier otra cosa; los navegadores no lo calculan solos y por eso está acá.
 *
 * Va como texto dentro de la página. `scripts/test-pedidos.mjs` lo ejecuta y compara el MD5
 * con el de Node.
 */
export const HUELLA = String.raw`function huella(){
var K=[],S=[7,12,17,22,5,9,14,20,4,11,16,23,6,10,15,21],e=[1732584193,-271733879,-1732584194,271733878],total=0;
for(var i=0;i<64;i++)K[i]=(Math.abs(Math.sin(i+1))*4294967296)|0;
function bloques(b){var w=new Int32Array(b),a=e[0],q=e[1],c=e[2],d=e[3];
for(var o=0;o<w.length;o+=16){var A=a,B=q,C=c,D=d;
for(var i=0;i<64;i++){var f,g;
if(i<16){f=(q&c)|(~q&d);g=i}else if(i<32){f=(d&q)|(~d&c);g=(5*i+1)&15}else if(i<48){f=q^c^d;g=(3*i+5)&15}else{f=c^(q|~d);g=(7*i)&15}
var x=(a+f+K[i]+w[o+g])|0,s=S[(i>>4)*4+(i&3)];a=d;d=c;c=q;q=(q+((x<<s)|(x>>>(32-s))))|0}
a=(a+A)|0;q=(q+B)|0;c=(c+C)|0;d=(d+D)|0}
e=[a,q,c,d]}
return{
suma:function(b){total+=b.byteLength;var r=b.byteLength%64,n=b.byteLength-r;if(n)bloques(b.slice(0,n));
if(!r)return;this.resto=b.slice(n)},
fin:function(){var r=new Uint8Array(this.resto||0),u=new Uint8Array((((r.length+8)>>6)+1)*64);u.set(r);u[r.length]=128;
var v=new DataView(u.buffer);v.setUint32(u.length-8,(total*8)>>>0,true);v.setUint32(u.length-4,Math.floor(total/536870912),true);bloques(u.buffer);
var h="";e.forEach(function(n){for(var i=0;i<4;i++)h+=("0"+((n>>>(8*i))&255).toString(16)).slice(-2)});return h}}}`;

/** Cada parte es múltiplo de 64 bytes: sólo la última puede dejar resto. */
export const SUBIDAS = String.raw`(function(){${HUELLA}
var PARTE=4194304;
function md5(f){var h=huella(),i=0;function sigue(){if(i>=f.size)return h.fin();
return f.slice(i,i+PARTE).arrayBuffer().then(function(b){h.suma(b);i+=PARTE;return sigue()})}return Promise.resolve().then(sigue)}
function traba(form,n){form.subiendo=(form.subiendo||0)+n;var b=form.querySelector("button[type=submit]");
if(!b.dataset.dice)b.dataset.dice=b.textContent;b.disabled=form.subiendo>0;b.textContent=form.subiendo>0?"Subiendo los archivos…":b.dataset.dice}
function ids(c){var o=c.querySelector("input[type=hidden]");o.value=[].map.call(c.querySelectorAll("li[data-id]"),function(l){return l.dataset.id}).join(",")}
function manda(d,f,li){return new Promise(function(si,no){var x=new XMLHttpRequest();x.open("PUT",d.url);
Object.keys(d.cabeceras).forEach(function(k){x.setRequestHeader(k,d.cabeceras[k])});
x.upload.onprogress=function(e){if(e.lengthComputable)li.lastChild.textContent=Math.floor(100*e.loaded/e.total)+" %"};
x.onload=function(){x.status>=200&&x.status<300?si():no()};x.onerror=no;x.ontimeout=no;x.send(f)})}
function sube(c,f){var form=c.closest("form"),li=document.createElement("li"),n=document.createElement("span"),e=document.createElement("small");
n.textContent=f.name;e.textContent="Preparando…";li.append(n,e);c.querySelector("ul").append(li);
return md5(f).then(function(h){return fetch(c.dataset.sube,{method:"POST",body:new URLSearchParams({envio:form.elements._envio.value,campo:c.dataset.campo,nombre:f.name,tamano:f.size,md5:h})})})
.then(function(r){return r.json()}).then(function(d){if(d.error)throw{dice:d.error};return manda(d,f,li).then(function(){return d.id})})
.then(function(id){li.dataset.id=id;e.textContent="";var b=document.createElement("button");b.type="button";b.textContent="Sacar";b.setAttribute("aria-label","Sacar "+f.name);e.append(b);ids(c)})
.catch(function(x){li.className="mal";e.textContent=x&&x.dice||"No se pudo subir. Probá de nuevo."})}
document.addEventListener("change",function(ev){var i=ev.target;if(i.type!=="file")return;var c=i.closest("[data-sube]"),form=i.closest("form"),fs=[].slice.call(i.files),p=Promise.resolve();
i.value="";c.querySelectorAll("li.mal").forEach(function(l){l.remove()});if(!fs.length)return;
traba(form,1);fs.forEach(function(f){p=p.then(function(){return sube(c,f)})});p.then(function(){traba(form,-1)})});
document.addEventListener("click",function(ev){var b=ev.target.closest("[data-sube] li button");if(!b)return;var c=b.closest("[data-sube]");b.closest("li").remove();ids(c)});
})();`;
