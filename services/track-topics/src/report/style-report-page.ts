/** How is the report page styled, in light and dark, on screen and on paper? */
export const TABS = ["overview", "events", "topics", "health", "run"] as const;
export type Tab = typeof TABS[number];

const active = TABS.map(tab => `#tab-${tab}:checked~nav label[for=tab-${tab}]`).join(",");
const focused = TABS.map(tab => `#tab-${tab}:focus-visible~nav label[for=tab-${tab}]`).join(",");
const shown = TABS.map(tab => `#tab-${tab}:checked~main #panel-${tab}`).join(",");

export const STYLE = `
:root{color-scheme:light dark;--ground:#f6f4ef;--surface:#fff;--surface-2:#eeebe4;--ink:#1a1b21;--ink-2:#565a6b;--line:#e1ddd3;--none:#bbb6ac;
--accent:#3b47c4;--bar:#5763d6;--bar-2:#c8ccf2;--good:#1c734a;--good-soft:#e2f2e9;--watch:#955200;--watch-soft:#fbeeda;--topic-l:46%;
--display:"Iowan Old Style","Palatino Linotype",Palatino,Georgia,serif}
@media(prefers-color-scheme:dark){:root{--ground:#101116;--surface:#191b22;--surface-2:#232631;--ink:#eceef4;--ink-2:#a7abbd;--none:#4a4f5e;
--line:#30343f;--accent:#9ea8ff;--bar:#8d98ff;--bar-2:#363d75;--good:#62d49c;--good-soft:#15342a;--watch:#f1b45c;--watch-soft:#3a2b13;--topic-l:66%}}
*{box-sizing:border-box}body{margin:0;background:var(--ground);color:var(--ink);font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
a{color:var(--accent)}h1,h2,h3,.display{font-family:var(--display);font-weight:600;line-height:1.2}
header,nav,main{max-width:1120px;margin:0 auto;padding:0 20px}header{padding-top:28px}
h1{font-size:2.2rem;margin:0}h2{font-size:1.35rem;margin:28px 0 12px}h3{font-size:1.08rem;margin:0 0 6px}
.card>h2:first-child,.card>h3:first-child{margin-top:0}
.meta{color:var(--ink-2);margin:4px 0 14px}.muted{color:var(--ink-2)}.small{font-size:.85rem}
.prose,.adds>span,.topic .body{max-width:75ch}
.number{color:var(--ink-2);margin-right:10px}.row{display:flex;flex-wrap:wrap;gap:4px 16px;align-items:center;margin:2px 0 8px}
.ribbon{display:block;width:100%;height:6px;border-radius:3px;overflow:hidden}
input[name=tab]{position:absolute;opacity:0;width:1px;height:1px;pointer-events:none}
nav{position:sticky;top:0;z-index:2;display:flex;gap:4px;overflow-x:auto;background:var(--ground);border-bottom:1px solid var(--line);padding-top:10px}
nav label{cursor:pointer;padding:8px 12px;border-bottom:3px solid transparent;white-space:nowrap;color:var(--ink-2)}
nav label b{margin-left:6px;font-weight:600;font-size:.8rem;background:var(--surface-2);border-radius:999px;padding:1px 7px}
${active}{color:var(--ink);border-color:var(--accent)}${focused}{outline:2px solid var(--accent);outline-offset:-2px}
.panel{display:none;padding:18px 0 48px}${shown}{display:block}
.jump{cursor:pointer;color:var(--accent);background:none;border:0;padding:0;font:inherit}
.icon{width:1em;height:1em;vertical-align:-.14em;margin-right:4px}
.card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:16px 18px;margin:0 0 14px}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px}
.tile{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:14px 16px}
.tile b{display:block;font:600 2rem/1.1 var(--display)}
.banner{display:flex;gap:10px;align-items:center;border-radius:12px;padding:12px 16px;margin:14px 0;background:var(--good-soft);color:var(--good)}
.banner.watch{background:var(--watch-soft);color:var(--watch)}
.briefing{font:1.18rem/1.6 var(--display);margin:6px 0 16px;max-width:75ch}
.columns{display:grid;grid-template-columns:minmax(0,3fr) minmax(0,2fr);gap:18px}@media(max-width:820px){.columns{grid-template-columns:1fr}}
.rank{list-style:none;margin:0;padding:0;counter-reset:r}.rank li{counter-increment:r;display:grid;grid-template-columns:2rem 1fr;gap:4px;margin:0 0 16px}
.rank li::before{content:counter(r);font:600 1.4rem var(--display);color:var(--ink-2)}
.clamp{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;margin:2px 0}
.coverage{width:224px;max-width:100%;height:28px;fill:currentColor}.coverage .none{fill:var(--line)}
.chart{display:block;width:100%;max-width:640px;height:auto;font-size:11px;fill:var(--ink-2)}
.chart .target{fill:color-mix(in srgb,var(--good) 30%,transparent)}.chart .axis{stroke:var(--line);fill:none}.chart .used{fill:var(--bar);stroke:var(--ink);stroke-width:2}
.chart .variant{fill:var(--bar-2)}.chart .floor{stroke:var(--watch);stroke-dasharray:4 3}.chart .ok{fill:var(--good)}.chart .low{fill:var(--watch)}
.legend{list-style:none;display:flex;flex-wrap:wrap;gap:4px 12px;padding:0;margin:8px 0 0;font-size:.82rem;color:var(--ink-2)}
.legend i,.swatch{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px;flex:none}
.bars{list-style:none;padding:0;margin:0}.bars li{display:grid;grid-template-columns:minmax(0,15rem) 1fr auto;gap:8px;align-items:center;margin:5px 0;font-size:.88rem}
.bars .name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.track{background:var(--surface-2);border-radius:4px;height:10px}
.track span{display:block;height:10px;border-radius:4px}.figure{font-variant-numeric:tabular-nums;color:var(--ink-2)}
.pill{display:inline-block;font-size:.75rem;border-radius:999px;padding:1px 9px;margin-right:6px;background:var(--surface-2);color:var(--ink-2)}
.pill.good{background:var(--good-soft);color:var(--good)}.pill.watch{background:var(--watch-soft);color:var(--watch)}
.pill.new{background:var(--accent);color:var(--ground)}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px 16px;margin:8px 0}.facts dt{font-size:.78rem;color:var(--ink-2)}.facts dd{margin:0}
.adds{display:grid;grid-template-columns:160px 1fr;gap:4px 12px;margin:8px 0}@media(max-width:600px){.adds{grid-template-columns:1fr}}
.disagree{background:var(--watch-soft);border-radius:10px;padding:8px 12px;margin:8px 0}
.timeline{list-style:none;padding:0;margin:8px 0;border-left:2px solid var(--line)}.timeline li{position:relative;padding:0 0 8px 16px}
.timeline li::before{content:"";position:absolute;left:-6px;top:.45em;width:10px;height:10px;border-radius:50%;background:var(--topic,var(--ink-2))}
summary{cursor:pointer}details>summary::marker{color:var(--ink-2)}
.topic{background:var(--surface);border:1px solid var(--line);border-radius:12px;margin:0 0 8px}
.topic>summary{display:grid;grid-template-columns:12px minmax(0,1fr) 230px 90px;gap:10px;align-items:center;padding:10px 14px}
.size{display:grid;grid-template-columns:1fr auto;gap:8px;align-items:center}
@media(max-width:700px){.topic>summary{grid-template-columns:12px minmax(0,1fr)}.topic>summary .size,.topic>summary>.figure{display:none}}
.topic>summary .swatch{margin:0}.topic>summary .one{display:block;color:var(--ink-2);font-size:.85rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.topic[open]>summary .one{white-space:normal}
.topic .body{padding:0 18px 14px}blockquote{margin:6px 0;padding:6px 12px;background:var(--surface-2);border-radius:8px}
table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}
.band{width:200px;max-width:100%;height:14px}.band .axis{fill:var(--line)}.band .target{fill:color-mix(in srgb,var(--good) 30%,transparent)}.band .mark{fill:var(--good)}.band.watch .mark{fill:var(--watch)}
.hero{font:600 2.6rem/1.1 var(--display)}.waterfall{list-style:none;padding:0}.waterfall li{display:grid;grid-template-columns:11rem 1fr 12rem;gap:10px;align-items:center;margin:6px 0}
@media(max-width:700px){.waterfall li{grid-template-columns:1fr}}.waterfall .track{position:relative}.waterfall .track span{position:absolute;top:0;background:var(--bar-2)}
.waterfall .longest .track span{background:var(--bar)}
.empty{border:2px dashed var(--line);border-radius:14px;padding:18px;color:var(--ink-2);text-align:center}
@media print{nav,input[name=tab]{display:none}.panel{display:block}details{break-inside:avoid}}
`;
