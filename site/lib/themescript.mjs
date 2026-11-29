// The one script on the site, inlined in <head> so it runs before first paint; the CSP admits it
// by its sha256 hash, as it admits the stylesheet. Pure: build.mjs hashes the text it returns.
//
// Before paint: applies a stored theme choice (light or dark) as data-theme, and adds class "js"
// so the theme control and copy buttons show only where they work. With no stored choice, or no
// script at all, the palette follows prefers-color-scheme. After parse: wires [data-set-theme]
// buttons (aria-pressed tracks the choice; "system" forgets it) and [data-copy] buttons.
// localStorage can throw (private mode, blocked storage), so every access is guarded. Nothing here
// writes HTML, so the Trusted Types policy (require-trusted-types-for 'script') never trips.

export const THEME_KEY = 'theme';
export const THEMES = ['light', 'system', 'dark'];

export function themeScript() {
  return `(function(){var d=document.documentElement,k=${JSON.stringify(THEME_KEY)},s=null;` +
    'try{s=localStorage.getItem(k)}catch(e){}' +
    "if(s==='light'||s==='dark')d.setAttribute('data-theme',s);d.classList.add('js');" +
    "document.addEventListener('DOMContentLoaded',function(){" +
    "var bs=document.querySelectorAll('[data-set-theme]');" +
    "function sync(){var t=d.getAttribute('data-theme')||'system';" +
    "bs.forEach(function(b){b.setAttribute('aria-pressed',String(b.getAttribute('data-set-theme')===t))})}" +
    "bs.forEach(function(b){b.addEventListener('click',function(){var t=b.getAttribute('data-set-theme');" +
    "if(t==='system'){d.removeAttribute('data-theme');try{localStorage.removeItem(k)}catch(e){}}" +
    "else{d.setAttribute('data-theme',t);try{localStorage.setItem(k,t)}catch(e){}}sync()})});sync();" +
    "document.querySelectorAll('[data-copy]').forEach(function(b){b.addEventListener('click',function(){" +
    "var say=document.getElementById(b.getAttribute('aria-describedby'));" +
    "navigator.clipboard.writeText(b.getAttribute('data-copy')).then(function(){if(say)say.textContent='Copied'}," +
    "function(){if(say)say.textContent='Copy failed: select the command instead'})})})})})();";
}
