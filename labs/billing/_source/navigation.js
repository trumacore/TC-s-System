// Keep one set of forms alive. A route contains only a known section name.
const menu=document.querySelector("nav");
const routes=[...menu.querySelectorAll("a")].filter(a=>!a.hidden);
const screens=new Set(routes.map(link=>link.hash.slice(1)));
const panels=[...document.querySelectorAll("main > [data-screen]")];
function showScreen(id, push=true, move=true) {
 const screen=id==="ledger-title"?"inv":id==="entry"?"cal":id;
 const next=screens.has(screen)?screen:"cal";
 const target=screen===next?id:next;
 if(push && location.hash!=="#"+target)history.pushState(null,"","#"+target);
 for(const panel of panels)panel.classList.toggle("away", panel.dataset.screen!==next);
 for(const link of routes){
   if(link.hash==="#"+next)link.setAttribute("aria-current","page");
   else link.removeAttribute("aria-current");
 }
 document.body.classList.remove("print-quote");
 $("toast").hidden=true;
 if(!move)return;
 // Keep storage failures visible even when following a deep link.
 if($("storage-note").classList.contains("error")){
   window.scrollTo(0,0);
   return;
 }
 const el=$(target);
 el.tabIndex=-1;
 el.focus({preventScroll:true});
 if(target===next && document.documentElement.scrollHeight-innerHeight<menu.offsetHeight+document.querySelector("header").offsetHeight){
   window.scrollTo(0,0);
 }else el.scrollIntoView({block:"start"});
}
document.querySelector("main").addEventListener("click", event=>{
 const a=event.target.closest('a[href^="#"]');
 if(!a||event.defaultPrevented||event.button||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
 event.preventDefault();
 showScreen(a.hash.slice(1));
});
function restoreScreen(){showScreen(location.hash.slice(1),false)}
window.addEventListener("hashchange",restoreScreen);
showScreen(location.hash.slice(1),false,!!location.hash);
