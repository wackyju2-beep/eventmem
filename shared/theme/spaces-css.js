'use strict'

module.exports = `
.ems-workspace {
  --ems-grid: color-mix(in srgb, var(--em-text-primary) 4%, transparent);
  --ems-faint: color-mix(in srgb, var(--em-text-primary) 2.6%, var(--em-surface));
  --ems-inset: color-mix(in srgb, var(--em-canvas-bg) 88%, var(--em-text-primary));
  --ems-gap: clamp(10px, 1.8vw, 22px);
  --ems-ease: cubic-bezier(.22,1,.36,1);
  flex: 1; min-width: 0; min-height: 0; display:flex; flex-direction:column; position:relative; isolation:isolate; overflow:clip; container:ems-workspace / inline-size;
  padding: var(--ems-gap); color:var(--em-text-primary); accent-color:var(--em-text-primary);
  font-variant-numeric: tabular-nums;
  background-color:var(--em-canvas-bg);
  background-image:linear-gradient(to right,var(--ems-grid) 1px,transparent 1px), linear-gradient(to bottom,var(--ems-grid) 1px,transparent 1px);
  background-position:50% 50%; background-size:30px 30px;
  font: 13px/1.5 var(--em-sans);
}
/* Static grain, rasterised once on the canvas layer; it never moves on its own. */
.ems-workspace::before {
  content:''; position:absolute; inset:0; z-index:-1; pointer-events:none; opacity:var(--em-grain, .025);
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.82' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
  background-size:160px 160px;
}
/* One pre-rendered glow layer moved only by translate3d; opacity stays in 0.04–0.07. */
.ems-ambient {
  position:absolute; left:0; top:0; width:520px; height:520px; margin:-260px 0 0 -260px; z-index:-1; pointer-events:none; border-radius:50%;
  background:radial-gradient(circle at center, var(--em-glow) 0%, color-mix(in srgb, var(--em-glow) 35%, transparent) 28%, transparent 68%);
  opacity:0; transition:opacity 320ms var(--ems-fluid); transform:translate3d(0,0,0);
}
.ems-ambient[data-on] {opacity:.06}
.ems-workspace *, .ems-workspace *::before, .ems-workspace *::after {box-sizing:border-box}
.ems-workspace button {font:inherit; color:inherit}
.ems-workspace :focus-visible {outline:2px solid var(--em-accent); outline-offset:2px}
.ems-command {
  position:relative; z-index:5; display:flex; align-items:center; gap:0;
  width:fit-content; max-width:100%; margin:0 auto; padding:6px 12px; min-height:49px; border:1px solid var(--em-border); border-radius:999px;
  background:var(--em-panel); box-shadow:var(--em-panel-shadow), var(--em-rim-top); flex:none;
}
.ems-identity,.ems-command-actions {--ems-id-gap:8px; display:flex; align-items:center; gap:var(--ems-id-gap); min-width:0}
.ems-identity::after,.ems-command-actions::before {content:''; flex:none; width:1px; height:16px; border-radius:1px; background:color-mix(in srgb,var(--em-text-primary) 12%,transparent)}
.ems-identity::after {width:0; margin-left:calc(-1 * var(--ems-id-gap)); margin-right:0; opacity:0; transition:width 460ms var(--ems-fluid), margin 460ms var(--ems-fluid), opacity 220ms var(--ems-fluid)}
.ems-command[data-expanded] .ems-identity::after {width:1px; margin-left:calc(10px - var(--ems-id-gap)); margin-right:10px; opacity:1}
.ems-command-actions {justify-content:flex-end}
.ems-island-menu {flex:none; width:0; min-width:0; overflow:hidden; opacity:0; pointer-events:none; transform:translate3d(-8px,0,0); margin-left:0; margin-right:0;
  transition:width 460ms var(--ems-fluid), margin-left 460ms var(--ems-fluid), margin-right 460ms var(--ems-fluid), opacity 220ms var(--ems-fluid), transform 460ms var(--ems-fluid)}
.ems-command[data-expanded] .ems-island-menu {width:var(--ems-menu-w,max-content); opacity:1; pointer-events:auto; transform:translate3d(0,0,0); margin-left:-20px; margin-right:-20px}
.ems-island-menu-inner {display:flex; align-items:center; gap:10px; width:max-content; padding-inline:20px; transform:none; opacity:0;
  transition:opacity 220ms var(--ems-fluid)}
.ems-command[data-expanded] .ems-island-menu-inner {opacity:1}
.ems-command .ems-identity > .ems-status-capsule {padding:4px; gap:0; line-height:1; transition:padding 460ms var(--ems-fluid), gap 460ms var(--ems-fluid)}
.ems-command[data-expanded] .ems-identity > .ems-status-capsule {padding:4px 10px; gap:6px}
.ems-status-label {display:inline-block; max-width:120px; overflow:hidden; white-space:nowrap; opacity:1;
  transition:max-width 460ms var(--ems-fluid), opacity 220ms var(--ems-fluid)}
.ems-command:not([data-expanded]) .ems-status-label {max-width:0; opacity:0}
.ems-brand {display:inline-block; max-width:90px; overflow:hidden; white-space:nowrap; font:700 12px/1 var(--em-mono); letter-spacing:.12em; opacity:1; transform:translate3d(0,0,0);
  transition:max-width 460ms var(--ems-fluid), margin 460ms var(--ems-fluid), opacity 220ms var(--ems-fluid), transform 460ms var(--ems-fluid)}
.ems-command[data-expanded] .ems-brand {max-width:0; margin-right:calc(-1 * var(--ems-id-gap)); opacity:0; transform:translate3d(-8px,0,0)}
.ems-dot {display:inline-block; height:7px; width:7px; flex:none; border-radius:50%; background:var(--em-text-weak)}
.ems-dot[data-on] {background:var(--em-success); box-shadow:0 0 7px color-mix(in srgb,var(--em-success) 35%,transparent)}
.ems-status-mark {position:relative; display:inline-flex; align-items:center; justify-content:center; width:13px; height:13px; flex:none; line-height:0}
.ems-flow {position:absolute; inset:-3px; border-radius:50%; pointer-events:none; opacity:0; background:conic-gradient(from 0deg, transparent 0 55%, color-mix(in srgb,var(--em-success) 80%,transparent) 78%, transparent 88%); mask:radial-gradient(circle, transparent 56%, #000 60%); }
.ems-identity > .ems-button[data-running] .ems-flow {opacity:.9; animation:ems-orbit 1.8s linear infinite}
@keyframes ems-orbit {to {transform:rotate(360deg)}}
@keyframes ems-breath {50% {box-shadow:0 0 0 4px color-mix(in srgb,var(--em-success) 15%,transparent)}}
.ems-dot[data-pulse] {animation:ems-breath 300ms ease-out}
.ems-button {appearance:none; display:inline-flex; align-items:center; justify-content:center; gap:6px; min-width:0; border:1px solid var(--em-border); border-radius:999px; background:var(--em-surface); padding:5px 10px; cursor:pointer; white-space:nowrap; transition:transform 220ms var(--ems-spring),background-color 150ms,border-color 150ms}
.ems-button:hover:not(:disabled) {border-color:var(--em-border-hover); background:var(--ems-faint); transform:translate3d(0,-1.5px,0)}
.ems-button:active:not(:disabled) {transform:scale(.95); transition-duration:80ms}
.ems-button:disabled {opacity:.5; cursor:default}
.ems-button.strong, .ems-button.strong:hover:not(:disabled) {background:var(--em-primary-bg); color:var(--em-primary-fg); border-color:color-mix(in srgb,var(--em-primary-bg) 82%,var(--em-border)); box-shadow:inset 0 1px 0 rgba(255,255,255,.16), 0 2px 8px rgba(0,0,0,.22)}
.ems-button[aria-pressed='true'] {background:var(--em-selected); border-color:var(--em-border-hover)}
/* Liquid action feedback: busy collapses with a spinner, done pops with a check. */
.ems-button[data-state] {position:relative; color:transparent !important}
.ems-button[data-state] > * {opacity:0}
.ems-button[data-state='busy'] {transform:scale(.94); padding-inline:14px}
.ems-button[data-state='busy'][data-running]::before {content:''; position:absolute; left:50%; top:50%; width:13px; height:13px; margin:-6.5px 0 0 -6.5px; border-radius:50%; border:2px solid color-mix(in srgb,var(--em-primary-fg) 28%,transparent); border-top-color:var(--em-primary-fg); animation:ems-spin .75s linear infinite}
.ems-button:not(.strong)[data-state='busy'][data-running]::before {border-color:color-mix(in srgb,var(--em-text-primary) 22%,transparent); border-top-color:var(--em-text-primary)}
.ems-button[data-state='done'] {transform:scale(1.03); background:var(--em-primary-bg); color:var(--em-primary-fg); border-color:color-mix(in srgb,var(--em-primary-bg) 82%,var(--em-border))}
.ems-button:not(.strong)[data-state='done'] {background:var(--em-surface); color:var(--em-text-primary); border-color:var(--em-border-hover)}
.ems-button[data-state='done']::after {content:attr(data-done-label); position:absolute; inset:0; display:flex; align-items:center; justify-content:center; white-space:nowrap; color:var(--em-primary-fg); font-weight:600; animation:ems-done-pop 260ms var(--ems-spring) both}
.ems-button:not(.strong)[data-state='done']::after {color:var(--em-text-primary)}
@keyframes ems-spin {to {transform:rotate(360deg)}}
@keyframes ems-done-pop {from {opacity:0; transform:scale(.82)} to {opacity:1; transform:scale(1)}}
.ems-run-readout {appearance:none; display:inline-flex; align-items:center; overflow:hidden; max-width:0; padding:0; margin:0; border:1px solid transparent; border-radius:999px; background:transparent; opacity:0; white-space:nowrap; font:10px/1.4 var(--em-mono); font-variant-numeric:tabular-nums; color:var(--em-text-secondary); pointer-events:none; cursor:default; transition:max-width 260ms var(--ems-spring),opacity 180ms var(--ems-fluid),padding 260ms var(--ems-spring),border-color 160ms,background-color 160ms,transform 180ms var(--ems-spring),color 160ms}
.ems-run-readout[data-running] {max-width:190px; padding:4px 9px; opacity:1; border-color:color-mix(in srgb,var(--em-success) 34%,var(--em-border)); color:var(--em-text-primary); pointer-events:auto; cursor:pointer}
.ems-run-readout[data-running]:hover {border-color:color-mix(in srgb,var(--em-success) 68%,var(--em-border)); background:color-mix(in srgb,var(--em-success) 13%,var(--em-surface)); transform:translate3d(0,-1px,0)}
.ems-run-readout[data-running]:active {transform:scale(.96); transition-duration:80ms}
.ems-run-readout[data-running]:focus-visible {outline:2px solid var(--em-accent); outline-offset:2px}
.ems-queue {overflow:hidden; text-overflow:ellipsis; animation:ems-appear 250ms var(--ems-ease) both; font-size:11px !important}
.ems-segments {position:relative; isolation:isolate; flex:none; display:grid; grid-template-columns:repeat(var(--ems-count),minmax(max-content,1fr)); padding:3px; border:1px solid var(--em-border); background:var(--em-canvas-bg); border-radius:999px; align-items:stretch}
.ems-segments > i {position:absolute; z-index:-1; pointer-events:none; top:3px; bottom:3px; left:0; width:0; transform:translate3d(0,0,0); background:var(--em-primary-bg); border-radius:999px; box-shadow:inset 0 1px 0 rgba(255,255,255,.26), inset 0 -1px 0 rgba(0,0,0,.20), 0 1px 2px rgba(0,0,0,.22); transition:transform 360ms var(--ems-spring), width 360ms var(--ems-spring); will-change:transform,width}
.ems-segments > button {border:0; padding:4px 13px; border-radius:999px; background:none; white-space:nowrap; color:var(--em-text-secondary); cursor:pointer; transition:color 170ms,transform 140ms var(--ems-ease)}
.ems-segments > button[aria-pressed='true'] {color:var(--em-primary-fg)}
.ems-segments > button:active {transform:scale(.985)}
.ems-health-pop {position:absolute; top:calc(100% + 8px); left:0; width:min(330px,calc(100vw - 32px)); padding:14px; display:grid; gap:8px; justify-items:start; border:1px solid var(--em-border-hover); border-radius:16px; background:var(--em-elevated); box-shadow:var(--em-shadow), var(--em-rim-top); transform-origin:top left; animation:ems-pop 280ms var(--ems-spring) both}
@keyframes ems-pop {from {opacity:0; transform:translate3d(0,-5px,0) scale(.94)} to {opacity:1; transform:translate3d(0,0,0) scale(1)}}
.ems-health-pop code {overflow-wrap:anywhere; font:12px var(--em-mono)}
.ems-health-actions {display:flex; gap:6px; flex-wrap:wrap}
.ems-lifecycle {font:11px/1.4 var(--em-mono); color:var(--em-text-secondary)}
.ems-example {border:1px dashed var(--em-border-hover); background:color-mix(in srgb,var(--em-accent) 4%,var(--em-surface)); pointer-events:none; user-select:none; cursor:default; box-shadow:none}
.ems-example-head {display:flex; align-items:center; justify-content:space-between; gap:6px}
.ems-example-badge {flex:none; border:1px dashed var(--em-border-hover); background:var(--em-panel); color:var(--em-text-secondary); border-radius:999px; padding:1px 6px; font:600 10px/1.4 var(--em-mono); letter-spacing:.04em}
.ems-restart {margin:7px 0 0; text-align:center; color:var(--em-text-secondary); font:11px var(--em-mono)}
/* Overlap as normal grid items, not positioned containers: drawers must remain
   anchored to the workspace, above the command bar, even during a transition. */
.ems-stage {display:grid; grid-template:minmax(0,1fr) / minmax(0,1fr); flex:1; min-height:0; min-width:0; margin-top:var(--ems-gap)}
.ems-space-page {grid-area:1 / 1; display:flex; flex-direction:column; min-width:0; min-height:0}
.ems-space-page[hidden] {display:none}
.ems-space-page[data-motion='exit'] {pointer-events:none; z-index:1}
.ems-space-page[data-motion] {will-change:opacity,transform}
.ems-space-page[data-motion='enter'] > .ems-scroll,
.ems-space-page[data-motion='enter'] > .ems-engine > :is(.ems-engine-switch,.ems-settings-bar,.ems-scroll,.ems-terminal),
.ems-space-page.ems-atlas[data-motion='enter'] {animation:ems-space-in 340ms cubic-bezier(.16,1,.3,1) both}
.ems-space-page[data-motion='exit'] > .ems-scroll,
.ems-space-page[data-motion='exit'] > .ems-engine > :is(.ems-engine-switch,.ems-settings-bar,.ems-scroll,.ems-terminal),
.ems-space-page.ems-atlas[data-motion='exit'] {animation:ems-space-out 260ms cubic-bezier(.4,0,.2,1) both}
/* Direction comes from --ems-in-x/--ems-out-x (set per transition), so the same
   pair of keyframes slides right when moving to an earlier space and left when
   moving to a later one. */
@keyframes ems-space-in {from {opacity:0; transform:translate3d(var(--ems-in-x,72px),0,0)} to {opacity:1; transform:translate3d(0,0,0)}}
@keyframes ems-space-out {from {opacity:1; transform:translate3d(0,0,0)} to {opacity:0; transform:translate3d(var(--ems-out-x,-56px),0,0)}}
/* Archive → graph "lens" jump: the outgoing page pushes through and the atlas settles back in. */
.ems-space-page[data-transition='lens'][data-motion='exit'] > .ems-scroll,
.ems-space-page.ems-atlas[data-transition='lens'][data-motion='exit'] {animation:ems-lens-out 220ms cubic-bezier(.4,0,.2,1) both}
.ems-space-page[data-transition='lens'][data-motion='enter'] > .ems-scroll,
.ems-space-page.ems-atlas[data-transition='lens'][data-motion='enter'] {animation:ems-lens-in 280ms var(--ems-fluid) both}
@keyframes ems-lens-out {from {opacity:1; transform:scale(1)} to {opacity:0; transform:scale(1.035)}}
@keyframes ems-lens-in {from {opacity:0; transform:scale(.955)} to {opacity:1; transform:scale(1)}}
.ems-scroll {flex:1; min-height:0; overflow-x:hidden; overflow-y:auto; scrollbar-gutter:stable; padding:4px 4px 9px; scrollbar-color:var(--em-border-hover) transparent}
.ems-atlas {flex:1; min-height:0; display:flex; flex-direction:column; min-width:0}
.ems-atlas > * {flex:1; min-height:0}
.ems-bento {width:min(100%,1330px); margin-inline:auto; display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1.2fr); gap:var(--ems-gap)}
/* The first archive row shares the available space; notices precede it and
   the pulse keeps its intrinsic height. A short stage scrolls as a whole. */
.ems-archive {height:100%; grid-template-rows:minmax(480px,1fr) auto}
.ems-archive:has(> :where(.ems-error,.ems-dim.ems-full)) {grid-template-rows:auto minmax(480px,1fr) auto}
.ems-archive:has(> :where(.ems-error,.ems-dim.ems-full) + :where(.ems-error,.ems-dim.ems-full)) {grid-template-rows:auto auto minmax(480px,1fr) auto}
.ems-archive:has(> :where(.ems-error,.ems-dim.ems-full) + :where(.ems-error,.ems-dim.ems-full) + :where(.ems-error,.ems-dim.ems-full)) {grid-template-rows:auto auto auto minmax(480px,1fr) auto}
.ems-card {position:relative; min-width:0; padding:clamp(13px,2vw,23px); border:1px solid var(--em-border); border-radius:17px; background:var(--em-panel); box-shadow:var(--em-panel-shadow), var(--em-rim-top)}
@keyframes ems-appear {from {opacity:0; transform:translateY(10px)} to {opacity:1; transform:translateY(0)}}
/* Hover glide pill: follows the hovered list row with translate3d only. */
.ems-note-stack,.ems-dream-list,.ems-kind-strip,.ems-node-stack {position:relative}
.ems-glide-pill {position:absolute; left:0; top:0; width:0; height:0; z-index:0; pointer-events:none; border:1px solid var(--em-border-hover); border-radius:13px; background:color-mix(in srgb,var(--em-primary-bg) 7%,var(--em-surface)); box-shadow:inset 0 1px 0 color-mix(in srgb,var(--em-text-primary) 9%,transparent); opacity:0; transform:translate3d(0,0,0); transition:transform 360ms cubic-bezier(0.34,1.24,0.64,1),width 360ms cubic-bezier(0.34,1.24,0.64,1),height 360ms cubic-bezier(0.34,1.24,0.64,1),opacity 320ms var(--ems-fluid)}
.ems-glide-pill::before {content:''; position:absolute; left:0; top:17%; bottom:17%; width:2px; border-radius:999px; background:var(--em-primary-bg); box-shadow:0 0 6px color-mix(in srgb,var(--em-primary-bg) 32%,transparent); opacity:.85}
.ems-project-grid > .ems-glide-pill::before,.ems-kind-strip > .ems-glide-pill::before {display:none}
.ems-glide-pill[data-on] {opacity:1}
.ems-workspace :is(.ems-note-stack,.ems-dream-list,.ems-project-grid,.ems-kind-strip,.ems-pref-sections,.ems-node-stack) > :not(.ems-glide-pill) {position:relative; z-index:1}
/* Single-column rows stay transparent so the glide pill reads from underneath. */
.ems-workspace .ems-note-stack > .ems-pref-row > .ems-pref,
.ems-workspace .ems-dream-list > .ems-dream-row,
.ems-workspace .ems-project-grid > .ems-project,
.ems-workspace .ems-pref-sections > .ems-pref-section,
.ems-workspace .ems-node-stack > .ems-node-row {background:transparent; border-color:color-mix(in srgb,var(--em-border) 55%,transparent); box-shadow:none}
.ems-workspace .ems-note-stack > .ems-pref-row > .ems-pref:hover,
.ems-workspace .ems-dream-list > .ems-dream-row:hover,
.ems-workspace .ems-project-grid > .ems-project:hover,
.ems-workspace .ems-pref-sections > .ems-pref-section:hover,
.ems-workspace .ems-node-stack > .ems-node-row:hover {background:transparent; border-color:var(--em-border-hover); box-shadow:none; transform:none}
/* Hover-only rim light: one clipped background layer per card, moved by translate3d. */
.ems-workspace :is(.ems-card,.ems-project,.ems-brick,.em-atlas-card,.em-atlas-day,.em-atlas-project) {isolation:isolate}
.ems-workspace :is(.ems-card,.ems-project,.ems-brick,.em-atlas-day,.em-atlas-project) > * {position:relative; z-index:1}
.ems-workspace .ems-card > .ems-card-head {z-index:2}
.ems-workspace .ems-card > .ems-dream-filters {z-index:3}
.ems-workspace .ems-card:has(.ems-select-list),.ems-workspace .ems-card > :has(.ems-select-list) {z-index:4}
.ems-workspace :is(.ems-card,.ems-project,.ems-brick,.em-atlas-card,.em-atlas-day,.em-atlas-project) > .ems-rim {position:absolute; inset:0; z-index:0; pointer-events:none; border-radius:inherit; overflow:hidden; padding:1px; opacity:0; transition:opacity 160ms var(--ems-fluid); mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0); mask-composite:exclude}
.ems-workspace :is(.ems-card,.ems-project,.ems-brick,.em-atlas-card,.em-atlas-day,.em-atlas-project)[data-rim] > .ems-rim {opacity:1}
.ems-rim-light {position:absolute; left:-160px; top:-160px; width:320px; height:320px; border-radius:50%; pointer-events:none; background:radial-gradient(circle,color-mix(in srgb,var(--em-text-primary) 34%,transparent) 0%,transparent 68%); transform:translate3d(0,0,0)}
/* Long list rows skip layout/paint while off-screen, keeping a stable height. */
.ems-workspace :is(.ems-dream-row,.dream-claim-item,.ems-project,.session-row) {content-visibility:auto; contain-intrinsic-size:auto 110px}
.ems-card-head,.ems-drawer-head {display:flex; gap:10px; align-items:center; justify-content:space-between; margin-bottom:12px; flex-wrap:wrap}
.ems-card h2,.ems-drawer h2 {margin:4px 0 0; font-size:clamp(16px,1.6vw,21px); line-height:1.25; letter-spacing:-.02em; font-weight:650}
.ems-workspace :is(.ems-preferences,.ems-projects) h2 {font-size:clamp(20px,2vw,27px); line-height:1.2}
.ems-dim {color:var(--em-text-secondary); font-size:12px}
.ems-mono {font-family:var(--em-mono)}
.ems-full,.ems-pulse,.ems-activity,.ems-bento > .ems-error {grid-column:1/-1}
.ems-chips {display:flex; gap:5px; align-items:center; flex-wrap:wrap}
.ems-chips > .ems-dim {border:1px solid var(--em-border); padding:3px 8px; border-radius:999px}
.ems-preferences,.ems-projects {display:flex; flex-direction:column; min-height:0}
.ems-preferences > :not(.ems-note-stack):not(.ems-pref-sections),.ems-projects > :not(.ems-project-grid) {flex:none}
.ems-note-stack,.ems-project-grid,.ems-pref-sections {position:relative; flex:1; min-height:0; overflow-x:hidden; overflow-y:auto; padding:16px; margin:-5px -16px -16px; scrollbar-color:var(--em-border-hover) transparent}
.ems-pref-sections {display:grid; gap:12px; grid-template-columns:minmax(0,1fr); grid-auto-rows:minmax(104px,1fr); align-content:stretch}
.ems-pref-section {display:flex; align-items:center; justify-content:space-between; gap:10px; min-height:104px; padding:22px 22px}
.ems-pref-section-title {font-size:clamp(19px,1.9vw,24px); font-weight:650; line-height:1.3; overflow-wrap:anywhere}
.ems-pref-count {flex:none; min-width:24px; text-align:center; border:1px solid var(--em-border); border-radius:999px; padding:2px 7px;
  background:var(--em-panel); color:var(--em-text-secondary); font:11px/1.4 var(--em-mono); font-variant-numeric:tabular-nums}
.ems-pref-back {justify-content:flex-start; max-width:100%; overflow:hidden; text-overflow:ellipsis}
.ems-note-stack {display:grid; align-content:start; gap:6px}
.ems-tile {position:relative; text-align:left; padding:10px; border:1px solid var(--em-border); background:var(--em-surface); border-radius:12px; min-width:0; box-shadow:0 2px 4px var(--em-border); cursor:pointer; transition:transform 220ms var(--ems-spring),border-color 155ms,box-shadow 155ms}
.ems-tile:hover {border-color:var(--em-border-hover); box-shadow:0 5px 10px var(--em-border)}
.ems-brick:hover {transform:translate3d(0,-2px,0); border-color:var(--em-border-hover); box-shadow:0 1px 2px color-mix(in srgb,var(--em-text-primary) 8%,transparent), inset 0 1px 0 color-mix(in srgb,var(--em-text-primary) 16%,transparent)}
.ems-project:active,.ems-brick:active {transform:scale(.985); transition-duration:90ms}
.ems-tile.ems-example:hover,.ems-tile.ems-example:active {transform:none; border-color:var(--em-border-hover); box-shadow:none}
.ems-pref {display:grid; gap:4px}
.ems-pref small,.ems-project small,.ems-brick small {font:11px/1.4 var(--em-mono); color:var(--em-text-secondary); overflow-wrap:anywhere}
.ems-pref > span {display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; overflow-wrap:anywhere}
.ems-project-grid,.ems-hardware-grid {display:grid; gap:8px; grid-template-columns:repeat(auto-fit,minmax(min(100%,145px),1fr)); align-content:start}
.ems-project-grid {grid-template-columns:repeat(2,minmax(0,1fr)); container-type:inline-size; position:relative}
@media(min-width:1260px) {.ems-project-grid {grid-template-columns:repeat(3,minmax(0,1fr))}}
.ems-project {display:grid; align-content:space-between; gap:8px; min-height:88px; background:transparent; border-color:color-mix(in srgb,var(--em-border) 55%,transparent); box-shadow:none}
.ems-project-title {display:flex; align-items:start; justify-content:space-between; gap:5px; overflow-wrap:anywhere}
.ems-project-title strong {font-size:15px; line-height:1.35}
.ems-project-title b {flex:none; border:1px solid var(--em-border); background:var(--em-panel); border-radius:999px; padding:1px 5px; font:11px var(--em-mono)}
.ems-session {border:1px solid var(--em-border); background:var(--em-surface); border-radius:10px; padding:7px 9px; display:grid; grid-template-columns:minmax(0,1fr) auto; gap:2px 8px; font:11px/1.55 var(--em-mono)}
.ems-session strong {overflow:hidden; text-overflow:ellipsis; white-space:nowrap}
.ems-session .ems-dim {grid-column:1/-1}
.ems-metrics {display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; margin:0 0 14px}
.ems-metrics > div {min-width:0; padding:6px 0}
.ems-metrics strong {font:400 clamp(19px,3vw,36px)/1.1 var(--em-mono); font-variant-numeric:tabular-nums; overflow-wrap:anywhere}
.ems-metrics .ems-dim {margin-top:5px}
.ems-metrics-slim {gap:6px; margin:0 0 10px}
.ems-metrics-slim > div {display:flex; align-items:baseline; justify-content:space-between; gap:8px; padding:6px 10px; border:1px solid var(--em-border); border-radius:999px; background:var(--em-surface)}
.ems-metrics-slim strong {font:500 13px/1.2 var(--em-mono); font-variant-numeric:tabular-nums}
.ems-metrics-slim .ems-dim {margin:0; font-size:10px}
/* Pulse gauge: hairline optical scale, tick ruler and a single sweep when a reading changes. */
.ems-gauge {position:relative; overflow:hidden; display:grid; gap:7px; margin:0 0 10px; padding:8px 12px 11px; border:1px solid var(--em-border); border-radius:14px; background:var(--em-surface); box-shadow:inset 0 1px 0 color-mix(in srgb,var(--em-text-primary) 6%,transparent); perspective:420px}
.ems-gauge-metrics {position:relative; z-index:1; display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:10px}
.ems-gauge-metrics > div {display:flex; flex-direction:column; align-items:flex-start; gap:2px; min-width:0}
.ems-gauge-metrics .ems-dim {margin:0; font-size:10px; white-space:nowrap}
.ems-gauge-num {display:inline-block; font:500 15px/1.2 var(--em-mono); font-variant-numeric:tabular-nums; transform-origin:50% 100%; animation:ems-gauge-roll 320ms var(--ems-spring) both}
@keyframes ems-gauge-roll {from {opacity:0; transform:translate3d(0,3px,0) rotateX(-78deg)} to {opacity:1; transform:translate3d(0,0,0) rotateX(0)}}
.ems-kind-strip {display:flex; flex-wrap:wrap; gap:5px}
.ems-kind-pill {display:inline-flex; align-items:center; gap:5px; border:1px solid color-mix(in srgb,var(--em-border) 55%,transparent); border-radius:999px; background:transparent; box-shadow:none; padding:4px 9px; font:11px/1.3 var(--em-mono); cursor:pointer; transition:border-color 150ms}
.ems-kind-pill i {width:6px; height:6px; border-radius:50%; background:var(--ems-mineral)}
.ems-kind-pill strong {font-weight:600; font-variant-numeric:tabular-nums}
.ems-kind-pill small {color:var(--em-text-secondary); font-size:10px}
.ems-kind-pill:hover {border-color:var(--em-border-hover)}
.ems-spectrum {display:flex; height:11px; width:100%; margin:0 0 8px; border-radius:999px; overflow:hidden; background:var(--em-selected)}
.ems-spectrum span {display:block; flex-basis:0; background:var(--ems-mineral); transition:filter 170ms,opacity 170ms,transform 170ms var(--ems-ease)}
.ems-spectrum[data-hot] span:not([data-active]) {opacity:.36}
.ems-spectrum span[data-active] {filter:brightness(1.18); transform:scaleX(1.025); z-index:1}
.ems-kind-grid {display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:7px; margin-top:9px}
.ems-kind {display:grid; gap:3px; font-variant-numeric:tabular-nums}
.ems-kind strong {font:400 clamp(14px,1.8vw,23px) var(--em-mono); overflow-wrap:anywhere}
.ems-kind small {font:11px var(--em-mono); color:var(--em-text-secondary)}
.ems-kind-name {display:flex; align-items:center; flex-wrap:wrap; gap:5px; font-size:12px; color:var(--em-text-secondary)}
.ems-kind-name i {width:7px; height:7px; border-radius:50%; background:var(--ems-mineral)}
.ems-engine {flex:1; min-height:0; display:flex; flex-direction:column; gap:10px; width:100%}
.ems-engine-switch {display:flex; justify-content:center; flex:none}
.ems-engine.logs {overflow:auto; padding-block:4px}
.ems-engine.logs .ems-terminal {flex:1 0 260px; min-height:260px}
.ems-engine-state {display:flex; gap:7px; align-items:center; flex-wrap:wrap; margin-bottom:12px; font-weight:600}
.ems-engine-state code,.ems-activity code {font:11px var(--em-mono); background:var(--em-selected); border-radius:999px; padding:3px 8px; overflow-wrap:anywhere}
.ems-runtime .ems-metrics strong {font-size:clamp(15px,2.2vw,26px)}
.ems-runtime > .ems-button {margin-top:8px}
.ems-brick {display:grid; gap:4px; align-content:start}
.ems-brick strong,.ems-brick .ems-dim {overflow-wrap:anywhere}
.ems-brick small {display:flex; align-items:center; justify-content:space-between; letter-spacing:.12em}
.ems-brick[data-on] {border-color:color-mix(in srgb,var(--em-success) 45%,var(--em-border)); box-shadow:0 3px 9px color-mix(in srgb,var(--em-success) 15%,transparent)}
.ems-activity ol,.ems-issues {padding:0; margin:0; display:grid; gap:5px; list-style:none}
.ems-activity li {border:1px solid var(--em-border); border-radius:12px; padding:7px 10px; display:flex; align-items:center; flex-wrap:wrap; gap:6px 10px; background:var(--em-surface); font:11px/1.5 var(--em-mono)}
.ems-activity li time {color:var(--em-text-secondary)}
.ems-activity li code {margin-left:auto}
.ems-pass-pairs,.ems-pass-edges {padding:2px 6px; border-radius:999px; background:var(--em-selected)}
.ems-pass-edges {color:var(--em-success)}
.ems-issues {margin-top:8px; font:11px/1.6 var(--em-mono); overflow-wrap:anywhere}
.ems-terminal {flex:1; min-height:0; width:min(100%,1330px); margin-inline:auto; display:flex; flex-direction:column; gap:8px}
.ems-terminal .ems-card-head {margin-bottom:0}
.ems-terminal-tools {display:flex; gap:6px; align-items:center; flex-wrap:wrap}
.ems-terminal-tools input {flex:1; min-width:min(100%,150px); font:inherit; color:inherit; background:var(--em-surface); border:1px solid var(--em-border); padding:5px 10px; border-radius:999px}
.ems-terminal-screen {flex:1; min-height:112px; overflow:auto; border-radius:12px; background:var(--ems-inset); box-shadow:inset 0 1px 5px var(--em-border); padding:11px; font:11px/1.6 var(--em-mono); scrollbar-color:var(--em-border-hover) transparent}
.ems-terminal-screen > div[data-level] {display:grid; grid-template-columns:auto 7ch minmax(0,1fr); gap:7px; padding:2px 0; overflow-wrap:anywhere; white-space:pre-wrap}
.ems-terminal-screen time,.ems-terminal-screen [data-level='DEBUG'] {color:var(--em-text-secondary)}
.ems-terminal-screen [data-level='WARNING'] b {color:var(--em-warning)}
.ems-terminal-screen [data-level='ERROR'] b,.ems-terminal-screen [data-level='CRITICAL'] b {color:var(--em-danger)}
.ems-error {display:flex; gap:8px; align-items:center; flex-wrap:wrap; border:1px solid var(--em-border); color:var(--em-danger); border-radius:12px; padding:8px; overflow-wrap:anywhere}
.ems-veil {position:absolute; inset:0; z-index:10; background:var(--em-overlay); backdrop-filter:blur(4px); display:flex; justify-content:flex-end; animation:ems-veil-in 200ms var(--ems-fluid) both}
.ems-veil[data-leaving] {pointer-events:none; animation:ems-veil-out 180ms var(--ems-fluid) both}
.ems-drawer {width:min(100%,470px); max-height:100%; overflow:auto; overscroll-behavior:contain; height:100%; border-left:1px solid var(--em-border-hover); padding:clamp(12px,2vw,22px); background:var(--em-elevated); box-shadow:var(--em-shadow), var(--em-rim-top); animation:ems-dock 260ms cubic-bezier(.16,1,.3,1) both; scrollbar-color:var(--em-border-hover) transparent}
.ems-drawer.wide {width:min(100%,760px)}
.ems-veil.center {position:fixed; z-index:12; align-items:center; justify-content:center; padding:12px; overflow:auto; overscroll-behavior:contain}
.ems-veil.center > .ems-drawer {flex:none; height:auto; max-height:calc(100vh - 24px); max-height:calc(100dvh - 24px); overflow:auto; overscroll-behavior:contain; width:min(100%,440px); border:1px solid var(--em-border-hover); border-radius:18px; background:var(--em-elevated); box-shadow:var(--em-shadow), var(--em-rim-top)}
.ems-veil.center > .ems-drawer.wide {width:min(100%,760px)}
/* Illustrated 8-step onboarding modal carousel. */
.ems-onboarding-backdrop {
  --onb-dark-vec: #1f2430;
  --onb-dark-halo: rgba(255,255,255,.32);
  position:fixed; inset:0; z-index:13; display:grid; place-items:center; box-sizing:border-box;
  padding:14px; background:var(--em-overlay, rgba(0,0,0,.58)); backdrop-filter:blur(6px); overflow:hidden;
}
[data-em-theme="dark"] .ems-onboarding-backdrop,
.em-console:not([data-em-theme="light"]) .ems-onboarding-backdrop {
  --onb-dark-vec: #111318;
  --onb-dark-halo: rgba(232,235,242,.58);
}
.ems-onboarding-dialog {
  width:min(calc(100vw - 24px), 540px); max-height:calc(100dvh - 24px);
  display:flex; flex-direction:column; gap:12px; padding:18px 20px; border-radius:16px;
  overflow:auto; overscroll-behavior:contain;
  background:var(--em-elevated); box-shadow:var(--em-shadow), var(--em-rim-top); animation:none;
}
.ems-onboarding-head {display:flex; flex-direction:column; gap:9px}
.ems-onboarding-top {display:flex; align-items:center; flex-wrap:wrap; gap:6px; justify-content:space-between}
.ems-onboarding-count {font-size:12px; letter-spacing:.02em; white-space:nowrap}
.ems-onboarding-group {
  display:inline-flex; align-items:center; padding:2px 8px; border-radius:999px;
  font-size:11px; line-height:1.4; font-weight:500; white-space:nowrap;
  border:1px solid var(--em-border); background:var(--em-surface); color:var(--em-text-secondary);
}
.ems-onboarding-group[data-onboarding-group="concept"] {
  border-color:color-mix(in srgb, var(--em-accent) 38%, var(--em-border));
  color:var(--em-accent);
  background:color-mix(in srgb, var(--em-accent) 10%, var(--em-surface));
}
.ems-onboarding-dots {display:flex; gap:3px; margin-inline-end:auto; flex-wrap:nowrap}
.ems-onboarding-dots .ems-button {min-width:22px; height:22px; padding:0 4px; font-size:11px; border-radius:999px; line-height:1}
.ems-onboarding-dots .ems-button[aria-current='step'] {background:var(--em-primary-bg); color:var(--em-primary-fg); border-color:transparent}
.ems-onboarding-progress {height:4px; border-radius:999px; background:var(--em-border); overflow:hidden}
.ems-onboarding-progress > i {display:block; height:100%; border-radius:999px; background:var(--em-accent); transition:width 220ms var(--ems-ease)}
.ems-onboarding-body {display:flex; flex-direction:column; gap:10px; padding:1px; flex:none; animation:onb-pop 240ms var(--ems-ease) both}
.ems-onboarding-art {
  border:1px solid var(--em-border); border-radius:13px;
  background:var(--em-canvas-bg); padding:8px; overflow:hidden;
}
.ems-onboarding-svg {width:100%; height:auto; display:block; font-family:var(--em-sans, system-ui, sans-serif)}
@keyframes onb-pop {from {opacity:0; transform:translateY(7px)} to {opacity:1; transform:translateY(0)}}
@keyframes onb-draw {from {stroke-dashoffset:100} to {stroke-dashoffset:0}}
@keyframes onb-tip {from {opacity:0} to {opacity:1}}
.ems-onboarding-svg .onb-pop {opacity:0; animation:onb-pop 340ms var(--ems-ease) var(--d, 0ms) both}
.ems-onboarding-svg .onb-draw {stroke-dasharray:100; stroke-dashoffset:100; animation:onb-draw 380ms var(--ems-ease) var(--d, 140ms) forwards}
.ems-onboarding-svg .onb-tip {opacity:0; animation:onb-tip 180ms ease-out var(--d, 340ms) forwards}
@media (prefers-reduced-motion: reduce) {
  .ems-onboarding-body, .ems-onboarding-svg .onb-pop, .ems-onboarding-svg .onb-draw, .ems-onboarding-svg .onb-tip {
    animation:none !important; opacity:1 !important; transform:none !important; stroke-dashoffset:0 !important;
  }
}
.ems-onboarding-svg .onb-card {fill:var(--em-surface); stroke:var(--em-border-hover); stroke-width:1.25}
.ems-onboarding-svg .onb-card-accent {fill:color-mix(in srgb, var(--em-accent) 10%, var(--em-surface)); stroke:color-mix(in srgb, var(--em-accent) 48%, var(--em-border)); stroke-width:1.3}
.ems-onboarding-svg .onb-card-lav {fill:color-mix(in srgb, #c9a6ff 11%, var(--em-surface)); stroke:color-mix(in srgb, #c9a6ff 55%, var(--em-border)); stroke-width:1.3}
.ems-onboarding-svg .onb-row {fill:var(--em-elevated); stroke:var(--em-border); stroke-width:1}
.ems-onboarding-svg .onb-pill-accent {fill:color-mix(in srgb, var(--em-accent) 16%, transparent); stroke:color-mix(in srgb, var(--em-accent) 48%, transparent); stroke-width:1}
.ems-onboarding-svg .onb-pill-lav {fill:rgba(201,166,255,.16); stroke:rgba(201,166,255,.5); stroke-width:1}
.ems-onboarding-svg .onb-arrow {fill:none; stroke:var(--em-accent); stroke-width:2; stroke-linecap:round}
.ems-onboarding-svg .onb-arrow-dash {fill:none; stroke:var(--em-accent); stroke-width:1.8; stroke-dasharray:4 3; stroke-linecap:round}
.ems-onboarding-svg .onb-arrow-lav {fill:none; stroke:#c9a6ff; stroke-width:2; stroke-linecap:round}
.ems-onboarding-svg .onb-line {stroke:var(--em-border-hover); stroke-width:1.4}
.ems-onboarding-svg .onb-skel {stroke:var(--em-text-weak); stroke-width:2.5; stroke-linecap:round; opacity:.45}
.ems-onboarding-svg .onb-icon-stroke {fill:none; stroke:var(--em-text-secondary); stroke-width:1.5; stroke-linecap:round; stroke-linejoin:round}
.ems-onboarding-svg .onb-axes line {stroke:var(--em-border-hover); stroke-width:1.3; stroke-dasharray:3 3}
.ems-onboarding-svg .onb-origin {fill:var(--em-text-secondary)}
.ems-onboarding-svg .onb-dark-halo {stroke:var(--onb-dark-halo); stroke-width:6.2; stroke-linecap:round}
.ems-onboarding-svg .onb-graph-mini line, .ems-onboarding-svg .onb-graph-edges line {stroke:var(--em-border-hover); stroke-width:1.4}
.ems-onboarding-svg .onb-title {fill:var(--em-text-primary); font-size:12px; font-weight:600}
.ems-onboarding-svg .onb-card-text {fill:var(--em-text-primary); font-size:11.5px; font-weight:500}
.ems-onboarding-svg .onb-label {fill:var(--em-text-secondary); font-size:11.5px}
.ems-onboarding-svg .onb-sub {fill:var(--em-text-secondary); font-size:10.5px}
.ems-onboarding-svg .onb-axis-label {fill:var(--em-text-weak); font-size:10px; font-family:var(--em-mono, monospace)}
.ems-onboarding-svg .onb-mono-accent {fill:var(--em-accent); font-size:10.5px; font-weight:600; font-family:var(--em-mono, monospace)}
.ems-onboarding-svg .onb-mono-lav {fill:#c9a6ff; font-size:10.5px; font-weight:600; font-family:var(--em-mono, monospace)}
.ems-onboarding-svg .onb-badge-lav {font-size:10px; font-weight:600}
.ems-onboarding-svg .onb-vec-label {font-size:11.5px; font-weight:600}
.ems-onboarding-svg .onb-vec-dark {fill:var(--em-text-primary); font-size:11.5px; font-weight:600}
.ems-onboarding-dialog h2 {margin:2px 0 0; font-size:clamp(15.5px,2vw,18px); line-height:1.3; font-weight:600}
.ems-onboarding-lead {margin:0; font-size:13.5px; line-height:1.6; color:var(--em-text-secondary)}
.ems-onboarding-actions,.ems-onboarding-actions > div {display:flex; flex-wrap:wrap; justify-content:space-between; gap:6px; align-items:center}
.ems-onboarding-actions {padding-top:8px; border-top:1px solid var(--em-border)}
.ems-onboarding-actions .ems-button {white-space:nowrap; text-align:center}
.ems-dialog-actions {display:flex; justify-content:flex-end; gap:7px}
/* Exit mirrors the entrance; the dialog defers its close callback until this
   animation's animationend, so the panel is never torn down mid-flight. */
.ems-veil[data-leaving] > .ems-drawer {animation:ems-undock 180ms cubic-bezier(.4,0,1,1) both}
.ems-veil.center[data-leaving] > .ems-drawer {animation-name:ems-undock-center}
@keyframes ems-dock {from {opacity:0;transform:translate3d(24px,0,0)} to {opacity:1;transform:translate3d(0,0,0)}}
@keyframes ems-undock {from {opacity:1;transform:translate3d(0,0,0)} to {opacity:0;transform:translate3d(24px,0,0)}}
@keyframes ems-undock-center {from {opacity:1;transform:scale(1)} to {opacity:0;transform:scale(.97)}}
@keyframes ems-veil-in {from {opacity:0} to {opacity:1}}
@keyframes ems-veil-out {from {opacity:1} to {opacity:0}}
.ems-drawer-head {border-bottom:1px solid var(--em-border); padding-bottom:10px}
.ems-drawer h3 {margin:12px 0 5px; font-size:13px}
.ems-document {background:var(--em-surface); border:1px solid var(--em-border); border-radius:12px; padding:10px 12px; margin:0 0 10px; white-space:pre-wrap; overflow-wrap:anywhere}
.ems-edit {display:grid; gap:10px; margin:12px 0}
.ems-edit label {display:grid; gap:5px; font-weight:600}
.ems-edit textarea {width:100%; min-width:0; resize:vertical; padding:10px 12px; border:1px solid var(--em-border); border-radius:12px; background:var(--em-surface); color:var(--em-text-primary); font:13px/1.55 var(--em-mono); color-scheme:inherit}
.ems-edit-actions {display:flex; justify-content:flex-end; gap:7px; flex-wrap:wrap}
.ems-history {margin:10px 0; display:grid; gap:5px}
.ems-drawer .emc-body-in,.ems-drawer .emg-page {margin:0; padding:0; width:100%; max-width:none}
.ems-drawer .emc-section,.ems-drawer .emg-card {min-width:0}
.ems-drawer .emc-grid,.ems-drawer .emg-grid {grid-template-columns:repeat(auto-fit,minmax(min(100%,170px),1fr))}
.ems-workspace .emc-modal-backdrop,.ems-workspace .emg-modal-backdrop {z-index:11}
.ems-select {position:relative; display:inline-block; justify-self:start; width:fit-content; max-width:100%; color-scheme:inherit}
.ems-select:has(.ems-select-list) {z-index:5}
.ems-select > button {min-width:90px; justify-content:space-between}
.ems-select-field {display:block; width:100%; justify-self:stretch}
.ems-select-field > button {width:100%; min-width:0; min-height:34px; padding:8px 10px; border-radius:10px; background:var(--em-canvas-bg); color:var(--em-text-primary); font:400 13px/1.45 var(--em-mono); transition:border-color 150ms,box-shadow 150ms,background-color 150ms}
.ems-select-field > button:hover:not(:disabled) {transform:none; background:var(--em-faint)}
.ems-select-field > button:focus-visible {outline:none; border-color:var(--em-border-hover); box-shadow:0 0 0 2px color-mix(in srgb,var(--em-accent) 18%,transparent)}
.ems-select-text {flex:1 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; text-align:left}
.ems-select-caret {flex:none; color:var(--em-text-secondary); font-size:11px; line-height:1}
.ems-subcard:has(.ems-select-list), .ems-field:has(.ems-select-list), .ems-advanced:has(.ems-select-list) {position:relative; z-index:4}
.ems-collapsible:has(.ems-select-list) {overflow:visible}
@keyframes ems-pop-in {from {opacity:0; transform:translateY(-4px) scale(.98)} to {opacity:1; transform:translateY(0) scale(1)}}
.ems-select-list {position:absolute; z-index:4; top:calc(100% + 5px); inset-inline-start:0; min-width:100%; width:max-content; max-width:min(280px,80vw); max-height:240px; overflow:auto; display:grid; gap:2px; padding:8px; border:1px solid var(--em-border-hover); background:var(--em-elevated); border-radius:12px; box-shadow:var(--em-shadow), var(--em-rim-top); color-scheme:inherit; isolation:isolate; transform-origin:top left; animation:ems-pop-in 150ms cubic-bezier(.22,1,.36,1)}
.ems-select-list[data-side='up'] {top:auto; bottom:calc(100% + 5px); transform-origin:bottom left}
.ems-select-pill {position:absolute; left:0; top:0; z-index:0; width:0; height:0; pointer-events:none; border:1px solid color-mix(in srgb,var(--em-border-hover) 70%,transparent); border-radius:8px; background:color-mix(in srgb,var(--em-primary-bg) 8%,transparent); box-shadow:inset 0 1px 0 color-mix(in srgb,var(--em-text-primary) 8%,transparent); opacity:0; transform:translate3d(0,0,0)}
.ems-select-pill[data-on] {opacity:1; transition:transform 300ms var(--ems-spring), width 300ms var(--ems-spring), height 300ms var(--ems-spring), opacity 140ms var(--ems-fluid)}
.ems-select-list > button {position:relative; z-index:1; border-radius:8px; justify-content:start; white-space:normal; text-align:left; border-color:transparent; background:transparent; transition:color 150ms}
.ems-select-list > button:hover:not(:disabled), .ems-select-list > button:focus-visible {border-color:transparent; background:transparent; transform:none}
.ems-select-list > button[aria-pressed='true'] {border-color:transparent; background:transparent; font-weight:600}
.ems-pref-tools {display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin:7px 0 2px}
.ems-settings-bar {display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; flex:none; padding-inline:20px}
.ems-settings-tools {display:flex; align-items:center; gap:8px; flex-wrap:wrap}
.ems-pref-actions {display:flex; gap:6px; margin-inline-start:auto}
.ems-pref-row {display:grid; grid-template-columns:minmax(0,1fr) 0; transition:grid-template-columns 150ms var(--ems-fluid)}
.ems-pref-selecting .ems-pref-row {grid-template-columns:minmax(0,1fr) 32px}
.ems-pref-row > .ems-pref {height:100%; min-width:0}
.ems-pref-check {justify-self:center; align-self:center; width:16px; max-width:100%; height:16px; margin:0; accent-color:var(--em-primary-bg); cursor:pointer}
.ems-pref-danger:hover:not(:disabled) {color:var(--em-danger); border-color:color-mix(in srgb,var(--em-danger) 45%,var(--em-border))}
@media (prefers-reduced-motion:reduce) {.ems-pref-row {transition:none}}
.ems-budget {padding-block-end:calc(clamp(13px,2vw,23px) + 4px)}
.ems-budget > .ems-error {margin-block-end:12px}
.ems-budget > .ems-edit-actions {margin-block-start:8px; padding-block:4px}
.ems-budget-grid {display:grid; gap:8px; grid-template-columns:repeat(auto-fit,minmax(min(100%,150px),1fr)); margin:9px 0}
.ems-budget-field {display:grid; gap:4px; min-width:0; padding:8px; border:1px solid var(--em-border); border-radius:12px; background:var(--em-surface)}
.ems-budget-field > span {font:11px/1.4 var(--em-mono); color:var(--em-text-secondary); overflow-wrap:anywhere}
.ems-budget-field > input {width:100%; min-width:0; padding:5px 8px; border:1px solid var(--em-border); border-radius:8px; background:var(--em-canvas-bg); color:var(--em-text-primary); font:13px/1.4 var(--em-mono); color-scheme:inherit}
.ems-budget-field > .ems-dim {font:10px/1.4 var(--em-mono)}
.ems-dream > .ems-dim {display:block; margin:7px 0}
.ems-dream > h3 {margin:14px 0 6px; font-size:13px}
.ems-dream-status {display:inline-flex; align-items:center; border:1px solid var(--em-border); border-radius:999px; padding:2px 8px; font:11px/1.5 var(--em-mono); color:var(--em-text-secondary); white-space:nowrap}
.ems-dream-status[data-status='pending'],.ems-dream-status[data-status='proposed'],.ems-dream-status[data-status='paused'],.ems-dream-status[data-status='partial'] {color:var(--em-warning); border-color:color-mix(in srgb,var(--em-warning) 42%,var(--em-border))}
.ems-dream-status[data-status='human_confirmed'],.ems-dream-status[data-status='deep_verified'],.ems-dream-status[data-status='ok'],.ems-dream-status[data-status='enabled'] {color:var(--em-success); border-color:color-mix(in srgb,var(--em-success) 42%,var(--em-border))}
.ems-dream-status[data-status='error'],.ems-dream-status[data-status='detached'],.ems-dream-status[data-status='cancelled'] {color:var(--em-danger); border-color:color-mix(in srgb,var(--em-danger) 42%,var(--em-border))}
.ems-dream-table {display:grid; gap:4px; overflow-x:auto; padding-bottom:3px}
.ems-dream-table-head,.ems-dream-table-row {display:grid; grid-template-columns:minmax(90px,1.2fr) repeat(5,minmax(72px,1fr)); gap:8px; align-items:center; min-width:640px; padding:7px 9px; border:1px solid var(--em-border); border-radius:10px; background:var(--em-surface); font:11px/1.5 var(--em-mono)}
.ems-dream-table-head {border-color:transparent; background:transparent; color:var(--em-text-secondary); font-size:10px; text-transform:uppercase; letter-spacing:.06em}
.ems-dream-table-row strong {font-weight:600; overflow-wrap:anywhere}
.ems-dream-bar {display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-top:14px}
.ems-dream-bar > h3 {margin:0; flex:1; min-width:100px}
.ems-dream-list {display:grid; gap:5px; margin:8px 0}
.ems-dream-row {display:grid; gap:5px; width:100%; text-align:left; border:1px solid var(--em-border); border-radius:12px; padding:8px 10px; background:var(--em-surface); color:inherit; font:inherit}
button.ems-dream-row {cursor:pointer; transition:border-color 150ms,transform 150ms var(--ems-ease)}
button.ems-dream-row:hover {border-color:var(--em-border-hover); transform:translateY(-1px)}
.ems-dream-row-main {display:flex; align-items:center; gap:6px 8px; flex-wrap:wrap; min-width:0}
.ems-dream-row-main strong {font-weight:600}
.ems-dream-row-text {white-space:pre-wrap; overflow-wrap:anywhere; font-size:13px; line-height:1.55}
.ems-dream-row-foot {display:flex; align-items:center; gap:6px 10px; flex-wrap:wrap}
.ems-dream-claim .ems-dim {margin:0}
.ems-dream > .ems-chips {margin-bottom:8px}
.ems-dream .ems-chips > button {padding:4px 9px}
.ems-dream-text {white-space:pre-wrap; overflow-wrap:anywhere; border:1px solid var(--em-border); border-radius:12px; padding:10px 12px; margin:10px 0; background:var(--em-surface); font-size:14px; line-height:1.6}
.ems-dream-fields {display:grid; gap:8px; grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr)); margin:10px 0}
.ems-dream-wide {grid-column:1/-1}
.ems-dream-field {display:grid; gap:4px; min-width:0; font-weight:600}
.ems-dream-field input,.ems-dream-field textarea,.ems-dream-edit textarea,.ems-dream-proposal input:not([type='checkbox']) {width:100%; min-width:0; padding:7px 9px; border:1px solid var(--em-border); border-radius:10px; background:var(--em-canvas-bg); color:var(--em-text-primary); font:13px/1.45 var(--em-mono); color-scheme:inherit}
.ems-dream-field textarea,.ems-dream-edit textarea {resize:vertical; padding:9px 10px}
.ems-dream-toggle {display:flex; align-items:center; gap:7px; margin:4px 0 8px}
.ems-dream-toggle input {accent-color:var(--em-primary-bg)}
.ems-dream-flags {display:flex; gap:6px 14px; flex-wrap:wrap; margin:8px 0}
.ems-dream-flags label {display:inline-flex; align-items:center; gap:6px; cursor:pointer}
.ems-dream-flags input {accent-color:var(--em-primary-bg)}
.ems-dream-advanced {margin:9px 0; border:1px solid var(--em-border); border-radius:12px; padding:8px 10px; background:var(--em-surface)}
.ems-dream-advanced summary {cursor:pointer; font-weight:600}
.ems-dream-estimate {display:grid; gap:5px; margin:10px 0; padding:9px 10px; border:1px solid var(--em-border); border-radius:12px; background:var(--em-surface); font:11px/1.6 var(--em-mono)}
.ems-dream-actions {display:flex; gap:7px; flex-wrap:wrap; margin:10px 0}
.ems-dream-metrics {margin:8px 0 10px; grid-template-columns:repeat(auto-fit,minmax(92px,1fr))}
.ems-dream-metrics strong {font-size:clamp(14px,2vw,22px)}
.ems-dream-metrics .ems-dim {font-size:11px}
.ems-dream-proposals {display:grid; gap:8px; margin:8px 0}
.ems-dream-proposal {display:grid; gap:6px; border:1px solid var(--em-border); border-radius:12px; padding:9px 10px; background:var(--em-surface)}
.ems-dream-check {display:flex; align-items:center; gap:7px; cursor:pointer}
.ems-dream-check input {width:16px; height:16px; accent-color:var(--em-primary-bg)}
.ems-dream-diff {margin:0; padding:9px 10px; border-radius:10px; background:var(--ems-inset); border:1px solid var(--em-border); font:11px/1.55 var(--em-mono); white-space:pre-wrap; overflow-wrap:anywhere; max-height:220px; overflow:auto}
.ems-dream-doc-diff {max-height:320px; padding:8px 0}
.ems-dream-diff-line {display:block; padding:0 10px; white-space:pre-wrap; overflow-wrap:anywhere}
.ems-dream-diff-add {background:color-mix(in srgb,var(--em-success,#2f9e44) 16%,transparent); color:var(--em-success,#2b8a3e)}
.ems-dream-diff-del {background:color-mix(in srgb,var(--em-danger,#e03131) 15%,transparent); color:var(--em-danger,#c92a2a)}
.ems-dream-diff-hunk {color:var(--em-text-secondary); opacity:0.85}
.ems-dream-edit {display:grid; gap:4px; font-weight:600; margin-top:4px}
.ems-dream-peek {margin-top:8px}
.ems-dream-points {margin:6px 0 10px; padding-left:18px; display:grid; gap:4px; line-height:1.55}
.ems-dream-wrap {width:min(100%,1330px); margin-inline:auto; display:grid; gap:12px}
.ems-dream-top {display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap}
.ems-dream-top-actions {display:flex; align-items:center; gap:7px; flex-wrap:wrap}
.ems-dream-capsule {display:inline-flex; align-items:center; gap:7px; border:1px solid var(--em-border); border-radius:999px; padding:5px 11px; background:var(--em-panel); color:var(--em-text-secondary); font:11px/1.4 var(--em-mono)}
.ems-dream-capsule[data-state='ok'] {color:var(--em-success); border-color:color-mix(in srgb,var(--em-success) 42%,var(--em-border))}
.ems-dream-capsule[data-state='warn'] {color:var(--em-warning); border-color:color-mix(in srgb,var(--em-warning) 42%,var(--em-border))}
.ems-dream-capsule[data-state='off'] {color:var(--em-text-secondary)}
.ems-dream-capsule[data-state='error'] {color:var(--em-danger); border-color:color-mix(in srgb,var(--em-danger) 42%,var(--em-border))}
/* Border shimmer is mounted only while edge judging or Dreaming is actually running. */
@keyframes ems-border-flow {from {background-position:200% 0} to {background-position:-200% 0}}
.ems-dream-capsule[data-running], .ems-identity > .ems-button[data-running], .ems-command[data-running] {position:relative; border-color:transparent}
.ems-dream-capsule[data-running]::after, .ems-identity > .ems-button[data-running]::after, .ems-command[data-running]::after {content:''; position:absolute; inset:-1px; border-radius:inherit; padding:1px; pointer-events:none; background:linear-gradient(100deg,transparent 20%,color-mix(in srgb,var(--em-success) 78%,transparent) 50%,transparent 80%) border-box; background-size:220% 100%; background-repeat:no-repeat; mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0); mask-composite:exclude; animation:ems-border-flow 2.4s linear infinite}
.ems-dream-notice {justify-content:space-between; background:var(--em-panel); margin-top:8px}
.ems-dream-bento {grid-template-columns:minmax(0,1.15fr) minmax(0,.85fr); align-items:start; gap:var(--ems-gap)}
.ems-dream-filters {display:flex; align-items:center; gap:7px; flex-wrap:wrap; margin-bottom:9px}
.ems-dream-bulk-actions {display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin-inline-start:auto}
.ems-dream-row-actions {display:flex; align-items:center; gap:6px; flex-wrap:wrap; padding-top:2px}
.ems-dream-empty {border:1px dashed var(--em-border); border-radius:12px; padding:12px; text-align:center; color:var(--em-text-secondary); font-size:12px}
.ems-dream-open {margin-left:auto; color:var(--em-text-secondary); font:11px var(--em-mono)}
.ems-dream-incremental-notice,.ems-dream-incremental-error {margin:0}
.ems-dream-reject {display:grid; gap:8px; margin:8px 0; padding:9px 10px; border:1px solid color-mix(in srgb,var(--em-warning) 42%,var(--em-border)); border-radius:12px; background:var(--em-surface)}
.ems-dream-reply {display:grid; gap:5px; margin:8px 0; padding:9px 10px; border:1px solid var(--em-border); border-radius:12px; background:var(--em-surface)}
.ems-dream-reply > strong {font-size:12px; color:var(--em-text-secondary)}
.ems-dream-revise {display:grid; gap:8px; margin:9px 0}
.ems-dream-revise .ems-edit-actions {margin:0}
.ems-conversation {margin:9px 0; border:1px solid var(--em-border); border-radius:12px; padding:8px 10px; background:var(--em-panel)}
.ems-conversation summary {cursor:pointer; font-weight:600; font-size:12px}
.ems-conversation[open] summary {margin-bottom:8px}
.ems-conversation-list {display:grid; gap:7px}
.ems-conversation-msg {display:grid; gap:5px; min-width:0; padding:7px 9px; border:1px solid var(--em-border); border-radius:10px; background:var(--em-surface)}
.ems-conversation-msg[data-role='system'] {border-style:dashed; background:var(--ems-inset)}
.ems-conversation-msg[data-role='user'] {border-color:color-mix(in srgb,var(--em-accent) 40%,var(--em-border))}
.ems-conversation-head {display:flex; align-items:center; gap:6px; flex-wrap:wrap; font-size:11px}
.ems-conversation-head strong {font:600 11px/1.4 var(--em-mono); color:var(--em-text-secondary); letter-spacing:.04em}
.ems-conversation-block {display:grid; gap:3px; min-width:0}
.ems-conversation-text {white-space:pre-wrap; overflow-wrap:anywhere; font-size:12.5px; line-height:1.55}
.ems-conversation-reasoning {color:var(--em-text-secondary); font-size:12px}
.ems-conversation-call {display:grid; gap:3px; min-width:0}
.ems-conversation-call > span {font-size:11px; color:var(--em-text-secondary)}
.ems-conversation-args {max-height:160px}
.ems-conversation-empty {padding:7px 2px; font-size:12px}
.ems-provider-advanced .ems-field {margin:0 0 6px}
.ems-provider-advanced-json {min-height:132px; font:11px/1.55 var(--em-mono)}
.ems-subcard {border:1px solid var(--em-border); border-radius:13px; padding:12px; background:var(--em-surface); margin:0 0 10px; min-width:0}
.ems-subcard-head {display:flex; align-items:flex-start; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-bottom:10px}
.ems-subcard-head h3 {margin:2px 0 0; font-size:14px; line-height:1.3}
.ems-subcard-head-right {display:flex; align-items:center; gap:8px; flex-wrap:wrap}
.ems-status-pill {display:inline-flex; align-items:center; gap:6px; min-height:26px; padding:3px 10px; border-radius:999px; border:1px solid var(--em-border); background:var(--em-panel); font:500 11.5px/1.2 var(--em-sans,inherit); color:var(--em-text-secondary); white-space:nowrap; max-width:100%}
.ems-status-pill[data-on] {border-color:color-mix(in srgb,var(--em-success) 38%,var(--em-border)); background:color-mix(in srgb,var(--em-success) 9%,var(--em-panel)); color:var(--em-text-primary)}
.ems-status-pill-label {font-weight:600}
.ems-status-pill-val {font:11px/1.2 var(--em-mono); color:var(--em-text-primary); background:color-mix(in srgb,var(--em-text-primary) 8%,transparent); border-radius:999px; padding:1px 6px; overflow:hidden; text-overflow:ellipsis; max-width:200px}
.ems-status-pill-note {font-size:11px; color:var(--em-text-secondary)}
.ems-toggle-pill {position:relative; display:inline-flex; align-items:center; gap:7px; min-height:26px; padding:2px 9px 2px 4px; border-radius:999px; border:1px solid var(--em-border); background:var(--em-panel); font:500 11.5px/1.2 var(--em-sans,inherit); color:var(--em-text-secondary); cursor:pointer; user-select:none; white-space:nowrap; transition:border-color 150ms,background-color 150ms,color 150ms}
.ems-toggle-pill[data-on] {border-color:color-mix(in srgb,var(--em-success) 38%,var(--em-border)); background:color-mix(in srgb,var(--em-success) 9%,var(--em-panel)); color:var(--em-text-primary)}
.ems-toggle-pill:hover {border-color:var(--em-border-hover)}
.ems-toggle-pill:has(.ems-toggle-input:focus-visible) {outline:2px solid var(--em-accent); outline-offset:2px}
.ems-toggle-input {position:absolute; width:1px; height:1px; opacity:0; pointer-events:none; margin:0}
.ems-toggle-track {position:relative; width:28px; height:16px; border-radius:999px; background:color-mix(in srgb,var(--em-text-primary) 16%,transparent); transition:background-color 180ms ease; flex:none}
.ems-toggle-track::after {content:''; position:absolute; top:2px; left:2px; width:12px; height:12px; border-radius:50%; background:var(--em-text-secondary); transition:transform 180ms var(--ems-spring),background-color 180ms ease}
.ems-toggle-pill[data-on] .ems-toggle-track {background:color-mix(in srgb,var(--em-success) 35%,transparent)}
.ems-toggle-pill[data-on] .ems-toggle-track::after {transform:translateX(12px); background:var(--em-success)}
.ems-node-stack {display:grid; gap:7px}
.ems-node-row {position:relative; display:flex; align-items:center; gap:8px; border:1px solid var(--em-border); border-radius:13px; background:var(--em-panel); padding:7px 10px; overflow:hidden; transition:border-color 150ms,background-color 150ms,opacity 160ms,transform 150ms}
.ems-node-row:hover {border-color:var(--em-border-hover); background:var(--em-surface)}
.ems-node-row.dragging {opacity:.45}
.ems-node-row.drag-over {border-color:var(--em-accent); box-shadow:0 0 0 2px color-mix(in srgb,var(--em-accent) 22%,transparent)}
.ems-node-row.is-disabled {opacity:.58; filter:saturate(.25); border-style:dashed}
.ems-node-row.is-disabled:hover,.ems-node-row.is-disabled:focus-within {opacity:.9; filter:saturate(.65)}
.ems-drag-handle {cursor:grab; color:var(--em-text-weak); font:600 12px/1 var(--em-mono); user-select:none; padding:2px; flex:none}
.ems-drag-handle:active {cursor:grabbing}
.ems-node-rank {display:inline-flex; align-items:center; justify-content:center; width:22px; height:22px; border-radius:999px; background:var(--em-surface); border:1px solid var(--em-border); font:600 11px/1 var(--em-mono); color:var(--em-text-secondary); flex:none}
.ems-node-rank.muted {border-style:dashed; color:var(--em-text-weak)}
.ems-node-main {appearance:none; border:0; background:none; color:inherit; text-align:left; flex:1 1 auto; min-width:0; display:grid; gap:2px; padding:2px 0; cursor:pointer}
.ems-node-title {display:flex; align-items:center; gap:7px; min-width:0}
.ems-node-title strong {font-size:13px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap}
.ems-node-badge {display:inline-flex; align-items:center; gap:5px; padding:1px 7px; border-radius:999px; border:1px solid var(--em-border); background:var(--em-surface); font:600 10px/1.3 var(--em-mono); color:var(--em-text-secondary); flex:none}
.ems-node-badge.strong {border-color:color-mix(in srgb,var(--em-accent) 45%,var(--em-border)); color:var(--em-accent); background:color-mix(in srgb,var(--em-accent) 12%,transparent)}
.ems-node-slide {display:flex; align-items:center; gap:6px; flex:none; max-width:0; opacity:0; overflow:hidden; transform:translateX(12px); pointer-events:none; transition:max-width 180ms ease,opacity 160ms ease,transform 180ms ease}
.ems-node-row:hover .ems-node-slide,.ems-node-row:focus-within .ems-node-slide {max-width:220px; opacity:1; transform:translateX(0); pointer-events:auto}
@media (hover:none) {.ems-node-slide {max-width:220px; opacity:1; transform:translateX(0); pointer-events:auto}}
.ems-node-divider {display:flex; align-items:center; gap:8px; margin:6px 0 2px; font:600 11px/1 var(--em-mono); color:var(--em-text-weak)}
.ems-node-divider::after {content:''; flex:1; height:1px; background:var(--em-border)}
.ems-field-label {display:block; font:600 11px/1.4 var(--em-mono); color:var(--em-text-secondary); letter-spacing:.04em; margin-bottom:5px}
.ems-form-grid {display:grid; gap:10px; grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr)); align-items:end}
.ems-field {display:grid; gap:5px; min-width:0; font-size:12px; font-weight:600}
.ems-field > span {font:11px/1.4 var(--em-mono); color:var(--em-text-secondary)}
.ems-field-wide {grid-column:1/-1}
.ems-input {appearance:none; width:100%; min-width:0; padding:8px 10px; border:1px solid var(--em-border); border-radius:10px; background:var(--em-canvas-bg); color:var(--em-text-primary); font:13px/1.45 var(--em-mono); color-scheme:inherit}
.ems-input::placeholder {color:var(--em-text-weak)}
.ems-input:focus {outline:none; border-color:var(--em-border-hover); box-shadow:0 0 0 2px color-mix(in srgb,var(--em-accent) 18%,transparent)}
.ems-textarea {resize:vertical; min-height:72px; line-height:1.55}
.ems-check {display:flex; align-items:center; gap:8px; min-width:0; width:fit-content; max-width:100%; font-weight:600; cursor:pointer}
.ems-check-wide {grid-column:1/-1}
.ems-check-input {width:16px; height:16px; margin:0; accent-color:var(--em-primary-bg); cursor:pointer}
.ems-form-note {margin-top:6px}
.ems-form-actions {display:flex; justify-content:flex-end; gap:7px; flex-wrap:wrap; margin-top:10px}
.ems-advanced {margin:9px 0; border:1px solid var(--em-border); border-radius:12px; padding:0; background:var(--em-panel); transition:border-color 150ms}
.ems-advanced:hover {border-color:var(--em-border-hover)}
.ems-advanced > summary {list-style:none; display:flex; align-items:center; gap:7px; padding:9px 11px; cursor:pointer; font:600 12px/1.4 var(--em-sans,inherit); user-select:none; border-radius:12px}
.ems-advanced > summary::-webkit-details-marker {display:none}
.ems-advanced > summary::before {content:'▸'; display:inline-flex; align-items:center; justify-content:center; width:12px; font-size:10px; color:var(--em-text-secondary); flex:none; transition:transform 220ms cubic-bezier(.22,1,.36,1)}
.ems-advanced > summary:hover {background:color-mix(in srgb,var(--em-text-primary) 4%,transparent)}
.ems-advanced[open] > summary::before {transform:rotate(90deg)}
.ems-advanced > :not(summary) {margin-inline:11px; margin-bottom:11px}
@supports (interpolate-size: allow-keywords) {
  .ems-advanced {interpolate-size:allow-keywords}
  .ems-advanced::details-content {height:0; opacity:0; overflow:clip; transition:height 220ms cubic-bezier(.22,1,.36,1), opacity 180ms ease, content-visibility 220ms allow-discrete}
  .ems-advanced[open]::details-content {height:auto; opacity:1}
  .ems-advanced[open]:has(.ems-select-list)::details-content {overflow:visible}
}
.ems-collapsible {margin:9px 0; border:1px solid var(--em-border); border-radius:12px; background:var(--em-panel); overflow:hidden; transition:border-color 150ms}
.ems-collapsible:hover {border-color:var(--em-border-hover)}
.ems-collapsible-trigger {appearance:none; border:0; background:none; color:inherit; width:100%; display:flex; align-items:center; gap:7px; padding:9px 11px; cursor:pointer; font:600 12px/1.4 var(--em-sans,inherit); text-align:left}
.ems-collapsible-trigger:hover {background:color-mix(in srgb,var(--em-text-primary) 4%,transparent)}
.ems-collapsible-caret {display:inline-flex; align-items:center; justify-content:center; width:12px; font-size:10px; color:var(--em-text-secondary); flex:none; transition:transform 220ms cubic-bezier(.22,1,.36,1)}
.ems-collapsible[data-open='true'] > .ems-collapsible-trigger > .ems-collapsible-caret {transform:rotate(90deg)}
.ems-collapsible-title {flex:1 1 auto; min-width:0; display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap}
.ems-collapsible-panel {display:grid; grid-template-rows:0fr; opacity:0; transition:grid-template-rows 240ms cubic-bezier(.22,1,.36,1), opacity 180ms ease}
.ems-collapsible[data-open='true'] > .ems-collapsible-panel {grid-template-rows:1fr; opacity:1}
.ems-collapsible-inner {min-height:0; overflow:hidden}
.ems-collapsible-content {padding:0 11px 11px}
.ems-collapsible[data-open='true'][data-settled='true'],
.ems-collapsible[data-open='true'][data-settled='true'] > .ems-collapsible-panel > .ems-collapsible-inner {overflow:visible}
.ems-local-decision {margin-top:12px}
.ems-local-decision-body {display:grid; gap:6px; min-width:0}
.ems-install-btn:disabled {opacity:.45; filter:saturate(.2); cursor:not-allowed; pointer-events:none}
.ems-install-progress {margin-top:10px; display:grid; gap:6px}
.ems-install-bar {height:6px; border-radius:999px; background:var(--em-inset); border:1px solid var(--em-border); overflow:hidden}
.ems-install-bar > i {display:block; height:100%; border-radius:999px; background:var(--em-accent); transition:width 220ms ease}
.ems-dream-settings-card {transition:border-color 180ms,box-shadow 180ms}
.ems-dream-settings-card[data-focused] {border-color:color-mix(in srgb,var(--em-accent) 55%,var(--em-border)); box-shadow:0 0 0 3px color-mix(in srgb,var(--em-accent) 14%,transparent)}
.ems-dream-settings-card > .ems-error {margin:8px 0}
.ems-dream-sched-box {margin-top:12px; padding:12px 13px; border:1px solid var(--em-border); border-radius:14px; background:color-mix(in srgb,var(--em-surface) 72%,transparent); display:grid; gap:10px; transition:border-color 200ms var(--ems-fluid), background-color 200ms var(--ems-fluid)}
.ems-dream-sched-box:hover {border-color:var(--em-border-hover)}
.ems-dream-sched-head {display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap}
.ems-dream-sched-head > div:first-child {display:grid; gap:2px; min-width:0}
.ems-dream-sched-head strong {font-size:13px; font-weight:650}
.ems-dream-sched-body {display:grid; gap:10px; min-width:0}
.ems-dream-sched-subhead {display:flex; align-items:center; gap:8px; flex-wrap:wrap}
.ems-dream-sched-row {display:grid; grid-template-columns:minmax(0,1fr) minmax(120px,160px); gap:10px; align-items:end}
@media(max-width:560px) {.ems-dream-sched-row {grid-template-columns:minmax(0,1fr)}}
.ems-dream-panel-swap {animation:ems-panel-in 280ms var(--ems-fluid) both}
@keyframes ems-panel-in {from {opacity:0; transform:translate3d(0,6px,0)} to {opacity:1; transform:translate3d(0,0,0)}}
.ems-dream-collapse {display:grid; grid-template-rows:0fr; opacity:0; transition:grid-template-rows 300ms var(--ems-fluid), opacity 220ms ease}
.ems-dream-collapse[data-open] {grid-template-rows:1fr; opacity:1}
.ems-dream-collapse-inner {min-height:0; overflow:hidden}
.ems-dream-collapse[data-open] > .ems-dream-collapse-inner {padding-top:2px}
.ems-dream-formula {display:flex; align-items:center; flex-wrap:wrap; gap:6px; padding:7px 10px; border:1px dashed var(--em-border); border-radius:10px; background:var(--em-inset); font:11px/1.4 var(--em-mono)}
.ems-dream-formula code {padding:2px 6px; border-radius:6px; background:var(--em-panel); border:1px solid var(--em-border); color:var(--em-text-primary)}
.ems-weekday-strip {display:flex; flex-wrap:wrap; gap:5px}
.ems-weekday-pill {appearance:none; min-width:34px; height:32px; padding:0 9px; border:1px solid var(--em-border); border-radius:999px; background:var(--em-surface); color:var(--em-text-secondary); font:600 12px/1 var(--em-sans); cursor:pointer; transition:transform 180ms var(--ems-spring), background-color 180ms, border-color 180ms, color 180ms, box-shadow 180ms}
.ems-weekday-pill:hover:not(:disabled) {border-color:var(--em-border-hover); transform:translate3d(0,-1px,0)}
.ems-weekday-pill:active:not(:disabled) {transform:scale(.93)}
.ems-weekday-pill[data-on] {background:var(--em-primary-bg); color:var(--em-primary-fg); border-color:color-mix(in srgb,var(--em-primary-bg) 82%,var(--em-border)); box-shadow:0 2px 6px rgba(0,0,0,.18)}
.ems-cal {display:grid; gap:7px; padding:10px; border:1px solid var(--em-border); border-radius:12px; background:var(--em-panel); max-width:360px}
.ems-cal-head {display:flex; align-items:center; justify-content:space-between; gap:6px}
.ems-cal-head-right {display:flex; align-items:center; gap:4px}
.ems-cal-title {font:600 12.5px/1.2 var(--em-mono); letter-spacing:.02em}
.ems-cal-nav,.ems-cal-today,.ems-cal-clear {appearance:none; border:1px solid var(--em-border); border-radius:8px; background:var(--em-surface); color:var(--em-text-primary); cursor:pointer; transition:transform 160ms var(--ems-spring), border-color 140ms, background-color 140ms}
.ems-cal-nav {width:26px; height:24px; display:inline-flex; align-items:center; justify-content:center; font-size:14px; line-height:1; padding:0}
.ems-cal-today,.ems-cal-clear {padding:3px 8px; font:11px/1.3 var(--em-sans)}
.ems-cal-nav:hover:not(:disabled),.ems-cal-today:hover:not(:disabled),.ems-cal-clear:hover:not(:disabled) {border-color:var(--em-border-hover); background:var(--ems-faint)}
.ems-cal-nav:active:not(:disabled),.ems-cal-today:active:not(:disabled),.ems-cal-clear:active:not(:disabled) {transform:scale(.94)}
.ems-cal-dow {display:grid; grid-template-columns:repeat(7,minmax(0,1fr)); gap:3px; text-align:center; font:10.5px/1.4 var(--em-mono); color:var(--em-text-secondary)}
.ems-cal-grid {display:grid; grid-template-columns:repeat(7,minmax(0,1fr)); gap:3px}
.ems-cal-grid.is-slide-left {animation:ems-cal-slide-left 220ms var(--ems-fluid) both}
.ems-cal-grid.is-slide-right {animation:ems-cal-slide-right 220ms var(--ems-fluid) both}
@keyframes ems-cal-slide-left {from {opacity:0; transform:translate3d(14px,0,0)} to {opacity:1; transform:translate3d(0,0,0)}}
@keyframes ems-cal-slide-right {from {opacity:0; transform:translate3d(-14px,0,0)} to {opacity:1; transform:translate3d(0,0,0)}}
.ems-cal-day {appearance:none; height:30px; border:1px solid transparent; border-radius:8px; background:transparent; color:var(--em-text-secondary); font:11.5px/1 var(--em-mono); font-variant-numeric:tabular-nums; cursor:pointer; display:inline-flex; align-items:center; justify-content:center; transition:transform 160ms var(--ems-spring), background-color 150ms, border-color 150ms, color 150ms}
.ems-cal-day:hover:not(:disabled) {border-color:var(--em-border-hover); background:var(--em-faint)}
.ems-cal-day:active:not(:disabled) {transform:scale(.9)}
.ems-cal-day[data-other] {opacity:.38}
.ems-cal-day[data-today] {box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--em-accent) 70%,transparent); font-weight:700}
.ems-cal-day[data-active] {background:color-mix(in srgb,var(--em-primary-bg) 22%,var(--em-surface)); color:var(--em-text-primary); border-color:color-mix(in srgb,var(--em-primary-bg) 38%,var(--em-border))}
.ems-cal-day[data-override='on'] {background:var(--em-primary-bg); color:var(--em-primary-fg); border-color:color-mix(in srgb,var(--em-primary-bg) 82%,var(--em-border)); font-weight:700}
.ems-cal-day[data-override='off'] {background:transparent; color:var(--em-text-weak); border-color:color-mix(in srgb,var(--em-danger,#e06c75) 55%,var(--em-border)); border-style:dashed; text-decoration:line-through}
.ems-cal-day.is-pop {animation:ems-cal-pop 240ms var(--ems-spring)}
@keyframes ems-cal-pop {0% {transform:scale(.84)} 55% {transform:scale(1.1)} 100% {transform:scale(1)}}
.ems-cal-foot {display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; padding-top:3px; border-top:1px solid color-mix(in srgb,var(--em-border) 60%,transparent)}
.ems-cal-legend {display:flex; align-items:center; gap:9px; flex-wrap:wrap; font-size:10.5px; color:var(--em-text-secondary)}
.ems-cal-leg-item {display:inline-flex; align-items:center; gap:4px}
.ems-cal-swatch {width:9px; height:9px; border-radius:3px; display:inline-block; border:1px solid var(--em-border)}
.ems-cal-swatch.is-weekly {background:color-mix(in srgb,var(--em-primary-bg) 28%,var(--em-surface)); border-color:color-mix(in srgb,var(--em-primary-bg) 45%,var(--em-border))}
.ems-cal-swatch.is-on {background:var(--em-primary-bg); border-color:var(--em-primary-bg)}
.ems-cal-swatch.is-off {background:transparent; border:1px dashed color-mix(in srgb,var(--em-danger,#e06c75) 70%,var(--em-border))}
.ems-module-unconfigured {filter:saturate(.2); opacity:.68; transition:opacity 160ms,filter 160ms}
.ems-subcard.ems-module-unconfigured,.ems-module-unconfigured > .ems-subcard {border-style:dashed !important}
.ems-module-unconfigured:hover,.ems-module-unconfigured:focus-within {opacity:.92; filter:saturate(.6)}
.ems-models-switch {margin-bottom:10px}
.ems-provider-manager {display:grid; gap:10px; min-width:0}
.ems-provider-form {display:grid; gap:10px; min-width:0; border:1px solid var(--em-border); border-radius:13px; padding:11px; background:var(--em-surface)}
.ems-model-head {display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap}
.ems-inline-actions {display:flex; align-items:center; gap:6px; flex-wrap:wrap}
.ems-model-options {display:flex; flex-wrap:wrap; gap:7px 14px; max-height:180px; overflow:auto; border:1px solid var(--em-border); border-radius:11px; padding:9px 10px; background:var(--em-panel); font:12px/1.5 var(--em-mono)}
.ems-model-add {display:flex; align-items:flex-end; gap:8px; flex-wrap:wrap}
.ems-model-add .ems-field {flex:1 1 190px}
.ems-provider-list {display:grid; gap:8px}
.ems-provider-row {display:flex; align-items:flex-start; justify-content:space-between; gap:10px; flex-wrap:wrap; border:1px solid var(--em-border); border-radius:12px; padding:10px 11px; background:var(--em-surface)}
.ems-provider-main {display:grid; gap:2px; min-width:0}
.ems-provider-meta {font:11px/1.45 var(--em-mono); word-break:break-all}
.ems-provider-actions {display:flex; align-items:center; gap:6px; flex-wrap:wrap}
.ems-provider-notice {color:var(--em-success)}
.ems-provider-empty {padding:10px; border:1px dashed var(--em-border); border-radius:11px; text-align:center; font-size:12px}

.ems-service-grid {display:grid; grid-template-columns:minmax(0,1.5fr) minmax(0,.8fr); gap:12px; align-items:start}
.ems-service-main {display:grid; gap:9px; min-width:0}
.ems-service-side {display:grid; gap:8px; min-width:0}
.ems-service-grid .ems-engine-state {margin-bottom:0}
.ems-switch-row {display:flex; align-items:center; gap:9px; flex-wrap:wrap; width:100%; padding:8px 10px; border:1px solid var(--em-border); border-radius:12px; background:var(--em-surface); font-weight:600}
.ems-switch-row .ems-dim {font-weight:400}
.ems-pass-compact {margin-top:11px; padding-top:9px; border-top:1px solid var(--em-border)}
.ems-pass-compact ol {list-style:none; padding:0; margin:0; display:grid; gap:4px}
.ems-pass-compact li {display:flex; align-items:center; gap:7px; flex-wrap:wrap; padding:5px 8px; border:1px solid var(--em-border); border-radius:9px; background:var(--em-surface); font:11px/1.5 var(--em-mono)}
.ems-pass-compact li time {color:var(--em-text-secondary)}
.ems-pass-compact li code {margin-left:auto}
.ems-chain-state {display:flex; align-items:center; gap:7px; flex-wrap:wrap; font-size:12px; color:var(--em-text-secondary)}
.ems-chain-state code {font:11px var(--em-mono); background:var(--em-selected); border-radius:999px; padding:2px 7px}
.ems-node-grid {display:grid; gap:7px; grid-template-columns:repeat(auto-fit,minmax(min(100%,140px),1fr)); margin-top:9px}
.ems-runtime-entry {display:flex; align-items:center; justify-content:space-between; gap:10px; width:100%; text-align:left; border:1px solid var(--em-border); border-radius:12px; padding:9px 11px; background:var(--em-surface); cursor:pointer; transition:transform 220ms var(--ems-spring),border-color 155ms}
.ems-runtime-entry:hover {border-color:var(--em-border-hover); transform:translate3d(0,-2px,0); box-shadow:0 2px 8px color-mix(in srgb,var(--em-text-primary) 8%,transparent), inset 0 1px 0 color-mix(in srgb,var(--em-text-primary) 16%,transparent)}
.ems-runtime-entry:active {transform:scale(.985); transition-duration:90ms}
.ems-runtime-entry-main {display:grid; gap:3px; min-width:0}
.ems-runtime-entry-meta {display:flex; align-items:center; gap:6px; flex:none; font:11px var(--em-mono)}
@container ems-workspace (max-width:780px) {.ems-service-grid {grid-template-columns:minmax(0,1fr)}.ems-dream-bento {grid-template-columns:minmax(0,1fr)}}
@container ems-workspace (max-width:900px) {.ems-brand {font-size:10px;letter-spacing:.06em}.ems-identity,.ems-command-actions {--ems-id-gap:4px}.ems-command {gap:0;padding:6px 9px}.ems-command-actions .ems-button {padding:4px 6px}.ems-theme-label {display:none}.ems-run-readout[data-running] {max-width:140px;padding:3px 7px;font-size:9px}}
@container ems-workspace (max-width:620px) {.ems-bento {grid-template-columns:minmax(0,1fr)}.ems-archive {height:auto; grid-template-rows:none}.ems-archive > :is(.ems-preferences,.ems-projects) {max-height:max(480px,calc(100dvh - 180px))}.ems-card {border-radius:14px}.ems-identity > .ems-button {padding:4px 6px;font-size:10px}.ems-segments > button {padding:4px 7px}.ems-command {gap:0;padding:5px 8px}.ems-command-actions {gap:3px}.ems-queue {max-width:110px;white-space:normal;text-align:center;line-height:1.1}.ems-kind-grid {gap:3px}.ems-kind {padding:5px}.ems-kind-name {font-size:11px;gap:3px}.ems-run-readout[data-running] {max-width:100px;padding:3px 6px;font-size:9px}}
@container ems-workspace (max-width:360px) {.ems-identity > .ems-button {white-space:normal;text-align:center;line-height:1.08}.ems-command {gap:0}.ems-queue {display:none}.ems-run-readout[data-running] {max-width:72px;padding:2px 5px;font-size:8px}.ems-command-actions {gap:2px}}
@media(prefers-reduced-motion:reduce) {.ems-ambient {display:none}.ems-gauge-num {animation:none}.ems-flow,.ems-dream-capsule[data-running]::after,.ems-identity > .ems-button[data-running]::after,.ems-command[data-running]::after,.ems-button[data-state='busy'][data-running]::before {animation:none; background:none}.ems-workspace::before,.ems-workspace *, .ems-workspace *::before,.ems-workspace *::after {animation-duration:.01ms !important; animation-delay:0ms !important; transition-duration:.01ms !important}}
`
