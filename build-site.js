import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";

const premiumCss = await readFile("premium.css", "utf8");
// Compact, organised layout loaded last so it refines the design without rewriting it.
const compactCss = await readFile("compact.css", "utf8");
const favicon = `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='8' y1='6' x2='56' y2='58'%3E%3Cstop offset='0%25' stop-color='%2338bdf8'/%3E%3Cstop offset='52%25' stop-color='%237c3aed'/%3E%3Cstop offset='100%25' stop-color='%23f59e0b'/%3E%3C/linearGradient%3E%3C/defs%3E%3Cpath d='M32 4 55 13v17c0 15-9.5 25-23 30C18.5 55 9 45 9 30V13L32 4Z' fill='%2307111f' stroke='url(%23g)' stroke-width='4'/%3E%3Cpath d='m36 14-15 21h11l-4 15 15-22H32l4-14Z' fill='white'/%3E%3C/svg%3E" />`;
const themeCss = `
body[data-theme="obsidian"]{--ink:#07111f;--mint:#67e8f9;--paper:#0a1020;--muted:#a9b8ce;--line:rgba(203,213,225,.16);--portfolio:#111b30;--label:#67e8f9;--cta-a:#123248;--cta-b:#172554;--aura-1:rgba(34,211,238,.2);--aura-2:rgba(99,102,241,.16);--aura-3:rgba(255,255,255,.08);--glow-rgb:103,232,249}
body[data-theme="obsidian"] .intro h2,body[data-theme="obsidian"] .section-head h2,body[data-theme="obsidian"] .manifesto h2,body[data-theme="obsidian"] .app h3,body[data-theme="obsidian"] .feature-card h3,body[data-theme="obsidian"] .policy h3{color:#f8fbff}
body[data-theme="obsidian"] .feature-card,body[data-theme="obsidian"] .app,body[data-theme="obsidian"] .status-card,body[data-theme="obsidian"] .trust-card,body[data-theme="obsidian"] .policy article{background:linear-gradient(145deg,rgba(20,31,53,.96),rgba(10,18,34,.96));border-color:rgba(148,163,184,.2);color:#f8fbff}
body[data-theme="obsidian"] .feature-card p,body[data-theme="obsidian"] .app p,body[data-theme="obsidian"] .status-card span,body[data-theme="obsidian"] .trust-card span,body[data-theme="obsidian"] .policy p,body[data-theme="obsidian"] .intro-copy p{color:#a9b8ce}
body[data-theme="royal"]{--ink:#100b20;--mint:#d8b4fe;--paper:#120d24;--muted:#bdb2d2;--line:rgba(233,213,255,.18);--portfolio:#1d1538;--label:#d8b4fe;--cta-a:#4c1d95;--cta-b:#701a75;--aura-1:rgba(167,139,250,.22);--aura-2:rgba(244,114,182,.14);--aura-3:rgba(255,255,255,.08);--glow-rgb:216,180,254}
body[data-theme="royal"] .intro h2,body[data-theme="royal"] .section-head h2,body[data-theme="royal"] .manifesto h2,body[data-theme="royal"] .app h3,body[data-theme="royal"] .feature-card h3,body[data-theme="royal"] .policy h3{color:#fbf8ff}
body[data-theme="royal"] .feature-card,body[data-theme="royal"] .app,body[data-theme="royal"] .status-card,body[data-theme="royal"] .trust-card,body[data-theme="royal"] .policy article{background:linear-gradient(145deg,rgba(31,22,58,.97),rgba(15,10,32,.97));border-color:rgba(196,181,253,.22);color:#fbf8ff}
body[data-theme="royal"] .feature-card p,body[data-theme="royal"] .app p,body[data-theme="royal"] .status-card span,body[data-theme="royal"] .trust-card span,body[data-theme="royal"] .policy p,body[data-theme="royal"] .intro-copy p{color:#bdb2d2}
body[data-theme="solar"]{--ink:#17120a;--mint:#fbbf24;--paper:#fffaf0;--muted:#75664a;--line:rgba(71,49,11,.16);--portfolio:#fff1c7;--label:#a16207;--cta-a:#facc15;--cta-b:#ffedd5;--aura-1:rgba(251,191,36,.22);--aura-2:rgba(249,115,22,.12);--aura-3:rgba(255,255,255,.2);--glow-rgb:251,191,36}
.theme-picker{position:relative;z-index:30}.theme-picker-button{display:flex;align-items:center;gap:10px;min-width:142px;padding:12px 15px;border:1px solid rgba(255,255,255,.26);border-radius:999px;background:rgba(7,17,31,.44);color:#fff;font:700 .82rem "Manrope";cursor:pointer;backdrop-filter:blur(18px);box-shadow:0 12px 30px rgba(0,0,0,.12)}.theme-picker-button:hover,.theme-picker-button[aria-expanded="true"]{border-color:var(--mint);background:rgba(7,17,31,.68)}.theme-picker-chevron{margin-left:auto;width:7px;height:7px;border-right:2px solid currentColor;border-bottom:2px solid currentColor;transform:rotate(45deg) translateY(-2px);transition:transform .2s}.theme-picker-button[aria-expanded="true"] .theme-picker-chevron{transform:rotate(225deg) translate(-1px,-1px)}.theme-picker-menu{position:absolute;right:0;top:calc(100% + 10px);display:grid;gap:5px;width:190px;padding:7px;border:1px solid rgba(148,163,184,.25);border-radius:18px;background:rgba(9,16,31,.94);box-shadow:0 20px 50px rgba(0,0,0,.28);backdrop-filter:blur(22px)}.theme-picker-menu[hidden]{display:none}.theme-option{display:flex;align-items:center;gap:10px;width:100%;padding:10px;border:0;border-radius:12px;background:transparent;color:#dbeafe;text-align:left;font:600 .78rem "Manrope";cursor:pointer}.theme-option:hover,.theme-option[aria-checked="true"]{background:rgba(103,232,249,.13);color:#fff}.theme-swatch{width:18px;height:18px;border:2px solid rgba(255,255,255,.46);border-radius:50%;box-shadow:0 0 0 3px rgba(255,255,255,.04)}.theme-swatch.executive{background:linear-gradient(135deg,#38bdf8,#2563eb)}.theme-swatch.obsidian{background:linear-gradient(135deg,#0f172a,#67e8f9)}.theme-swatch.royal{background:linear-gradient(135deg,#7c3aed,#f472b6)}.theme-swatch.solar{background:linear-gradient(135deg,#fbbf24,#f97316)}
`;
const enquiryScript = '<script>(()=>{const form=document.querySelector(".contact-form");if(!form)return;form.addEventListener("submit",event=>{event.preventDefault();const data=new FormData(form),name=String(data.get("name")||"").trim(),email=String(data.get("email")||"").trim(),company=String(data.get("company")||"").trim(),message=String(data.get("message")||"").trim(),body=[`Name: ${name}`,`Email: ${email}`,company?`Company: ${company}`:"",`Message:\n${message}`].filter(Boolean).join("\n\n"),subject="Trivion Apps Enquiry";const status=form.querySelector(".form-status");if(status){status.textContent="Your email app is opening with the enquiry prepared.";status.style.display="block"}try{window.location.href=`mailto:support@trivionapps.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`}catch{if(status)status.textContent="Please email support@trivionapps.com directly."}})})();</script>';
const analyticsScript = `<script>(()=>{const appHosts={"arthataxai.trivionapps.com":"arthataxai","marketpilot.trivionapps.com":"marketpilot","cinemagic.trivionapps.com":"cinemagic-ai","lifeguardian.trivionapps.com":"life-guardian","screenshare.trivionapps.com":"screen-share","sanatana.trivionapps.com":"sanatana","accessbridge.trivionapps.com":"accessbridge","ultraforge.trivionapps.com":"ultraforge","dashforge.trivionapps.com":"dashforge","pulsedesk.trivionapps.com":"pulsedesk","pulseboard.trivionapps.com":"pulseboard","dbvault.trivionapps.com":"dbvault","securepilot.trivionapps.com":"securepilot","finvault.trivionapps.com":"finvault","astro.trivionapps.com":"astro","students.trivionapps.com":"vidya-finder","jobs.trivionapps.com":"job-search-hub"};let visitor,session,returning=false;try{visitor=localStorage.getItem("trivion-visitor-id");returning=Boolean(visitor);if(!visitor){visitor=crypto.randomUUID();localStorage.setItem("trivion-visitor-id",visitor)}session=sessionStorage.getItem("trivion-session-id");if(!session){session=crypto.randomUUID();sessionStorage.setItem("trivion-session-id",session)}}catch{visitor=crypto.randomUUID();session=crypto.randomUUID()}const query=new URLSearchParams(location.search),referrer=(()=>{try{return document.referrer?new URL(document.referrer).hostname:"Direct"}catch{return"Direct"}})(),context={visitor,session,returning,path:location.pathname,referrer,utmSource:query.get("utm_source")||"",utmMedium:query.get("utm_medium")||"",utmCampaign:query.get("utm_campaign")||""},send=payload=>{const body=JSON.stringify({...context,...payload});if(navigator.sendBeacon){navigator.sendBeacon("/api/analytics",new Blob([body],{type:"text/plain"}));return}fetch("/api/analytics",{method:"POST",body,keepalive:true,headers:{"content-type":"text/plain"}}).catch(()=>{})};send({type:"page_view"});document.addEventListener("click",event=>{const link=event.target.closest?.("a[href]");if(!link)return;try{const app=appHosts[new URL(link.href,location.href).hostname];if(app)send({type:"app_click",app,exitPath:"/apps/"+app})}catch{}},{capture:true})})();</script>`;
const cacheScript = '<script>if("serviceWorker" in navigator){addEventListener("load",()=>navigator.serviceWorker.register("/sw.js",{updateViaCache:"none"}).then(registration=>registration.update()).catch(()=>{}),{once:true})}</script>';
const enhancedAnalyticsScript = `<script>${await readFile("analytics-client.js", "utf8")}</script>`;
const enhancedContactScript = `<script>${await readFile("contact-client.js", "utf8")}</script>`;
const rawHtml = await readFile("dist/index.html", "utf8");
const html = rawHtml
  .replace('<select class="theme-select" aria-label="Choose site theme"><option value="mint">Mint</option><option value="executive">Executive</option><option value="luxury">Luxury</option><option value="crimson">Crimson</option></select>', '<div class="theme-picker"><button class="theme-picker-button" type="button" aria-haspopup="true" aria-expanded="false"><span class="theme-swatch executive"></span><span data-theme-label>Executive</span><span class="theme-picker-chevron" aria-hidden="true"></span></button><div class="theme-picker-menu" role="radiogroup" aria-label="Choose site theme" hidden><button class="theme-option" type="button" role="radio" data-theme-option="executive" aria-checked="true"><span class="theme-swatch executive"></span>Executive</button><button class="theme-option" type="button" role="radio" data-theme-option="obsidian" aria-checked="false"><span class="theme-swatch obsidian"></span>Obsidian</button><button class="theme-option" type="button" role="radio" data-theme-option="royal" aria-checked="false"><span class="theme-swatch royal"></span>Royal</button><button class="theme-option" type="button" role="radio" data-theme-option="solar" aria-checked="false"><span class="theme-swatch solar"></span>Solar</button></div></div>')
  .replace("||'mint'", "||'executive'")
  .replace("theme==='mint'?'':theme", "theme")
  .replaceAll("assets/app-previews/vaultdb.png", "assets/app-previews/vaultdb.webp")
  .replace(/\/assets\/vaultdb-[^\"']+\.png/g, "/assets/app-previews/vaultdb.webp")
  .replace('action="mailto:support@trivionapps.com?subject=Trivion%20Apps%20Enquiry" method="post" enctype="text/plain"', 'action="#" method="get"')
  .replace("Trivion Apps only asks for the details needed to respond to your enquiry. Product-specific data handling is explained inside each application.", "Trivion Apps uses privacy-friendly first-party analytics to count daily visitors and product launches. Anonymous identifiers are stored as one-way hashes; no raw IP addresses, visitor names, or email addresses are collected for analytics. Product-specific data handling is explained inside each application.")
  .replace("const themeSelect=document.querySelector('.theme-select'),themeMeta=document.querySelector('meta[name=\"theme-color\"]'),savedTheme=localStorage.getItem('trivion-theme')||'executive';const applyTheme=theme=>{document.body.dataset.theme=theme;themeSelect.value=theme;localStorage.setItem('trivion-theme',theme);const color=getComputedStyle(document.body).getPropertyValue('--ink').trim();themeMeta?.setAttribute('content',color)};if(themeSelect){applyTheme(savedTheme);themeSelect.addEventListener('change',()=>applyTheme(themeSelect.value))}", "const themePicker=document.querySelector('.theme-picker'),themeButton=themePicker?.querySelector('.theme-picker-button'),themeMenu=themePicker?.querySelector('.theme-picker-menu'),themeLabel=themePicker?.querySelector('[data-theme-label]'),themeMeta=document.querySelector('meta[name=\"theme-color\"]'),savedTheme=localStorage.getItem('trivion-theme')||'executive';const applyTheme=theme=>{document.body.dataset.theme=theme;const option=themePicker?.querySelector('[data-theme-option=\"'+theme+'\"]');if(themeLabel&&option)themeLabel.textContent=option.textContent.trim();if(themeButton&&option){themeButton.querySelector('.theme-swatch').className='theme-swatch '+theme;themeButton.setAttribute('aria-label','Theme: '+theme);themePicker.querySelectorAll('[data-theme-option]').forEach(item=>item.setAttribute('aria-checked',String(item===option)))}localStorage.setItem('trivion-theme',theme);const color=getComputedStyle(document.body).getPropertyValue('--paper').trim();themeMeta?.setAttribute('content',color)};if(themePicker&&themeButton&&themeMenu){applyTheme(savedTheme);themeButton.addEventListener('click',()=>{const open=themeButton.getAttribute('aria-expanded')==='true';themeButton.setAttribute('aria-expanded',String(!open));themeMenu.hidden=open});themePicker.querySelectorAll('[data-theme-option]').forEach(option=>option.addEventListener('click',()=>{applyTheme(option.dataset.themeOption);themeMenu.hidden=true;themeButton.setAttribute('aria-expanded','false')}));document.addEventListener('click',event=>{if(!themePicker.contains(event.target)){themeMenu.hidden=true;themeButton.setAttribute('aria-expanded','false')}})}")
  .replace("</head>", `${favicon}<style>${premiumCss}${themeCss}${compactCss}</style></head>`)
  .replace("</body>", `${enhancedContactScript}${enhancedAnalyticsScript}${cacheScript}</body>`);
await writeFile("dist/index.html", html, "utf8");
const escapedHtml = JSON.stringify(html);
const assets = {};

await mkdir("dist/server", { recursive: true });
await mkdir("dist/.openai", { recursive: true });
await copyFile(".openai/hosting.json", "dist/.openai/hosting.json");

try {
  for (const file of await readdir("dist/assets")) {
    if (!/\.(?:css|js|jpg|jpeg|png|webp|woff|woff2)$/i.test(file)) continue;
    if (!html.includes(`/assets/${file}`)) continue;
    const bytes = await readFile(`dist/assets/${file}`);
    const encoded = bytes.toString("base64");
    assets[`/assets/${file}`] = encoded;

    // The source HTML uses stable preview paths while Vite emits hashed files.
    if (/\.(?:jpg|jpeg|png|webp)$/i.test(file)) {
      const previewName = file.replace(/-[^/]+(?=\.(?:jpg|jpeg|png|webp)$)/, "");
      assets[`/assets/app-previews/${previewName}`] = encoded;
    }
  }
} catch {
  // The site can still deploy without optional preview assets.
}

const vaultDbWebp = await readFile("assets/app-previews/vaultdb.webp");
assets["/assets/app-previews/vaultdb.webp"] = vaultDbWebp.toString("base64");
const serviceWorker = await readFile("dist/sw.js");
assets["/sw.js"] = serviceWorker.toString("base64");
const workerRuntime = await readFile("worker-runtime.js", "utf8");

await writeFile(
  "dist/server/index.js",
  `const html = ${escapedHtml};
const assets = ${JSON.stringify(assets)};
${workerRuntime}`,
  "utf8",
);
