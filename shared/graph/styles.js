'use strict';

const LAYOUT_CSS = `
.em-atlas {
  --em-atlas-gap: clamp(6px, 1.8cqi, 18px);
  --em-atlas-radius: var(--em-radius-card);
  --em-atlas-tab-height: 36px;
  --em-atlas-rear-x: -32px;
  --em-atlas-rear-y: -28px;
  --em-atlas-rear-scale: .92;
  --em-atlas-reveal-top: 72px;
  --em-atlas-reveal-side: 36px;
  --em-atlas-depth-transform: 420ms cubic-bezier(.22, 1, .36, 1);
  --em-atlas-depth-opacity: 260ms var(--ems-fluid);
  position: relative;
  isolation: isolate;
  container: em-atlas / size;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) minmax(0, 1fr);
  grid-template-rows: [hud] auto [hud-second] auto [view] minmax(0, 1fr) [dock] auto [end];
  align-items: start;
  column-gap: clamp(6px, 1.8%, 18px);
  inline-size: 100%;
  block-size: 100%;
  min-inline-size: 0;
  min-block-size: 0;
  padding: clamp(6px, 1.8%, 18px);
  overflow: hidden;
  color: var(--em-text-primary);
  background: transparent;
}
/* A standalone graph still has the same stage; inside the console the only
   grid lives on the workspace and remains continuous behind every view. */
.em-atlas:not(.ems-workspace .em-atlas) {
  background-color:var(--em-canvas-bg);
  background-image:linear-gradient(to right,color-mix(in srgb,var(--em-text-primary) 4%,transparent) 1px,transparent 1px),
    linear-gradient(to bottom,color-mix(in srgb,var(--em-text-primary) 4%,transparent) 1px,transparent 1px);
  background-position:calc(50% + var(--ems-grid-x, 0px)) calc(50% + var(--ems-grid-y, 0px));
  background-size:30px 30px;
}

.em-atlas [hidden] { display: none !important; }
.em-atlas, .em-atlas * { box-sizing: border-box; }

.em-atlas-stage {
  position: absolute;
  inset: 0;
  z-index: 0;
  overflow: hidden;
  background: transparent;
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--em-atlas-depth-opacity);
}
.em-atlas[data-view='chart'] > .em-atlas-stage { opacity: 1; pointer-events: auto; transition-duration: 260ms; }
.em-atlas-stage > canvas {
  position: absolute;
  inset: 0;
  display: block;
  inline-size: 100%;
  block-size: 100%;
  touch-action: none;
}

.em-atlas-context,
.em-atlas-command,
.em-atlas-dock {
  position: relative;
  z-index: 4;
  display: flex;
  align-items: center;
  min-inline-size: 0;
  gap: 4px;
  padding: 4px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-atlas-radius);
  background: var(--em-glass-bg);
  box-shadow: var(--em-shadow);
  backdrop-filter: blur(var(--em-blur));
}
.em-atlas-context {
  grid-area: hud / 1 / hud-second / 2;
  z-index: 20;
  justify-self: start;
  flex-wrap: wrap;
  max-inline-size: 100%;
}
.em-atlas-command {
  grid-area: hud / 2 / hud-second / 3;
  z-index: 21;
  justify-self: center;
  inline-size: min(100%, 36rem);
  margin: 0;
  gap: 8px;
  padding: 0;
  border: 0;
  background: transparent;
  box-shadow: none;
  backdrop-filter: none;
}
.em-atlas-search {
  position: relative;
  display: flex;
  align-items: center;
  flex: 1 1 auto;
  min-inline-size: 0;
  gap: 4px;
  margin: 0;
  padding: 4px;
  border: 1px solid var(--em-border);
  border-radius: var(--em-atlas-radius);
  background: var(--em-glass-bg);
  box-shadow: var(--em-shadow);
  backdrop-filter: blur(var(--em-blur));
}
.em-atlas-context > .em-atlas-pop { position: static; min-inline-size: 0; }
.em-atlas-context > .em-atlas-pop > .em-atlas-btn { display: block; overflow: hidden; max-inline-size: 100%; text-overflow: ellipsis; }
.em-atlas-context > .em-atlas-pop > .em-atlas-btn:has(.em-atlas-choice-label) { display: flex; }
.em-atlas-choice-label { overflow: hidden; min-inline-size: 0; text-overflow: ellipsis; white-space: nowrap; }
.em-atlas-context > .em-atlas-back { flex: none; }
.em-atlas-context .em-atlas-session {
  overflow: hidden;
  min-inline-size: 0;
  color: var(--em-text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.em-atlas-create { flex: none; min-block-size: 44px; padding-inline: 12px; white-space: nowrap; border: 1px solid var(--em-border); border-radius: 999px; background: var(--em-glass-bg); box-shadow: var(--em-shadow); backdrop-filter: blur(var(--em-blur)); }
.em-atlas-search-symbol { padding-inline-start: 4px; color: var(--em-text-secondary); }
.em-atlas-query { flex: 1 1 8rem; }
.em-atlas-query, .em-atlas-menu-search, .em-atlas-limit input {
  min-inline-size: 0;
  inline-size: 100%;
  min-block-size: 34px;
  padding: 4px 8px;
  appearance: none;
  border: 1px solid transparent;
  border-radius: 8px;
  outline: none;
  background: var(--em-surface);
  color: var(--em-text-primary);
  font: inherit;
}
.em-atlas-query::placeholder, .em-atlas-menu-search::placeholder { color: var(--em-text-secondary); }
.em-atlas-menu-search { border-color: var(--em-border); }
.em-atlas-query:focus, .em-atlas-menu-search:focus, .em-atlas-limit input:focus { border-color: var(--em-accent); }
.em-atlas-limit, .em-atlas-result, .em-atlas-stats, .em-atlas-mono,
.em-atlas-day, .em-atlas-month, .em-atlas-project-date, .em-atlas-project-count {
  font-family: var(--em-mono);
  font-variant-numeric: tabular-nums;
}
.em-atlas-limit, .em-atlas-result { display: flex; align-items: center; gap: 2px; }
.em-atlas-limit { flex: none; color: var(--em-text-secondary); font-size: .75rem; white-space: nowrap; }
.em-atlas-limit input { inline-size: 3.25rem; padding-inline: 4px; border-color: var(--em-border); }
.em-atlas-result { min-inline-size: 0; max-inline-size: 50%; overflow-wrap: anywhere; }
.em-atlas-result > .em-atlas-pop { position: static; min-inline-size: 0; }
.em-atlas-result > .em-atlas-pop > .em-atlas-btn { display: block; overflow: hidden; max-inline-size: 100%; text-overflow: ellipsis; }
.em-atlas-result, .em-atlas-stats { color: var(--em-text-secondary); font-size: .75rem; }

.em-atlas-btn, .em-atlas-tab, .em-atlas-day, .em-atlas-project, .em-atlas-menu-item {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-inline-size: 0;
  min-block-size: 34px;
  padding: 4px 8px;
  appearance: none;
  border: 1px solid transparent;
  border-radius: 8px;
  color: var(--em-text-primary);
  background: transparent;
  font: inherit;
  line-height: 1.25;
  cursor: pointer;
}
.em-atlas-btn { white-space: nowrap; }
.em-atlas-btn.em-atlas-icon { min-inline-size: 34px; }
.em-atlas-btn:hover, .em-atlas-tab:hover, .em-atlas-menu-item:hover {
  background: var(--em-surface);
  border-color: var(--em-border);
}
.em-atlas-btn[aria-pressed='true'], .em-atlas-btn[aria-expanded='true'], .em-atlas-btn[data-active='true'],
.em-atlas-menu-item[aria-pressed='true'], .em-atlas-menu-item[aria-selected='true'],
.em-atlas-menu-item[aria-checked='true'] {
  background: var(--em-surface);
  border-color: var(--em-border);
  color: var(--em-accent);
}
.em-atlas-btn:disabled, .em-atlas-menu-item:disabled {
  color: var(--em-text-secondary);
  cursor: default;
  opacity: .65;
}
.em-atlas :is(button, input, select, [tabindex]):focus-visible {
  outline: 2px solid var(--em-accent);
  outline-offset: -2px;
}
.em-atlas-icon { display: inline-grid; flex: none; place-items: center; line-height: 1; }
.em-atlas-icon svg, svg.em-atlas-icon { inline-size: 1em; block-size: 1em; }
.em-atlas-dot {
  flex: none;
  inline-size: 8px;
  block-size: 8px;
  border-radius: 50%;
  background: var(--em-atlas-kind, var(--em-text-secondary));
}
.em-atlas [data-kind='decision'] { --em-atlas-kind: var(--em-kind-decision); }
.em-atlas [data-kind='attempt'] { --em-atlas-kind: var(--em-kind-attempt); }
.em-atlas [data-kind='result'] { --em-atlas-kind: var(--em-kind-result); }
.em-atlas [data-kind='change'] { --em-atlas-kind: var(--em-kind-change); }
.em-atlas [data-kind='lesson'] { --em-atlas-kind: var(--em-kind-lesson); }

.em-atlas-entry {
  grid-area: view / 1 / dock / -1;
  z-index: 1;
  position: relative;
  align-self: stretch;
  display: grid;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  place-items: center;
  min-inline-size: 0;
  min-block-size: 0;
  padding: min(var(--em-atlas-reveal-top), 12cqb) 0 var(--em-atlas-gap) var(--em-atlas-reveal-side);
  pointer-events: none;
}
.em-atlas-stack {
  display: grid;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  position: relative;
  isolation: isolate;
  inline-size: min(100%, 42rem);
  block-size: min(100%, 28rem);
  min-block-size: 0;
  transform: perspective(1000px) rotateX(0deg) scale(1);
  opacity: 1;
  transition: transform 260ms var(--ems-fluid), opacity 260ms var(--ems-fluid);
}
.em-atlas[data-view='chart'] .em-atlas-stack {
  transform: perspective(1000px) rotateX(5deg) scale(.93);
  opacity: 0;
}
.em-atlas[data-view='chart'] > :is(.em-atlas-context,.em-atlas-command,.em-atlas-dock) { animation:em-atlas-hud-in 280ms cubic-bezier(.16,1,.3,1) both; }
@keyframes em-atlas-hud-in { from {opacity:0; transform:translateY(8px)} to {opacity:1; transform:none} }
.em-atlas-card {
  grid-area: 1 / 1;
  position: relative;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  min-inline-size: 0;
  min-block-size: 0;
  border: 1px solid var(--em-border);
  border-radius: calc(var(--em-atlas-radius) + 4px);
  background: var(--em-panel);
  box-shadow: var(--em-shadow);
  transform-origin: 0 0;
  transition: transform var(--em-atlas-depth-transform), opacity var(--em-atlas-depth-transform), filter var(--em-atlas-depth-transform);
}
.em-atlas-card[data-active='true'] {
  z-index: 2;
  opacity: 1;
  filter: brightness(1);
  transform: translate(0, 0) scale(1);
  pointer-events: auto;
}
.em-atlas-card[data-active='false'] {
  z-index: 1;
  opacity: .86;
  filter: brightness(.96);
  transform: translate(var(--em-atlas-rear-x), var(--em-atlas-rear-y)) scale(var(--em-atlas-rear-scale));
  pointer-events: none;
}
.em-atlas-tab {
  z-index: 1;
  justify-self: start;
  min-block-size: var(--em-atlas-tab-height);
  max-inline-size: calc(100% - 24px);
  justify-content: start;
  margin: 8px 12px 0;
  padding-inline: 11px;
  white-space: nowrap;
}
.em-atlas-tab > span { min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; }
.em-atlas-card[data-active='true'] .em-atlas-tab { color: var(--em-accent); }
.em-atlas-card[data-active='true'] > .em-atlas-tab {
  font-size: clamp(1.15rem, 3cqi, 1.75rem);
  font-weight: 700;
  line-height: 1.14;
}
/* The rear tab protrudes above its own card: only 28px of the card clears the front. */
.em-atlas-card[data-active='false'] .em-atlas-tab {
  position: absolute;
  /* Anchor the bottom: extra font height grows upward instead of crossing the front card. */
  inset-block-start: auto;
  inset-block-end: calc(100% - var(--em-atlas-tab-height) * .35);
  inset-inline-start: 12px;
  margin: 0;
  z-index: 2;
  border-color: var(--em-border);
  background: var(--em-surface);
  box-shadow: var(--em-shadow);
  pointer-events: auto;
}
.em-atlas-card[data-active='false'] .em-atlas-tab:hover { color: var(--em-accent); }
.em-atlas-card-body {
  z-index: 1;
  display: flex;
  flex-direction: column;
  gap: clamp(6px, 1.6cqi, 14px);
  min-inline-size: 0;
  min-block-size: 0;
  padding: clamp(10px, 2.5cqi, 24px);
  padding-block-start: 8px;
  overflow: auto;
  overscroll-behavior: contain;
}
.em-atlas-card[data-active='false'] .em-atlas-card-body { visibility: hidden; }
.em-atlas-title, .em-atlas-subtitle { margin: 0; }
.em-atlas-title { font-size: clamp(1.15rem, 3cqi, 1.75rem); line-height: 1.14; }
.em-atlas-subtitle { color: var(--em-text-secondary); font-size: .85rem; line-height: 1.35; }
.em-atlas :is(.em-atlas-card,.em-atlas-day,.em-atlas-project) > .ems-rim {position:absolute; inset:0; z-index:0; pointer-events:none; border-radius:inherit; overflow:hidden; padding:1px; opacity:0; transition:opacity 160ms ease; mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0); mask-composite:exclude}
.em-atlas :is(.em-atlas-card,.em-atlas-day,.em-atlas-project)[data-rim] > .ems-rim {opacity:1}
.em-atlas .ems-rim-light {position:absolute; left:-160px; top:-160px; width:320px; height:320px; border-radius:50%; pointer-events:none; background:radial-gradient(circle,color-mix(in srgb,var(--em-text-primary) 34%,transparent) 0%,transparent 68%); transform:translate3d(0,0,0)}

.em-atlas-month {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  color: var(--em-text-primary);
  font-size: .85rem;
}
.em-atlas-calendar {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: clamp(2px, .75cqi, 6px);
  min-inline-size: 0;
  padding: 4px;
}
.em-atlas-weekday {
  align-self: center;
  color: var(--em-text-secondary);
  font: .7rem/1.2 var(--em-mono);
  text-align: center;
}
.em-atlas-day {
  --em-atlas-day-ink: 0%;
  position: relative;
  transition: transform 155ms cubic-bezier(.22,1,.36,1), border-color 155ms;
  display: flex;
  flex-wrap: wrap;
  gap: 0 4px;
  min-block-size: 30px;
  padding: 3px;
  border-color: var(--em-border);
  background: color-mix(in srgb, var(--em-accent) var(--em-atlas-day-ink), var(--em-surface));
  font-family: var(--em-mono);
  font-size: .8rem;
}
.em-atlas-day[data-level='1'] { --em-atlas-day-ink: 8%; }
.em-atlas-day[data-level='2'] { --em-atlas-day-ink: 15%; }
.em-atlas-day[data-level='3'] { --em-atlas-day-ink: 23%; }
.em-atlas-day[data-level='4'] { --em-atlas-day-ink: 32%; }
.em-atlas-day[data-out='true'] { opacity: .55; }
.em-atlas-day:not(:disabled):is(:hover, [aria-pressed='true'], [aria-current='date']) { border-color: var(--em-accent); }
.em-atlas-day:not(:disabled):is(:hover, :focus-visible, [aria-pressed='true']) { opacity: 1; }
.em-atlas-day:disabled { cursor: default; }
.em-atlas-day-count { color: var(--em-text-secondary); font-size: .65rem; }
.em-atlas-day-count:empty { display: none; }

.em-atlas-projects {
  flex: 1;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 13.5rem), 1fr));
  grid-auto-rows: max-content;
  align-content: start;
  align-items: start;
  gap: 8px;
  min-inline-size: 0;
  min-block-size: min(124px, 25cqb);
  overflow: auto;
  padding: 4px;
  overscroll-behavior: contain;
}
.em-atlas-project {
  position: relative;
  transition: transform 155ms cubic-bezier(.22,1,.36,1), border-color 155ms;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-auto-rows: min-content;
  justify-content: stretch;
  justify-items: start;
  align-content: start;
  gap: 4px 8px;
  padding: 10px;
  border-color: var(--em-border);
  background: var(--em-glass-bg);
  text-align: start;
}
.em-atlas-project:hover, .em-atlas-project[aria-pressed='true'] { border-color: var(--em-accent); }
.em-atlas-project:not(:disabled):hover, .em-atlas-day:not(:disabled):hover { transform:translateY(-1.5px); }
.em-atlas-project-name, .em-atlas-project-line, .em-atlas-project-intro {
  justify-self: stretch;
  min-inline-size: 0;
  white-space: normal;
  overflow-wrap: anywhere;
}
.em-atlas-project-name { grid-area: 1 / 1; font-weight: 650; }
.em-atlas-project-count { grid-area: 1 / 2; justify-self: end; }
.em-atlas-project-date, .em-atlas-project-line, .em-atlas-project-intro { grid-column: 1 / -1; }
.em-atlas-project-intro {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  font-size: .8rem;
  line-height: 1.4;
}
.em-atlas-project-date, .em-atlas-project-count { white-space: nowrap; font-size: .7rem; }
.em-atlas-project-date, .em-atlas-project-intro { color: var(--em-text-secondary); }
.em-atlas-project-count { color: var(--em-accent); }

.em-atlas-dock {
  grid-area: dock / 1 / end / -1;
  justify-self: center;
  align-self: end;
  justify-content: center;
  flex-wrap: wrap;
  gap: 3px 6px;
  max-inline-size: 100%;
}
.em-atlas-kinds, .em-atlas-tools, .em-atlas-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-inline-size: 0;
}
.em-atlas-tools, .em-atlas-actions {
  padding-inline-start: 6px;
  border-inline-start: 1px solid var(--em-border);
}
.em-atlas-stats { padding-inline: 4px; white-space: nowrap; }

.em-atlas-pop { position: relative; }
.em-atlas-menu {
  position: absolute;
  z-index: 1;
  inset-inline-start: 0;
  display: grid;
  gap: 2px;
  inline-size: max-content;
  min-inline-size: min(10rem, 100cqi);
  max-inline-size: min(22rem, 100cqi);
  max-block-size: min(20rem, 48cqb);
  padding: 8px;
  border: 1px solid var(--em-border);
  border-radius: 10px;
  background: var(--em-surface);
  box-shadow: var(--em-shadow);
  color: var(--em-text-primary);
  overflow: auto;
  overscroll-behavior: contain;
  isolation: isolate;
  animation: em-atlas-menu-in 150ms ease-out both;
}
.em-atlas-menu-pill {
  position: absolute;
  left: 0;
  top: 0;
  z-index: 0;
  width: 0;
  height: 0;
  pointer-events: none;
  border: 1px solid color-mix(in srgb, var(--em-border) 70%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--em-primary-bg) 8%, transparent);
  box-shadow: inset 0 1px 0 color-mix(in srgb, var(--em-text-primary) 8%, transparent);
  opacity: 0;
  transform: translate3d(0, 0, 0);
}
.em-atlas-menu-pill[data-on] {
  opacity: 1;
  transition: transform 300ms var(--ems-spring, cubic-bezier(0.34, 1.48, 0.64, 1)), width 300ms var(--ems-spring, cubic-bezier(0.34, 1.48, 0.64, 1)), height 300ms var(--ems-spring, cubic-bezier(0.34, 1.48, 0.64, 1)), opacity 140ms var(--ems-fluid, cubic-bezier(0.25, 0.8, 0.25, 1));
}
.em-atlas-menu[data-side='down'] { inset-block-start: calc(100% + 6px); --em-atlas-menu-shift: -4px; }
.em-atlas-menu[data-side='up'] { inset-block-end: calc(100% + 6px); --em-atlas-menu-shift: 4px; }
.em-atlas-command .em-atlas-menu:not([data-align='start']),
.em-atlas-tools .em-atlas-menu:not([data-align='start']),
.em-atlas-actions .em-atlas-menu:not([data-align='start']),
.em-atlas-menu[data-align='end'] { inset-inline: auto 0; }
.em-atlas-session-choice > .em-atlas-menu { overflow-x: hidden; box-sizing: border-box; }
.em-atlas-session-choice .em-atlas-menu-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; inline-size: 100%; min-inline-size: 0; }
.em-atlas-session-label { flex: 1 1 auto; min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.em-atlas-session-count { flex-shrink: 0; }
.em-atlas-menu .em-atlas-pop { position: static; min-inline-size: 0; }
.em-atlas-menu .em-atlas-pop > .em-atlas-btn { inline-size: 100%; justify-content: space-between; }
.em-atlas-menu .em-atlas-menu {
  position: relative;
  inset: auto;
  inline-size: 100%;
  min-inline-size: 0;
  margin-block: 2px;
  box-shadow: none;
}
.em-atlas-menu-item {
  justify-content: flex-start;
  inline-size: 100%;
  min-block-size: 30px;
  text-align: start;
  overflow-wrap: anywhere;
}
.em-atlas-menu > .em-atlas-menu-item,
.em-atlas-menu > .em-atlas-pop > .em-atlas-btn {
  position: relative;
  z-index: 1;
}
.em-atlas-menu .em-atlas-menu-item:hover:not(:disabled),
.em-atlas-menu .em-atlas-menu-item[aria-pressed='true'],
.em-atlas-menu .em-atlas-menu-item[aria-selected='true'],
.em-atlas-menu .em-atlas-menu-item[aria-checked='true'],
.em-atlas-menu > .em-atlas-pop > .em-atlas-btn:hover:not(:disabled),
.em-atlas-menu > .em-atlas-pop > .em-atlas-btn[data-active='true'] {
  border-color: transparent;
  background: transparent;
}

.em-atlas-panels {
  grid-area: view / 1 / dock / -1;
  z-index: 4;
  position: relative;
  justify-self: end;
  align-self: stretch;
  display: flex;
  flex-direction: row;
  align-items: flex-start;
  justify-content: flex-end;
  gap: 10px;
  max-inline-size: calc(100% - 56px);
  min-block-size: 0;
  margin-block: var(--em-atlas-gap);
  pointer-events: none;
}
.em-atlas-inspector,
.em-atlas-compare {
  position: relative;
  z-index: 2;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  flex: 0 1 auto;
  inline-size: min(320px, 100%);
  max-block-size: 100%;
  min-block-size: 0;
  border-radius: var(--em-atlas-radius);
  overflow: auto;
  overscroll-behavior: contain;
  pointer-events: auto;
  transition: inline-size 240ms var(--ems-fluid, cubic-bezier(.25, .8, .25, 1));
}
.em-atlas-inspector[data-enter='slide'] {
  animation: em-atlas-inspector-in 260ms cubic-bezier(.16, 1, .3, 1) both;
}
.em-atlas-compare {
  z-index: 1;
}
.em-atlas-compare[data-enter='slide'] {
  animation: em-atlas-compare-in 220ms cubic-bezier(.16, 1, .3, 1) both;
}
.em-atlas-inspector[data-open='false'],
.em-atlas-compare[data-open='false'] {
  animation: em-atlas-inspector-out 180ms cubic-bezier(.16, 1, .3, 1) both;
  pointer-events: none;
}
.em-atlas-peek {
  align-self: end;
  display: block;
  max-block-size: min(30cqb, 100%);
  padding: 8px 10px;
  border: 1px solid var(--em-border);
  background: var(--em-glass-bg);
  backdrop-filter: blur(var(--em-blur));
  pointer-events: none;
}
.em-atlas-peek p {
  display: -webkit-box;
  margin: 4px 0 0;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  overflow-wrap: anywhere;
}
.em-atlas-status, .em-atlas-empty, .em-atlas-caption {
  color: var(--em-text-secondary);
  font-size: .78rem;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.em-atlas-empty {
  grid-column: 1 / -1;
  margin: 0;
  padding: 8px;
  border: 1px dashed var(--em-border);
  border-radius: 8px;
  text-align: center;
}
.em-atlas-caption { margin: 0; }
.em-atlas > :is(.em-atlas-status, .em-atlas-empty, .em-atlas-caption),
.em-atlas-stage > :is(.em-atlas-status, .em-atlas-empty) {
  grid-area: view / 1 / dock / -1;
  z-index: 2;
  position: relative;
  justify-self: center;
  inline-size: fit-content;
  max-inline-size: 100%;
  padding: 5px 9px;
  border: 1px solid var(--em-border);
  border-radius: 8px;
  background: var(--em-glass-bg);
  text-align: center;
  pointer-events: none;
}
.em-atlas > .em-atlas-caption { align-self: end; }
.em-atlas-status > button { pointer-events: auto; margin-inline-start: 4px; }
.em-atlas-stage > :is(.em-atlas-status, .em-atlas-empty) {
  position: absolute;
  inset-block-start: min(18%, 5rem);
  inset-inline: 0;
  margin-inline: auto;
}

@keyframes em-atlas-menu-in {
  from { opacity: 0; transform: translateY(var(--em-atlas-menu-shift, 0)); }
  to { opacity: 1; transform: translateY(0); }
}
@keyframes em-atlas-inspector-in {
  from { opacity: 0; transform: translate3d(24px, 0, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes em-atlas-compare-in {
  from { opacity: 0; transform: translate3d(18px, 0, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes em-atlas-inspector-out {
  from { opacity: 1; transform: translate3d(0, 0, 0); }
  to { opacity: 0; transform: translate3d(24px, 0, 0); }
}
@keyframes em-atlas-sheet-in {
  from { opacity: 0; transform: translateY(12px); }
  to { opacity: 1; transform: translateY(0); }
}

@container em-atlas (max-width: 680px) {
  .em-atlas-command {
    grid-area: hud-second / 1 / view / -1;
    margin-block-start: calc(var(--em-atlas-gap) / 2);
  }
  .em-atlas-context { grid-area: hud / 1 / hud-second / -1; }
  .em-atlas-entry {
    --em-atlas-rear-x: -12px;
    --em-atlas-rear-y: -22px;
    --em-atlas-reveal-top: 48px;
    --em-atlas-reveal-side: 12px;
  }
  .em-atlas-panels {
    max-inline-size: 100%;
    gap: 0;
  }
  .em-atlas-compare {
    display: none;
  }
  .em-atlas-inspector {
    justify-self: center;
    align-self: end;
    inline-size: min(100%, 28rem);
    max-block-size: min(45cqb, 100%);
    animation-name: em-atlas-sheet-in;
  }
}
@container em-atlas (max-width: 420px) {
  .em-atlas-tools, .em-atlas-actions { padding-inline-start: 0; border-inline-start: 0; }
  .em-atlas-dock .em-atlas-btn { min-block-size: 32px; padding-inline: 5px; }
  .em-atlas-command .em-atlas-query { font-size: 16px; }
  .em-atlas-menu { max-inline-size: min(16rem, 65cqi); }
}
@container em-atlas (max-height: 580px) {
  .em-atlas-entry { --em-atlas-reveal-top: 48px; }
  .em-atlas-card-body { gap: 6px; padding-block: 5px 10px; }
  .em-atlas-day { min-block-size: 25px; }
}
@container em-atlas (max-height: 380px) {
  .em-atlas-entry {
    --em-atlas-tab-height: 30px;
    --em-atlas-rear-y: -18px;
    --em-atlas-reveal-top: 36px;
  }
  .em-atlas-dock { padding-block: 2px; }
  .em-atlas-dock .em-atlas-btn { min-block-size: 28px; }
}
/* Chart HUD: keep a center column without making the context and command
   compete for space. The entry keeps its original arrangement. */
.em-atlas[data-view='chart'] {
  --em-atlas-command-height: 44px;
  --em-atlas-hud-row-gap: 6px;
  grid-template-columns: minmax(0, 1fr) min(44%, 36rem) minmax(0, 1fr);
}
.em-atlas[data-view='chart'] > .em-atlas-context {
  grid-area: hud / 1 / hud-second / 2;
  inline-size: max-content;
  flex-wrap: wrap;
  border-radius: 22px;
}
.em-atlas[data-view='chart'] > .em-atlas-context > .em-atlas-pop {
  flex: 0 0 auto;
  max-inline-size: 100%;
}
.em-atlas[data-view='chart'] > .em-atlas-context > .em-atlas-pop > .em-atlas-btn {
  display: flex;
  min-block-size: 34px;
  padding-inline: 10px;
  overflow: visible;
  border-radius: 16px;
  /* Each control preserves its max-content label and moves to another line
     whole; only a label wider than its entire lane may break. */
  white-space: normal;
  overflow-wrap: anywhere;
}
.em-atlas[data-view='chart'] > .em-atlas-context > .em-atlas-pop > .em-atlas-btn .em-atlas-choice-label {
  overflow: visible;
  white-space: inherit;
}
.em-atlas[data-view='chart'] > .em-atlas-context > .em-atlas-pop > .em-atlas-menu {
  max-inline-size: min(22rem, 100cqi);
}

.em-atlas[data-view='chart'] > .em-atlas-command {
  grid-area: hud / 2 / hud-second / 3;
  inline-size: 100%;
  block-size: var(--em-atlas-command-height);
  border-radius: 22px;
}
.em-atlas[data-view='chart'] > .em-atlas-command .em-atlas-query {
  min-inline-size: 2ch;
  padding-inline: 6px;
  background: transparent;
}
.em-atlas[data-view='chart'] .em-atlas-search-symbol { flex: none; display: inline-grid; place-items: center; }
.em-atlas[data-view='chart'] .em-atlas-limit {
  flex: none;
  gap: 2px;
  min-block-size: 28px;
  padding-inline: 5px 8px;
  border: 1px solid var(--em-border);
  border-radius: 14px;
  background: var(--em-surface);
  cursor: text;
}
.em-atlas[data-view='chart'] .em-atlas-limit input {
  appearance: textfield;
  inline-size: 3ch;
  block-size: 24px;
  min-block-size: 0;
  padding: 0;
  border: 0;
  outline: none;
  background: transparent;
  text-align: end;
  cursor: text;
}
.em-atlas[data-view='chart'] .em-atlas-limit input::-webkit-inner-spin-button,
.em-atlas[data-view='chart'] .em-atlas-limit input::-webkit-outer-spin-button { appearance: none; margin: 0; }
.em-atlas[data-view='chart'] .em-atlas-limit:focus-within {
  border-color: var(--em-accent);
  outline: 1px solid var(--em-accent);
  outline-offset: 1px;
}
.em-atlas[data-view='chart'] .em-atlas-result { flex: 0 1 auto; max-inline-size: 40%; max-block-size: 34px; }
.em-atlas[data-view='chart'] .em-atlas-result > .em-atlas-pop > .em-atlas-menu { max-inline-size: min(22rem, 100%); }

.em-atlas[data-view='chart'] .em-atlas-btn svg,
.em-atlas[data-view='chart'] .em-atlas-search-symbol svg {
  flex: none;
  display: block;
  inline-size: 16px;
  block-size: 16px;
  stroke-width: 1.75;
}
.em-atlas[data-view='chart'] :is(.em-atlas-dock, .em-atlas-command) .em-atlas-btn.em-atlas-icon {
  inline-size: 28px;
  block-size: 28px;
  min-inline-size: 28px;
  min-block-size: 28px;
  padding: 0;
  border-radius: 50%;
  corner-shape: round;
}
.em-atlas[data-view='chart'] > .em-atlas-btn.em-atlas-back {
  position: absolute;
  z-index: 4;
  inset-block-start: 50%;
  inset-inline-start: clamp(6px, 1.8%, 18px);
  transform: translateY(-50%);
  inline-size: 48px;
  block-size: 48px;
  min-inline-size: 48px;
  min-block-size: 48px;
  padding: 0;
  border: 1px solid var(--em-border);
  border-radius: 50%;
  corner-shape: round;
  background: var(--em-glass-bg);
  box-shadow: var(--em-shadow);
  backdrop-filter: blur(var(--em-blur));
  transition: transform 160ms ease, color 160ms ease, border-color 160ms ease, background-color 160ms ease;
}
.em-atlas[data-view='chart'] > .em-atlas-back:hover {
  transform: translate(-3px, -50%);
  color: var(--em-accent);
  border-color: var(--em-accent);
}

.em-atlas[data-view='chart'] > .em-atlas-dock .em-atlas-btn:not(.em-atlas-menu-item) { min-block-size: 28px; }
.em-atlas[data-view='chart'] > .em-atlas-dock :is(.em-atlas-kinds, .em-atlas-tools, .em-atlas-actions) {
  max-inline-size: 100%;
}
.em-atlas[data-view='chart'] > .em-atlas-dock .em-atlas-tools > .em-atlas-pop { position: static; }
.em-atlas[data-view='chart'] > .em-atlas-dock .em-atlas-tools > .em-atlas-pop > .em-atlas-menu {
  /* Anchor to the complete dock, not a trigger near an edge or on a wrapped
     line. No horizontal scrollport can clip it. */
  inset-inline-end: auto;
  inset-inline-start: 50%;
  translate: -50% 0;
  max-inline-size: min(22rem, 100%);
}
.em-atlas[data-view='chart'] > .em-atlas-panels {
  max-block-size: calc(100% - 2 * var(--em-atlas-gap));
}
.em-atlas[data-view='chart'] > .em-atlas-panels > .em-atlas-preview {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  inline-size: min(320px, calc(100cqi - 56px));
  max-inline-size: 100%;
  min-inline-size: 0;
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--em-border);
  border-radius: 16px;
  background: var(--em-glass-bg);
  box-shadow: var(--em-shadow);
  backdrop-filter: blur(var(--em-blur));
  color: var(--em-text-primary);
  font-size: 13px;
  line-height: 1.45;
  pointer-events: none;
  opacity: 0;
  transform: translate3d(10px, 0, 0);
  transition: opacity 160ms var(--ems-fluid), transform 160ms var(--ems-fluid);
}
.em-atlas[data-view='chart'] > .em-atlas-panels > .em-atlas-preview.is-visible {
  opacity: 1;
  transform: none;
}
@media (prefers-reduced-motion: reduce) {
  .em-atlas[data-view='chart'] > .em-atlas-panels > .em-atlas-preview { transition: none; }
}
.em-atlas-preview-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-inline-size: 0;
  padding: 10px 14px;
  border-block-end: 1px solid var(--em-border);
}
.em-atlas-preview-id {
  font-family: var(--em-mono);
  font-variant-numeric: tabular-nums;
  font-size: 16px;
  font-weight: 650;
  white-space: nowrap;
}
.em-atlas-preview-time {
  margin-inline-start: auto;
  color: var(--em-text-secondary);
  font-family: var(--em-mono);
  font-variant-numeric: tabular-nums;
  font-size: 11px;
  white-space: nowrap;
}
.em-atlas-preview-kind {
  padding: 1px 6px;
  border-radius: 99px;
  color: var(--em-text-primary);
  background: color-mix(in srgb, var(--em-atlas-kind, var(--em-accent)) 18%, var(--em-surface));
  font-size: 12px;
  white-space: nowrap;
}
.em-atlas-preview-body {
  display: block;
  margin: 0;
  padding: 12px 14px 10px;
  overflow: hidden;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  line-height: 1.68;
}
.em-atlas-preview-foot {
  margin: 0;
  padding: 8px 14px 10px;
  border-block-start: 1px solid var(--em-border);
  color: var(--em-text-secondary);
  font-size: 11px;
  overflow-wrap: anywhere;
}

@container em-atlas (max-width: 980px) {
  .em-atlas[data-view='chart'] > .em-atlas-context { grid-area: hud / 1 / hud-second / -1; }
  .em-atlas[data-view='chart'] > .em-atlas-command {
    grid-area: hud-second / 1 / view / -1;
    inline-size: min(100%, 36rem);
    margin-block-start: var(--em-atlas-hud-row-gap);
  }
  .em-atlas[data-view='chart'] > .em-atlas-context > .em-atlas-pop > .em-atlas-menu[data-side='down'] {
    inset-block-start: calc(100% + var(--em-atlas-hud-row-gap) + var(--em-atlas-command-height) + 6px);
  }
}
@container em-atlas (max-width: 680px) {
  .em-atlas[data-view='chart'] > .em-atlas-panels > .em-atlas-inspector { justify-self: end; }
}
@container em-atlas (max-width: 680px) and (max-height: 360px) {
  .em-atlas[data-view='chart'] > .em-atlas-context > .em-atlas-pop > .em-atlas-btn {
    min-block-size: 28px;
    padding-block: 2px;
  }
  .em-atlas[data-view='chart'] > .em-atlas-btn.em-atlas-back {
    grid-area: view / 1 / dock / -1;
    inset-inline-start: 0;
  }
  .em-atlas[data-view='chart'] > .em-atlas-context > .em-atlas-pop > .em-atlas-menu {
    max-block-size: min(48cqb, max(32px, calc(100cqb - 142px)));
  }
}
@media (prefers-reduced-motion: reduce) {
  .em-atlas[data-view] :is(.em-atlas-stage, .em-atlas-stack, .em-atlas-card, .em-atlas-menu, .em-atlas-inspector, .em-atlas-compare, .em-atlas-preview, .em-atlas-back, .em-atlas-context, .em-atlas-command, .em-atlas-dock, .em-atlas-day, .em-atlas-project) { animation: none; transition: none; }
}
.em-atlas-compare[data-transient=true] { pointer-events:none; }
@media (prefers-reduced-motion:no-preference) {
  .em-atlas[data-list=true] .em-ins-body { animation:em-atlas-reading 200ms var(--ems-fluid); }
  @keyframes em-atlas-reading { from { opacity:0; transform:translateY(6px); } }
}
.em-atlas-cue {
  display:block; margin:0 0 7px; overflow-wrap:anywhere;
  color:var(--em-text-primary); font-size:14px; font-weight:620; line-height:1.5;
}
.em-atlas-preview-body > * {
  display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:4; overflow:hidden;
}
.em-atlas-preview-body > .em-atlas-cue { -webkit-line-clamp:2; }
.em-atlas-preview-body > .em-atlas-cue + span { -webkit-line-clamp:3; }
.em-atlas-preview-body > .em-atlas-cue + span, .em-ins-prose > .em-atlas-cue + span {
  color:color-mix(in srgb,var(--em-text-primary) 78%,var(--em-text-secondary));
}
.em-atlas[data-list=true] > :is(.em-atlas-stage,.em-atlas-entry) { opacity:0; pointer-events:none; }
.em-atlas-switch {
  grid-area:hud / 3 / hud-second / -1; justify-self:end; align-self:center;
  display:flex; gap:2px; padding:3px; position:relative; z-index:21;
  border-radius:999px; background:var(--em-glass-bg); border:1px solid var(--em-border);
  box-shadow:var(--em-shadow); backdrop-filter:blur(var(--em-blur));
}
.em-atlas-switch .em-atlas-btn {
  display:flex; gap:6px; align-items:center; border:0; border-radius:999px; font-size:13px;
  padding:6px 12px; white-space:nowrap; color:var(--em-text-secondary);
  transition:background 180ms ease,color 180ms ease;
}
.em-atlas-switch .em-atlas-btn[aria-pressed=true] {
  background:color-mix(in srgb,var(--em-text-primary) 10%,var(--em-surface)); color:var(--em-text-primary);
}
.em-atlas-results {
  grid-area:view / 1 / dock / -1; z-index:2; align-self:stretch; min-block-size:0; min-inline-size:0;
  margin:var(--em-atlas-gap) 0; border:1px solid var(--em-border); border-radius:var(--em-atlas-radius);
  background:var(--em-glass-bg); backdrop-filter:blur(var(--em-blur)); box-shadow:var(--em-shadow);
  overflow:hidden; opacity:0; transform:translateY(12px); pointer-events:none; visibility:hidden;
  transition:opacity 230ms ease,transform 280ms var(--ems-fluid),margin 260ms var(--ems-fluid),visibility 0s 280ms;
}
.em-atlas[data-list=true] .em-atlas-results {
  opacity:1; transform:none; pointer-events:auto; visibility:visible; transition-delay:0s;
}
.em-atlas-rows { height:100%; overflow:auto; overscroll-behavior:contain; scrollbar-width:thin; }
.em-atlas-row {
  display:grid; grid-template-columns:76px minmax(0,1fr) auto; align-items:center;
  width:100%; min-width:0; gap:16px; padding:11px 20px; margin:0; background:none;
  border:0; border-radius:0; text-align:start; color:var(--em-text-primary); font:inherit;
  cursor:pointer; transition:background-color 170ms ease,box-shadow 170ms ease;
}
.em-atlas-row + .em-atlas-row { border-top:1px solid var(--em-border); }
.em-atlas-row:hover, .em-atlas-row:focus-visible {
  background:color-mix(in srgb,var(--em-atlas-kind) 7%,transparent); outline-offset:-2px;
}
.em-atlas-row[aria-pressed=true] {
  background:color-mix(in srgb,var(--em-atlas-kind) 12%,transparent); box-shadow:inset 3px 0 var(--em-atlas-kind);
}
.em-atlas-index { display:grid; justify-items:start; gap:6px; font-size:13px; font-weight:550; }
.em-atlas-excerpt { display:grid; gap:3px; min-inline-size:0; line-height:1.4; font-size:13px; }
.em-atlas-excerpt > * { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.em-atlas-excerpt strong { font-weight:600; font-size:14px; }
.em-atlas-excerpt strong + span, .em-atlas-excerpt small, .em-atlas-score, .em-atlas-nohits { color:var(--em-text-secondary); }
.em-atlas-excerpt small, .em-atlas-score { font-size:12px; }
.em-atlas-nohits { text-align:center; margin:12cqb 16px; }
@container em-atlas (min-width:681px) {
  .em-atlas[data-inspecting=true][data-list=true] .em-atlas-results { margin-inline-end:calc(min(320px,32cqi) + 10px); }
  .em-atlas-panels { inline-size:100%; }
  .em-atlas-panels > :is(.em-atlas-inspector,.em-atlas-compare),
  .em-atlas[data-view='chart'] > .em-atlas-panels > .em-atlas-preview {
    flex:none; inline-size:min(320px,32cqi);
  }
}
@container em-atlas (max-width:980px) {
  .em-atlas[data-search=true] > .em-atlas-context { max-inline-size:calc(100% - 174px); }
  .em-atlas-switch { grid-column:1 / -1; }
  .em-atlas-row { grid-template-columns:64px minmax(0,1fr) auto; gap:8px; padding-inline:12px; }
}
@container em-atlas (max-width:680px) {
  .em-atlas[data-inspecting=true][data-list=true] .em-atlas-results { margin-block-end:calc(45cqb + 10px); }
  .em-atlas-row { grid-template-columns:60px minmax(0,1fr); }
  .em-atlas-score,.em-atlas-switch svg { display:none; }
  .em-atlas[data-search=true] > .em-atlas-context { max-inline-size:calc(100% - 132px); }
  .em-atlas-switch .em-atlas-btn { padding-inline:8px; }
}
@media (prefers-reduced-motion: reduce) {
  .em-atlas-results,.em-atlas-row,.em-atlas-switch .em-atlas-btn { transition:none; }
}
`;

module.exports = { LAYOUT_CSS };
