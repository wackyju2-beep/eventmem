'use strict'

module.exports = `
.ems-workspace {
  --ems-grid: color-mix(in srgb, var(--em-text-primary) 4%, transparent);
  --ems-faint: color-mix(in srgb, var(--em-text-primary) 2.6%, var(--em-surface));
  --ems-inset: color-mix(in srgb, var(--em-canvas-bg) 88%, var(--em-text-primary));
  --ems-gap: clamp(10px, 1.8vw, 22px);
  --ems-ease: cubic-bezier(.22,1,.36,1);
  flex: 1; min-width: 0; min-height: 0; display:flex; flex-direction:column; position:relative; isolation:isolate; container:ems-workspace / inline-size;
  padding: var(--ems-gap); color:var(--em-text-primary); accent-color:var(--em-text-primary);
  background: linear-gradient(to right,var(--ems-grid) 1px,transparent 1px) center / 30px 30px,
    linear-gradient(to bottom,var(--ems-grid) 1px,transparent 1px) center / 30px 30px,var(--em-canvas-bg);
  font: 13px/1.5 var(--em-sans);
}
.ems-workspace *, .ems-workspace *::before, .ems-workspace *::after {box-sizing:border-box}
.ems-workspace button {font:inherit; color:inherit}
.ems-workspace :focus-visible {outline:2px solid var(--em-accent); outline-offset:2px}
.ems-command {
  position:relative; z-index:5; display:grid; grid-template-columns:minmax(0,1fr) auto minmax(0,1fr); align-items:center; gap:10px;
  padding:6px clamp(6px,1.3vw,15px); min-height:49px; border:1px solid var(--em-border); border-radius:18px;
  background:var(--em-panel); box-shadow:var(--em-shadow); flex:none;
}
.ems-identity,.ems-command-actions {display:flex; align-items:center; gap:8px; min-width:0}
.ems-command-actions {justify-content:flex-end}
.ems-brand {font:700 12px var(--em-mono); letter-spacing:.12em}
.ems-dot {display:inline-block; height:7px; width:7px; flex:none; border-radius:50%; background:var(--em-text-weak)}
.ems-dot[data-on] {background:var(--em-success); box-shadow:0 0 7px color-mix(in srgb,var(--em-success) 35%,transparent)}
@keyframes ems-breath {50% {box-shadow:0 0 0 4px color-mix(in srgb,var(--em-success) 15%,transparent)}}
.ems-dot[data-pulse] {animation:ems-breath 2.8s infinite ease-in-out}
.ems-button {appearance:none; display:inline-flex; align-items:center; justify-content:center; gap:6px; min-width:0; border:1px solid var(--em-border); border-radius:999px; background:var(--em-surface); padding:5px 10px; cursor:pointer; white-space:nowrap; transition:transform 150ms var(--ems-ease),background-color 150ms,border-color 150ms}
.ems-button:hover:not(:disabled) {border-color:var(--em-border-hover); background:var(--ems-faint); transform:translateY(-1.5px)}
.ems-button:active:not(:disabled) {transform:scale(.985)}
.ems-button:disabled {opacity:.5; cursor:default}
.ems-button.strong, .ems-button.strong:hover:not(:disabled) {background:var(--em-primary-bg); color:var(--em-primary-fg)}
.ems-button[aria-pressed='true'] {background:var(--em-selected); border-color:var(--em-border-hover)}
.ems-queue {overflow:hidden; text-overflow:ellipsis; animation:ems-appear 250ms var(--ems-ease) both; font-size:11px !important}
.ems-segments {position:relative; isolation:isolate; flex:none; display:grid; grid-template-columns:repeat(var(--ems-count),minmax(max-content,1fr)); padding:3px; border:1px solid var(--em-border); background:var(--em-canvas-bg); border-radius:999px; align-items:stretch}
.ems-segments > i {position:absolute; z-index:-1; pointer-events:none; top:3px; bottom:3px; left:3px; width:calc((100% - 6px) / var(--ems-count)); transform:translateX(calc(var(--ems-index) * 100%)); background:var(--em-primary-bg); border-radius:999px; transition:transform 280ms var(--ems-ease)}
.ems-segments > button {border:0; padding:4px 13px; border-radius:999px; background:none; white-space:nowrap; color:var(--em-text-secondary); cursor:pointer; transition:color 170ms,transform 140ms var(--ems-ease)}
.ems-segments > button[aria-pressed='true'] {color:var(--em-primary-fg)}
.ems-segments > button:active {transform:scale(.985)}
.ems-health-pop {position:absolute; top:calc(100% + 8px); left:0; width:min(330px,100%); padding:14px; display:grid; gap:8px; justify-items:start; border:1px solid var(--em-border-hover); border-radius:16px; background:var(--em-panel); box-shadow:var(--em-shadow); animation:ems-appear 220ms var(--ems-ease) both}
.ems-health-pop code {overflow-wrap:anywhere; font:12px var(--em-mono)}
.ems-restart {margin:7px 0 0; text-align:center; color:var(--em-text-secondary); font:11px var(--em-mono)}
.ems-stage {display:flex; flex:1; min-height:0; min-width:0; flex-direction:column; margin-top:var(--ems-gap)}
.ems-scroll {flex:1; min-height:0; overflow:auto; padding:1px 3px 9px; scrollbar-color:var(--em-border-hover) transparent}
.ems-atlas {flex:1; min-height:0; display:flex; flex-direction:column; min-width:0}
.ems-atlas[hidden] {display:none}
.ems-atlas > * {flex:1; min-height:0}
.ems-bento {width:min(100%,1330px); margin-inline:auto; display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1.2fr); gap:var(--ems-gap)}
.ems-card {min-width:0; padding:clamp(13px,2vw,23px); border:1px solid var(--em-border); border-radius:17px; background:var(--em-panel); box-shadow:var(--em-shadow); animation:ems-appear 245ms var(--ems-ease) calc(35ms * var(--ems-n,0)) backwards}
@keyframes ems-appear {from {opacity:0; transform:translateY(10px)} to {opacity:1; transform:translateY(0)}}
.ems-card-head,.ems-drawer-head {display:flex; gap:10px; align-items:center; justify-content:space-between; margin-bottom:12px; flex-wrap:wrap}
.ems-kicker {font:600 10px/1.3 var(--em-mono); letter-spacing:.16em; color:var(--em-text-secondary)}
.ems-card h2,.ems-drawer h2 {margin:4px 0 0; font-size:clamp(16px,1.6vw,21px); line-height:1.25; letter-spacing:-.02em; font-weight:650}
.ems-dim {color:var(--em-text-secondary); font-size:12px}
.ems-mono {font-family:var(--em-mono)}
.ems-full,.ems-pulse,.ems-activity,.ems-bento > .ems-error {grid-column:1/-1}
.ems-chips {display:flex; gap:5px; align-items:center; flex-wrap:wrap}
.ems-chips > .ems-dim {border:1px solid var(--em-border); padding:3px 8px; border-radius:999px}
.ems-preferences > .ems-chips {margin-top:8px; max-height:85px; overflow:auto}
.ems-note-stack,.ems-project-grid {max-height:clamp(160px,39vh,345px); overflow:auto; padding:4px; margin:7px -4px -4px; scrollbar-color:var(--em-border-hover) transparent}
.ems-note-stack {display:grid; align-content:start; gap:6px}
.ems-tile {text-align:left; padding:10px; border:1px solid var(--em-border); background:var(--em-surface); border-radius:12px; min-width:0; box-shadow:0 2px 4px var(--em-border); cursor:pointer; transition:transform 155ms var(--ems-ease),border-color 155ms,box-shadow 155ms}
.ems-tile:hover {transform:translateY(-1.5px); border-color:var(--em-border-hover); box-shadow:0 5px 10px var(--em-border)}
.ems-tile:active {transform:scale(.985)}
.ems-pref {display:grid; gap:4px}
.ems-pref small,.ems-project small,.ems-brick small {font:11px/1.4 var(--em-mono); color:var(--em-text-secondary); overflow-wrap:anywhere}
.ems-pref > span,.ems-project .ems-dim {display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; overflow-wrap:anywhere}
.ems-project-grid,.ems-hardware-grid {display:grid; gap:8px; grid-template-columns:repeat(auto-fit,minmax(min(100%,145px),1fr)); align-content:start}
.ems-project-grid {grid-template-columns:repeat(2,minmax(0,1fr)); container-type:inline-size; position:relative}
@media(min-width:1260px) {.ems-project-grid {grid-template-columns:repeat(3,minmax(0,1fr))}}
.ems-project {display:grid; align-content:start; gap:7px; background:color-mix(in srgb,var(--em-text-primary) calc(var(--ems-heat,0) * 4%),var(--em-surface))}
.ems-project-title {display:flex; align-items:start; justify-content:space-between; gap:5px; overflow-wrap:anywhere}
.ems-project-title b {flex:none; border:1px solid var(--em-border); background:var(--em-panel); border-radius:999px; padding:1px 5px; font:11px var(--em-mono)}
.ems-session {border:1px solid var(--em-border); background:var(--em-surface); border-radius:10px; padding:7px 9px; display:grid; grid-template-columns:minmax(0,1fr) auto; gap:2px 8px; font:11px/1.55 var(--em-mono)}
.ems-session strong {overflow:hidden; text-overflow:ellipsis; white-space:nowrap}
.ems-session .ems-dim {grid-column:1/-1}
.ems-metrics {display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; margin:0 0 14px}
.ems-metrics > div {min-width:0; padding:6px 0}
.ems-metrics strong {font:400 clamp(19px,3vw,36px)/1.1 var(--em-mono); font-variant-numeric:tabular-nums; overflow-wrap:anywhere}
.ems-metrics .ems-dim {margin-top:5px}
.ems-spectrum {display:flex; height:11px; width:100%; border-radius:999px; overflow:hidden; background:var(--em-selected)}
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
.ems-engine.logs {overflow:auto}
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
.ems-veil {position:absolute; inset:0; z-index:10; background:var(--em-overlay); display:flex; justify-content:flex-end}
.ems-drawer {width:min(100%,470px); max-height:100%; overflow:auto; overscroll-behavior:contain; height:100%; border-left:1px solid var(--em-border-hover); padding:clamp(12px,2vw,22px); background:var(--em-glass-bg); backdrop-filter:blur(var(--em-blur)); box-shadow:var(--em-shadow); animation:ems-dock 280ms var(--ems-ease) both; scrollbar-color:var(--em-border-hover) transparent}
.ems-drawer.wide {width:min(100%,760px)}
.ems-veil.center {position:fixed; z-index:12; align-items:center; justify-content:center; padding:12px}
.ems-veil.center > .ems-drawer {flex:none; height:auto; width:min(100%,440px); border:1px solid var(--em-border-hover); border-radius:18px}
.ems-dialog-actions {display:flex; justify-content:flex-end; gap:7px}
@keyframes ems-dock {from {opacity:0;transform:translate3d(35px,0,0)} to {opacity:1;transform:none}}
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
.ems-select {position:relative; display:inline-block; color-scheme:inherit}
.ems-select > button {min-width:90px; justify-content:space-between}
.ems-select-list {position:absolute; z-index:4; top:calc(100% + 5px); inset-inline-start:0; min-width:100%; width:max-content; max-width:min(280px,80vw); max-height:240px; overflow:auto; display:grid; gap:2px; padding:5px; border:1px solid var(--em-border-hover); background:var(--em-panel); border-radius:12px; box-shadow:var(--em-shadow); color-scheme:inherit}
.ems-select-list > button {border-radius:8px; justify-content:start; white-space:normal; text-align:left}
.ems-pref-tools {display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin:7px 0 2px}
.ems-pref-actions {display:flex; gap:6px; margin-inline-start:auto}
.ems-pref-row {display:grid; grid-template-columns:minmax(0,1fr) 0; transition:grid-template-columns 150ms ease}
.ems-pref-selecting .ems-pref-row {grid-template-columns:minmax(0,1fr) 32px}
.ems-pref-row > .ems-pref {height:100%; min-width:0}
.ems-pref-check {justify-self:center; align-self:center; width:16px; max-width:100%; height:16px; margin:0; accent-color:var(--em-primary-bg); cursor:pointer}
.ems-pref-danger:hover:not(:disabled) {color:var(--em-danger); border-color:color-mix(in srgb,var(--em-danger) 45%,var(--em-border))}
@media (prefers-reduced-motion:reduce) {.ems-pref-row {transition:none}}
.ems-budget-grid {display:grid; gap:8px; grid-template-columns:repeat(auto-fit,minmax(min(100%,150px),1fr)); margin:9px 0}
.ems-budget-field {display:grid; gap:4px; min-width:0; padding:8px; border:1px solid var(--em-border); border-radius:12px; background:var(--em-surface)}
.ems-budget-field > span {font:11px/1.4 var(--em-mono); color:var(--em-text-secondary); overflow-wrap:anywhere}
.ems-budget-field > input {width:100%; min-width:0; padding:5px 8px; border:1px solid var(--em-border); border-radius:8px; background:var(--em-canvas-bg); color:var(--em-text-primary); font:13px/1.4 var(--em-mono); color-scheme:inherit}
.ems-budget-field > .ems-dim {font:10px/1.4 var(--em-mono)}
@container ems-workspace (max-width:900px) {.ems-brand {font-size:10px;letter-spacing:.06em}.ems-identity,.ems-command-actions {gap:4px}.ems-command {gap:5px}.ems-command-actions .ems-button {padding:4px 6px}.ems-theme-label {display:none}}
@container ems-workspace (max-width:620px) {.ems-bento {grid-template-columns:minmax(0,1fr)}.ems-card {border-radius:14px}.ems-brand {display:none}.ems-identity > .ems-button {padding:4px 6px;font-size:10px}.ems-segments > button {padding:4px 7px}.ems-queue {max-width:110px;white-space:normal;text-align:center;line-height:1.1}.ems-kind-grid {gap:3px}.ems-kind {padding:5px}.ems-kind-name {font-size:11px;gap:3px}}
@container ems-workspace (max-width:360px) {.ems-identity > .ems-button {white-space:normal;text-align:center;line-height:1.08}.ems-command {gap:3px}.ems-queue {font-size:9px !important}.ems-command-actions {gap:2px}}
@media(prefers-reduced-motion:reduce) {.ems-workspace *, .ems-workspace *::before,.ems-workspace *::after {animation-duration:.01ms !important; animation-delay:0ms !important; transition-duration:.01ms !important}}
`
