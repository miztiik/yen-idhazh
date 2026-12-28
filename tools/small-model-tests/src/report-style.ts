/** How does the report look? Every colour, size and space is a console design token. */
const PROSE = "var(--console-chart-description-size)";
const SMALL = "var(--console-small-size)";
const HEADLINE = "clamp(var(--console-page-title-size), 3vw + 1rem, calc(var(--console-page-title-size) * 2))";
const BIG = "clamp(var(--console-value-size), 5vw, calc(var(--console-value-size) * 1.75))";

export const FONT_FACE = "@font-face{font-family:'InterVariable';font-weight:100 900;font-display:swap;"
  + "src:url('../../fonts/inter-latin-variable.woff2') format('woff2')}";

export const STYLE = `
*{box-sizing:border-box}
html{color-scheme:dark;scroll-padding-top:var(--space-3)}
body{margin:0;background:var(--color-bg);color:var(--color-text);font:var(--console-body-size)/var(--console-body-leading) var(--font-display);font-variant-numeric:tabular-nums}
a{color:var(--color-accent)}a:focus-visible,summary:focus-visible{outline:2px solid var(--color-focus);outline-offset:2px}
h1,h2,h3,p{margin:0}
.muted{color:var(--color-text-secondary)}.warn{color:var(--band-low)}
.small{font-size:${SMALL};color:var(--color-text-secondary)}
.kicker{font-size:${SMALL};font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--color-text-tertiary)}

/* The bar has no script, so it scrolls away with the page rather than holding its place. */
.bar{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2) var(--space-3);min-height:var(--console-header-min-height);padding:var(--space-2) var(--space-4);background:var(--color-bg);border-bottom:1px solid var(--color-rule)}
.menu{display:grid;gap:.3rem;flex:none;width:2.25rem;height:2.25rem;padding:0 .5rem;place-content:center;border:0;background:none;cursor:pointer}
.menu i{display:block;width:1.25rem;height:2px;border-radius:var(--radius-full);background:var(--color-text-tertiary)}
.menu:hover i{background:var(--color-accent)}
.menu-list{position:fixed;inset:4rem auto auto var(--space-4);width:14rem;margin:0;padding:var(--space-1);border:1px solid var(--color-rule-strong);border-radius:var(--radius-lg);background:var(--color-surface-raised);box-shadow:var(--shadow-lg);color:var(--color-text)}
.menu-list:popover-open{display:flex;flex-direction:column}
.menu-list a{padding:var(--space-2) var(--space-3);border-radius:var(--radius-md);color:inherit;text-decoration:none;font-weight:600}
.menu-list a:hover{background:var(--tint-accent)}
.wordmark{font-size:var(--console-group-title-size);font-weight:300;letter-spacing:.05em;text-decoration:none;background:var(--gradient-wordmark);-webkit-background-clip:text;background-clip:text;color:transparent}
.crumb{color:var(--color-text-secondary);font-size:var(--console-panel-title-size);border-left:1px solid var(--color-rule-strong);padding-left:var(--space-3)}
.bar .spacer{flex:1}

.shell{display:grid;grid-template-columns:var(--console-rail-width) minmax(0,1fr);align-items:start}
.rail{position:sticky;top:0;height:100vh;overflow-y:auto;display:flex;flex-direction:column;gap:var(--space-1);padding:var(--space-3) var(--space-2);background:var(--color-surface-sunken);border-right:1px solid var(--color-rule)}
.rail a{position:relative;display:flex;align-items:center;gap:var(--space-2);min-height:var(--console-control-min-height);padding:var(--space-1) var(--space-2);border-radius:var(--console-control-radius);color:var(--color-text-secondary);font-size:var(--console-control-size);text-decoration:none}
.rail a:hover{background:var(--console-sub-active-bg);color:var(--color-text)}
.rail .label{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;line-height:1.25}
.rail .group{margin:var(--space-3) var(--space-2) 0}
.num{display:inline-grid;place-items:center;flex:none;width:1.5rem;height:1.5rem;border-radius:var(--radius-full);background:var(--color-surface-raised);font-size:${SMALL};font-weight:600}

main{min-width:0;padding:var(--space-6) var(--gutter,var(--space-5)) var(--space-7)}
main>*{max-width:var(--frame-reading);margin-inline:auto}
.view{display:none}.view:target,.view:has(:target){display:block;animation:rise var(--dur-base) ease-out}
main:not(:has(:target))>#overview{display:block}
@keyframes rise{from{opacity:0;transform:translateY(var(--space-2))}}
@media (prefers-reduced-motion:reduce){.view:target,.view:has(:target){animation:none}}
.view>*+*{margin-top:var(--space-5)}
.view>.anchor{display:block;height:0;margin:0}
.view>.anchor+header{margin-top:0}

.hero{font-size:${HEADLINE};line-height:1.05;letter-spacing:-.03em}
.hero strong{display:block;font-weight:700}.hero span{display:block;color:var(--color-text-secondary);font-weight:300}
.view h2{font-size:var(--console-page-title-size);line-height:var(--console-page-title-leading);letter-spacing:-.02em;font-weight:600}
.lede{font-size:${PROSE};color:var(--color-text-secondary);max-width:var(--measure)}

.strip{display:grid;grid-template-columns:repeat(auto-fit,minmax(13rem,1fr));border:1px solid var(--color-rule);border-radius:var(--console-panel-radius);overflow:hidden}
.strip>div{padding:var(--space-3) var(--space-4);border-top:3px solid var(--m,var(--color-rule-strong));background:var(--color-surface)}
.strip b{display:block;font-size:var(--console-panel-title-size);margin-block:var(--space-1)}

.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(14rem,1fr));gap:var(--space-3)}
.tile,.card{background:var(--color-surface);border:1px solid var(--color-rule);border-radius:var(--console-panel-radius);box-shadow:var(--shadow-panel);padding:var(--console-panel-padding);min-width:0}
.tile{display:flex;flex-direction:column;gap:var(--space-1);border-top:3px solid var(--m,var(--color-rule-strong));color:inherit;text-decoration:none}
a.tile:hover,a.story:hover{box-shadow:var(--console-panel-shadow-hover);background:var(--color-surface-raised)}
.big{font-size:${BIG};line-height:1.1;font-weight:var(--console-value-weight);letter-spacing:var(--console-value-tracking);color:var(--m,var(--color-text))}
.tile .base{margin-top:auto;padding-top:var(--space-2);border-top:1px solid var(--color-rule)}
.marks{display:flex;flex-wrap:wrap;gap:var(--space-1)}
.marks i{width:.75rem;height:.75rem;border-radius:2px;background:var(--color-rule-strong)}
.marks i.off{background:var(--m);border-radius:var(--radius-full)}

.stories{display:grid;grid-template-columns:repeat(auto-fit,minmax(18rem,1fr));gap:var(--space-3)}
.story{display:flex;gap:var(--space-3);color:inherit;text-decoration:none}
.story b{display:block;font-size:var(--console-panel-title-size);line-height:var(--console-panel-title-leading)}

.chips{display:flex;flex-wrap:wrap;gap:var(--space-2);margin-top:var(--space-2)}
.chip{display:inline-flex;align-items:center;gap:var(--space-1);padding:0 var(--space-2);border:1px solid var(--color-rule-strong);border-radius:var(--radius-full);font-size:${SMALL};font-weight:600;line-height:1.6rem;white-space:nowrap}
.chip.code{font-family:var(--console-code-face)}
a.chip{text-decoration:none}.chip.on{border-color:var(--m,var(--color-rule-strong));color:var(--m,inherit)}

.tabs{display:flex;gap:var(--space-1);overflow-x:auto;border-bottom:1px solid var(--color-rule)}
.tabs a{position:relative;display:inline-flex;align-items:center;gap:var(--space-2);flex:none;min-height:var(--console-control-min-height);padding:var(--space-1) var(--console-panel-padding);border-radius:var(--console-control-radius) var(--console-control-radius) 0 0;color:var(--color-text-secondary);font-size:var(--console-control-size);text-decoration:none}
.tabs a:hover{background:var(--console-sub-active-bg);color:var(--color-text)}
.panel{display:none}.panel>*+*{margin-top:var(--space-3)}
.view:not(:has(>.anchor:target))>.v1,.view>.t1:target~.v1,.view>.t2:target~.v2,.view>.t3:target~.v3,.view>.t4:target~.v4{display:block}
.view:not(:has(>.anchor:target))>.tabs>.l1,.view>.t1:target~.tabs>.l1,.view>.t2:target~.tabs>.l2,.view>.t3:target~.tabs>.l3,.view>.t4:target~.tabs>.l4{color:var(--color-text);font-weight:600;box-shadow:inset 0 -2px 0 var(--color-accent)}

.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(19rem,1fr));gap:var(--space-4);align-items:start}
.card{border-top:3px solid var(--m,var(--color-rule-strong))}
.card>*+*{margin-top:var(--space-3)}
.who{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2);font-size:var(--console-panel-title-size);font-weight:600}
.time{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--space-3)}
.card h3{font-size:var(--console-group-title-size);line-height:var(--console-group-title-leading);padding-top:var(--space-3);border-top:1px solid var(--color-rule)}
.prose{font-size:${PROSE};line-height:1.6;max-width:var(--measure)}.prose>*+*{margin-top:var(--space-3)}

.dot{display:inline-block;flex:none;width:.7rem;height:.7rem;background:var(--m,var(--color-rule-strong))}
.m0 .dot{border-radius:var(--radius-full)}.m1 .dot{transform:rotate(45deg)}.m2 .dot{clip-path:polygon(50% 0,100% 100%,0 100%)}
.prod{--m:var(--chart-1)}.m0{--m:var(--chart-3)}.m1{--m:var(--chart-2)}.m2{--m:var(--chart-6)}

.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%;background:var(--color-surface)}
th,td{border-bottom:1px solid var(--color-rule);padding:var(--space-2) var(--space-3);text-align:left;vertical-align:top}
thead th{font-size:${SMALL};color:var(--color-text-secondary);background:var(--color-surface-sunken)}
thead .dot{margin-right:var(--space-1)}
td.differs{font-weight:600;background:color-mix(in srgb,var(--m) 16%,var(--color-surface));box-shadow:inset 3px 0 0 var(--m)}
td.differs .chip{margin-left:var(--space-2)}
.failed{background:var(--tint-bad);box-shadow:inset 3px 0 0 var(--band-low)}
.empty{text-align:center;padding:var(--space-6) var(--space-4)}

blockquote{margin:0;padding:var(--space-3) var(--space-4);background:var(--color-surface-sunken);border-radius:var(--console-control-radius)}
pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:${SMALL}/1.6 var(--console-code-face);background:var(--code-ground);border-radius:var(--console-control-radius);padding:var(--space-3);max-height:32rem;overflow-y:auto}
summary{cursor:pointer}

@media (max-width:63.99rem){
html{scroll-padding-top:calc(var(--console-control-min-height) + var(--space-6))}
.shell{display:block}
.rail{top:0;z-index:1;height:auto;flex-direction:row;gap:var(--space-2);overflow-x:auto;scrollbar-width:thin;border-right:0;border-bottom:1px solid var(--color-rule);background:var(--color-bg)}
.rail a{flex:none;min-height:2.25rem;border:1px solid var(--color-rule);border-radius:var(--radius-full);padding:0 var(--space-3)}
.rail .label,.rail .group,.rail .badge{display:none}
.rail .num{width:auto;height:auto;background:none}
main{padding:var(--space-4)}
}
@media (max-width:40rem){
.tiles{grid-template-columns:repeat(2,minmax(0,1fr))}
.tabs a{flex-direction:column;justify-content:center;gap:0;padding:var(--space-1) var(--space-2)}
}`;
