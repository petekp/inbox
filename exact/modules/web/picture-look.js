// Only a registered length can move with a transition, and a shadow root cannot register one.
try {
  CSS.registerProperty({ name: '--pictures-end', syntax: '<length-percentage>', inherits: false, initialValue: '100%' })
} catch {}

/** The styles of the page's own parts. The words and buttons over them are the contract's. */
export const LOOK = `
:host{display:block;overflow:hidden;color-scheme:dark;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent}
.veil,.veil>*,.pages,.track,.leaf{position:absolute;inset:0}
.veil{background:#0a0a0a;opacity:0}
.veil canvas{width:100%;height:100%}
.veil .foot{background:linear-gradient(to bottom,rgb(0 0 0/0) 10%,rgb(0 0 0/.3) 45%,rgb(0 0 0/.82) 76%,rgb(0 0 0/.94))}
:host([data-wide]) .veil .foot{background:linear-gradient(to right,rgb(0 0 0/.2) 40%,rgb(0 0 0/.72) 75%,rgb(0 0 0/.86))}
.veil .dim{background:#000;opacity:0;transition:opacity .18s ease-out}
.track{will-change:transform}
:host([data-beside]) .pages{--pictures-end:calc(100% - var(--column));mask-image:linear-gradient(to right,#000 calc(var(--pictures-end) - 48px),transparent var(--pictures-end));transition:--pictures-end .18s ease-out}
:host([data-beside][data-bare]) .pages{--pictures-end:calc(100% + 48px)}
.leaf{transform-origin:50% 50%}
.sheet{position:absolute;left:0;top:0;transform-origin:0 0}
.sheet img{position:absolute;transition:opacity .16s}
.leaf.moves .sheet{will-change:transform}
.flying{position:absolute;left:0;top:0;transform-origin:0 0;will-change:transform,clip-path}
.flying img{position:absolute;inset:0;width:100%;height:100%}
.rim{position:absolute;left:0;top:0;box-sizing:border-box;border:1px solid rgb(255 255 255/.13)}
.head{position:absolute;inset:0 0 auto;height:calc(env(safe-area-inset-top,0px) + 72px);background:linear-gradient(to bottom,rgb(0 0 0/.74),rgb(0 0 0/0));opacity:0;transition:opacity .18s ease-out;pointer-events:none}
:host([data-typing]) .head{opacity:1}
.segments{position:absolute;display:flex;height:3px;margin:0;outline:none}
.segments::before{content:"";position:absolute;inset:-4px 0 -12px}
.bar{position:relative;flex:1;min-width:1px;border-radius:1.5px;background:rgb(255 255 255/.3);transition:background-color .22s}
.bar::after{content:"";position:absolute;inset:0;border-radius:inherit;background:#fff;opacity:var(--near,0)}
.bar[data-mark=ok]{background:#7fdc92}
.bar[data-mark=comment]{background:#ffae42}
.segments:focus-visible{outline:2px solid #fff;outline-offset:5px;border-radius:2px}
.arrow{position:absolute;width:44px;height:44px;margin-top:-22px;padding:0;border:0;border-radius:22px;background:rgb(16 16 18/.82);color:#fff;display:grid;place-items:center;opacity:0;transition:opacity .18s ease-out,background-color .12s;cursor:default}
.arrow:hover{background:rgb(52 52 58/.95)}
.arrow:active{background:rgb(78 78 86)}
.arrow[hidden]{display:none}
.arrow:focus-visible{opacity:1;outline:2px solid #fff;outline-offset:2px}
@media (hover:hover) and (pointer:fine){:host(:hover) .arrow:not([data-over]),:host([data-near="-1"]) .arrow[data-step="-1"],:host([data-near="1"]) .arrow[data-step="1"]{opacity:var(--calm,1)}}
@media not all and (hover:hover) and (pointer:fine){.arrow:not(:focus-visible){pointer-events:none}}
.calm{transition:opacity .18s ease-out}
:host([data-bare]) .calm{opacity:0!important;pointer-events:none}
.pin{position:absolute;left:0;top:0;width:30px;height:38px;margin:-38px 0 0 -15px;transform-origin:50% 100%}
.pin::before{content:"";position:absolute;inset:-8px -9px}
.pin svg{display:block;overflow:visible;filter:drop-shadow(0 3px 5px rgb(0 0 0/.45));transform-origin:50% 100%;transition:transform .3s cubic-bezier(.3,1.6,.5,1),opacity .14s}
.pin.held svg{transform:scale(1.5)}
.pin.gone{pointer-events:none}
.pin.gone svg{opacity:0;transform:scale(.4)}
:host([data-bare=tap]) .pin svg{opacity:0}
.mark{position:absolute;width:108px;height:108px;margin:-54px 0 0 -54px;border-radius:54px;background:#7fdc92;color:#07270f;box-shadow:0 8px 36px rgb(0 0 0/.35);display:grid;place-items:center;pointer-events:none}
.safe{position:absolute;visibility:hidden;padding:env(safe-area-inset-top,0) env(safe-area-inset-right,0) env(safe-area-inset-bottom,0) env(safe-area-inset-left,0)}
@media (prefers-reduced-motion:reduce){.sheet img,.pin svg,.calm,.dim,.pages{transition:none}}
`
