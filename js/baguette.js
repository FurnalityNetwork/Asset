/* ============================================================
   STUDIO BAGUETTE — script (dépôt Asset : js/baguette.js)
   CONFIGURATION : le seul bloc à modifier
   ============================================================ */
var CFG={
  ASSET:"https://raw.githack.com/FurnalityNetwork/Asset/main",   /* racine du dépôt Asset */
  API:"https://furnality-api.darkeoftime.workers.dev",             /* Worker Furnality (liens du pied de page : table footer_links) */
  MENTIONS_URL:"https://furnality.pages.dev/legacy/mentions-legales", /* mentions légales : celles de Furnality */
  FORM_ENDPOINT:"",   /* adresse d'un Worker qui transmet la demande à Discord (le webhook reste SECRET dans le Worker). Vide = message à copier. */
  CONTACT_HINT:"Envoie le message ci-dessous au Studio Baguette via Discord."
};
CFG.DATA=CFG.ASSET+"/Assets/BAGUETTE/data/";
(function(){
"use strict";
var $=function(s,r){return (r||document).querySelector(s)},$$=function(s,r){return Array.prototype.slice.call((r||document).querySelectorAll(s))};
var STATUTS={en_cours:"En cours",termine:"Terminé",a_venir:"À venir"};
function esc(t){return String(t==null?"":t).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}
function load(n){return fetch(CFG.DATA+n+".json").then(function(r){if(!r.ok)throw new Error(n);return r.json()})}
function fdate(d){var x=new Date(d+"T12:00:00");return isNaN(x)?d:x.toLocaleDateString("fr-FR",{day:"numeric",month:"long",year:"numeric"})}
function initials(t){return t.split(/\s+/).filter(Boolean).slice(0,2).map(function(w){return w[0]}).join("").toUpperCase()||"SB"}

/* ---- Thème ---- */
var root=document.documentElement,tb=$("#themeBtn");
function dark(){var t=root.getAttribute("data-theme");return t?t==="dark":matchMedia("(prefers-color-scheme:dark)").matches}
function paintBtn(){if(tb){tb.textContent=dark()?"Clair":"Sombre";tb.setAttribute("aria-label",dark()?"Passer au thème clair":"Passer au thème sombre")}}
try{var st=localStorage.getItem("sb_theme");if(st)root.setAttribute("data-theme",st)}catch(e){}
paintBtn();
if(tb)tb.addEventListener("click",function(){var n=dark()?"light":"dark";root.setAttribute("data-theme",n);try{localStorage.setItem("sb_theme",n)}catch(e){}paintBtn()});

/* ---- Menu mobile ---- */
var bg=$("#burger"),nav=$("#nav");
if(bg)bg.addEventListener("click",function(){var o=nav.classList.toggle("open");bg.setAttribute("aria-expanded",o)});
document.addEventListener("keydown",function(e){if(e.key==="Escape"&&nav&&nav.classList.contains("open")){nav.classList.remove("open");bg.setAttribute("aria-expanded","false");bg.focus()}});

/* ---- Cartes ---- */
function card(p,i){
  return '<a class="card rv" href="production.html?id='+encodeURIComponent(p.id)+'">'
   +'<div class="poster t'+(i%6+1)+'" aria-hidden="true"><span class="tag">'+esc(p.type)+'</span><span class="big">'+esc(p.titre)+'</span></div>'
   +'<div class="card-body"><h3>'+esc(p.titre)+'</h3><div class="meta"><span>'+esc(p.chaine)+'</span><span>'+esc(p.annee)+'</span>'
   +'<span class="status '+esc(p.statut)+'">'+esc(STATUTS[p.statut]||p.statut)+'</span></div></div></a>';
}
function reveal(){
  var els=$$(".rv:not(.in)");
  if(!("IntersectionObserver" in window)){els.forEach(function(e){e.classList.add("in")});return}
  var io=new IntersectionObserver(function(en){en.forEach(function(x){if(x.isIntersecting){x.target.classList.add("in");io.unobserve(x.target)}})},{threshold:.08});
  els.forEach(function(e){io.observe(e)});
}
function fail(el){if(el)el.innerHTML='<div class="empty">Impossible de charger les données. Réessaie dans un instant.</div>'}

var page=document.body.getAttribute("data-page");

/* ---- Accueil ---- */
if(page==="home"){
  load("productions").then(function(P){
    var v=P.filter(function(p){return p.vedette}).slice(0,4);
    $("#featured").innerHTML=v.map(card).join("");
    $("#stat-prod").textContent=P.length;
    $("#stat-cours").textContent=P.filter(function(p){return p.statut==="en_cours"}).length;
    $("#stat-venir").textContent=P.filter(function(p){return p.statut==="a_venir"}).length;
    reveal();
  }).catch(function(){fail($("#featured"))});
}

/* ---- Liste des productions + filtres ---- */
if(page==="productions"){
  load("productions").then(function(P){
    function fill(id,key,label){
      var vals=Array.from(new Set(P.map(function(p){return p[key]}))).sort();
      if(key==="annee")vals.reverse();
      $(id).innerHTML='<option value="">'+label+'</option>'+vals.map(function(v){return '<option value="'+esc(v)+'">'+esc(v)+'</option>'}).join("");
    }
    fill("#f-type","type","Tous les types");fill("#f-chaine","chaine","Toutes les chaînes");fill("#f-annee","annee","Toutes les années");
    $("#f-statut").innerHTML='<option value="">Tous les statuts</option>'+Object.keys(STATUTS).map(function(k){return '<option value="'+k+'">'+STATUTS[k]+'</option>'}).join("");
    var qs=new URLSearchParams(location.search);["type","chaine","annee","statut"].forEach(function(k){if(qs.get(k))$("#f-"+k).value=qs.get(k)});
    function draw(){
      var f={type:$("#f-type").value,chaine:$("#f-chaine").value,annee:$("#f-annee").value,statut:$("#f-statut").value};
      var L=P.filter(function(p){return Object.keys(f).every(function(k){return !f[k]||String(p[k])===f[k]})});
      $("#count").textContent=L.length+" production"+(L.length>1?"s":"");
      $("#list").innerHTML=L.length?L.map(card).join(""):'<div class="empty" style="grid-column:1/-1">Aucune production ne correspond à ces filtres.</div>';
      reveal();
    }
    $$(".filters select").forEach(function(s){s.addEventListener("change",draw)});
    $("#reset").addEventListener("click",function(){$$(".filters select").forEach(function(s){s.value=""});draw()});
    draw();
  }).catch(function(){fail($("#list"))});
}

/* ---- Fiche production ---- */
if(page==="production"){
  var id=new URLSearchParams(location.search).get("id");
  load("productions").then(function(P){
    var i=P.findIndex(function(p){return p.id===id}),p=P[i];
    if(!p){$("#fiche").innerHTML='<div class="empty">Production introuvable. <a href="productions.html">Voir toutes les productions</a></div>';return}
    document.title=p.titre+" — Studio Baguette";
    var liens=(p.liens||[]).map(function(l){return '<a class="btn ghost" href="'+esc(l.url)+'" rel="noopener">'+esc(l.label)+'</a>'}).join("");
    $("#fiche").innerHTML='<div><div class="poster t'+(i%6+1)+'" role="img" aria-label="Affiche typographique de '+esc(p.titre)+'"><span class="tag">'+esc(p.type)+'</span><span class="big">'+esc(p.titre)+'</span></div></div>'
     +'<div><a class="back" href="productions.html">← Toutes les productions</a><span class="eyebrow">'+esc(p.type)+' · '+esc(p.chaine)+'</span><h1>'+esc(p.titre)+'</h1><p class="lead">'+esc(p.synopsis)+'</p>'
     +'<dl class="facts"><div><dt>Statut</dt><dd><span class="status '+esc(p.statut)+'">'+esc(STATUTS[p.statut])+'</span></dd></div><div><dt>Diffusion</dt><dd>'+esc(p.chaine)+'</dd></div><div><dt>Année</dt><dd>'+esc(p.annee)+'</dd></div><div><dt>Format</dt><dd>'+esc(p.episodes||"—")+'</dd></div>'
     +'<div><dt>Équipe</dt><dd>'+(p.equipe||[]).map(esc).join("<br>")+'</dd></div></dl>'
     +'<div class="btn-row">'+liens+'<a class="btn" href="contact.html">Un projet similaire ?</a></div></div>';
  }).catch(function(){fail($("#fiche"))});
}

/* ---- Équipe ---- */
if(page==="equipe"){
  load("equipe").then(function(E){
    $("#people").innerHTML=E.map(function(m){return '<article class="person rv"><div class="avatar" aria-hidden="true">'+esc(initials(m.pseudo||m.nom))+'</div><h3>'+esc(m.pseudo||m.nom)+'</h3><p class="role">'+esc(m.role)+'</p><p>'+esc(m.bio)+'</p></article>'}).join("");reveal();
  }).catch(function(){fail($("#people"))});
}

/* ---- Contact ---- */
if(page==="contact"){
  var form=$("#contactForm"),t0=Date.now(),cfg=CFG;
  form.addEventListener("submit",function(e){
    e.preventDefault();
    var d={};new FormData(form).forEach(function(v,k){d[k]=String(v).trim()});
    var err=$("#formErr");err.textContent="";
    if(d.website){return}                         /* piège à robots */
    if(Date.now()-t0<4000){err.textContent="Un instant… relis ton message puis renvoie-le.";return}
    if(!d.nom||!d.contact||!d.projet||!d.message){err.textContent="Merci de remplir les champs obligatoires (*).";return}
    var text="Demande de production — Studio Baguette\nNom : "+d.nom+"\nContact : "+(d.contact||"—")+"\nChaîne / projet : "+d.projet+"\nType : "+d.type+"\nBudget indicatif : "+(d.budget||"—")+"\nDélai : "+(d.delai||"—")+"\n\n"+d.message;
    var btn=form.querySelector("button[type=submit]");btn.disabled=true;
    function done(ok){
      form.hidden=true;var n=$("#result");n.hidden=false;
      if(ok){n.className="notice ok";n.innerHTML="<h2>Demande envoyée</h2><p>Merci ! Le studio revient vers toi dès que possible.</p><p><a class=\"btn\" href=\"index.html\">Retour à l'accueil</a></p>"}
      else{n.className="notice";n.innerHTML="<h2>Prêt à envoyer</h2><p>"+esc(cfg.CONTACT_HINT||"")+"</p><label class=\"f\" for=\"out\">Ton message</label><textarea id=\"out\" readonly></textarea><div class=\"btn-row\"><button class=\"btn\" id=\"copy\" type=\"button\">Copier le message</button></div>";
        $("#out").value=text;$("#copy").addEventListener("click",function(){$("#out").select();try{navigator.clipboard.writeText(text)}catch(x){document.execCommand("copy")}this.textContent="Copié ✓"})}
      n.scrollIntoView({behavior:"smooth",block:"center"});
    }
    if(!cfg.FORM_ENDPOINT){done(false);return}
    fetch(cfg.FORM_ENDPOINT,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({text:text,data:d})})
      .then(function(r){if(!r.ok)throw 0;done(true)}).catch(function(){btn.disabled=false;err.textContent="L'envoi a échoué. Réessaie ou contacte-nous directement."});
  });
}

/* ---- Mentions légales : renvoi vers Furnality ---- */
$$("[data-mentions]").forEach(function(a){a.href=CFG.MENTIONS_URL;a.rel="noopener"});

/* ---- Bloc Furnality du pied de page : liens lus dans la base D1 (table footer_links) ----
   Plages d'id : 1000-1999 Furnality · 2000-2999 Office BroadCaster · 3000+ chaînes & marques.
   Modifiables depuis le dashboard (« Liens du pied de page »). */
var FALLBACK=[
 {id:1000,label:"Accueil",url:"https://furnalitynetwork.github.io"},{id:1001,label:"News",url:"https://furnalitynetwork.github.io/news"},
 {id:2000,label:"Office Broadcaster",url:"https://furnalitynetwork.github.io/OfficeBroadCaster"},{id:2001,label:"Zapping",url:"https://furnalitynetwork.github.io/Zapping"},
 {id:3000,label:"CenterofStream",url:"https://furnalitynetwork.github.io/centerofstream"},{id:3001,label:"Direct 9",url:"https://furnalitynetwork.github.io/direct9"}];
function fillFooter(list){
  [["furn-1",1000,2000],["furn-2",2000,3000],["furn-3",3000,1e9]].forEach(function(g){
    var el=document.getElementById(g[0]);if(!el)return;el.innerHTML="";
    list.filter(function(l){return l.id>=g[1]&&l.id<g[2]}).forEach(function(l){
      var a=document.createElement("a");a.href=l.url;a.target="_blank";a.rel="noopener noreferrer";a.textContent=l.label;el.appendChild(a)});
  });
}
if($("#furn-1")){
  fillFooter(FALLBACK);
  fetch(CFG.API+"/api/footer-links").then(function(r){if(!r.ok)throw 0;return r.json()}).then(function(d){if(d&&d.length)fillFooter(d)}).catch(function(){});
}

reveal();
})();
