---
name: "Life Point Pharmacy VMS"
description: "Dark-mode industrial CCTV command center and multi-channel playback design system for Life Point Pharmacy by Mirror Tech I.T Solution."
---

## Overview

Life Point Pharmacy VMS is a high-density, mission-critical video management interface engineered by Mirror Tech I.T Solution for multi-branch pharmacy security operations. Built for 24/7 control rooms and wide desktop monitors, it pairs deep slate surfaces with razor-sharp structural borders, tabular telemetry, and unambiguous Hikvision-inspired status accents so operators can scan 20 live camera feeds or scrub 24-hour multi-channel timelines without visual fatigue.

## Colors

The palette is anchored by the user-specified deep slate canvas (`#0B0F19`), layered with cool charcoal container tiers for sidebars, toolbars, and control panels. Status and recording semantics are strictly functional: emerald signals online cameras and active streams, red signals offline cameras, motion events, and active recording, and blue marks continuous recording segments and active selection states.

```yaml
colors:
  deep-slate: "#0B0F19"
  hik-red: "#EF4444"
  hik-emerald: "#10B981"
  hik-blue: "#2563EB"
  border-sharp: "#1F2937"
  dark:
    primary: "#B4C5FF"
    on-primary: "#002A78"
    primary-container: "#2563EB"
    on-primary-container: "#EEEFFF"
    secondary: "#B4C5FF"
    on-secondary: "#182D63"
    secondary-container: "#33467E"
    on-secondary-container: "#A4B6F5"
    error: "#FFB3AD"
    on-error: "#68000A"
    error-container: "#930013"
    on-error-container: "#FFDAD7"
    emerald: "#4EDEA3"
    on-emerald: "#003824"
    emerald-container: "#005236"
    on-emerald-container: "#6FFBBE"
    amber: "#FFB95F"
    on-amber: "#472A00"
    amber-container: "#653E00"
    on-amber-container: "#FFDDB8"
    background: "#0B0F19"
    on-background: "#DFE2F1"
    surface: "#0F131D"
    surface-dim: "#0B0F19"
    surface-bright: "#353944"
    surface-container-lowest: "#0A0E18"
    surface-container-low: "#131824"
    surface-container: "#181E2C"
    surface-container-high: "#202737"
    surface-container-highest: "#2B3345"
    on-surface: "#DFE2F1"
    surface-variant: "#434655"
    on-surface-variant: "#C3C6D7"
    outline: "#8D90A0"
    outline-variant: "#2A3244"
```

## Typography

**Libre Franklin** delivers crisp, authoritative headers and branch labels, **Source Sans 3** ensures high legibility across dense device trees and toolbar controls, and **Source Code Pro** renders all timestamps, camera IDs, bitrates, and timeline ruler ticks in strict `tabular-nums`.

```yaml
typography:
  headline-lg:
    fontFamily: "Libre Franklin"
    fontSize: 20px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: -0.2px
  headline-md:
    fontFamily: "Libre Franklin"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: -0.1px
  title-md:
    fontFamily: "Libre Franklin"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0px
  title-sm:
    fontFamily: "Libre Franklin"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 16px
    letterSpacing: 0.2px
  body-md:
    fontFamily: "Source Sans 3"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Source Sans 3"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Source Sans 3"
    fontSize: 13px
    fontWeight: 600
    lineHeight: 18px
    letterSpacing: 0.1px
  label-md:
    fontFamily: "Source Sans 3"
    fontSize: 11px
    fontWeight: 600
    lineHeight: 14px
    letterSpacing: 0.2px
  label-sm:
    fontFamily: "Source Sans 3"
    fontSize: 10px
    fontWeight: 600
    lineHeight: 14px
    letterSpacing: 0.3px
  mono-md:
    fontFamily: "Source Code Pro"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
  mono-sm:
    fontFamily: "Source Code Pro"
    fontSize: 10px
    fontWeight: 500
    lineHeight: 14px
    letterSpacing: 0px
```

## Layout & Spacing

The application uses an edge-to-edge full-viewport command shell tailored for wide desktop displays (`1280px+`). A fixed 56px icon navigation rail anchors the far left, followed by a collapsible 256px tree/filter sidebar, a fluid central video matrix with 2px–4px micro-gutters, an optional 240px right-hand PTZ dock, and a compact 44px–52px bottom control or timeline bar.

```yaml
spacing:
  gutter-2xs: 2px
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  rail-width: 56px
  panel-width: 256px
```

## Elevation & Depth

Hierarchy relies on tonal surface stepping from `#0B0F19` (video matrix well) to `#131824` (sidebars) and `#181E2C` (bars and panels), separated by crisp 1px `#2A3244` hairline borders rather than drop shadows. Hover toolbars over video feeds use dark translucent scrims without blur so camera footage remains sharp.

## Shapes

Industrial precision calls for tight, disciplined corners: 2px on video tiles and timeline bars, 4px on buttons, inputs, and tree rows, and 6px on floating overlays or PTZ control rings. Full pill radii are reserved for status indicator dots.

```yaml
rounded:
  none: 0px
  xs: 2px
  sm: 4px
  DEFAULT: 4px
  md: 6px
  lg: 8px
  full: 9999px
```

## Motion & Micro-interaction

Interactions are immediate and mechanical. Hover toolbars on video tiles fade in over 120ms, panel collapses and PTZ button presses respond within 100ms, and no decorative looping animations are permitted outside of active recording/live status indicators.

```yaml
motion:
  state-change:
    duration: 100ms
    delay: 0ms
    timingFunction: ease-out
  overlay-reveal:
    duration: 120ms
    delay: 0ms
    timingFunction: ease-out
  panel-toggle:
    duration: 180ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
```

## Voice & Content Strategy

Copy is terse, operational, and unambiguous. Camera titles use `Branch Code - Zone` formatting (e.g., `LP-HQ · Dispensary 01`), timestamps follow ISO/24-hour `YYYY-MM-DD HH:MM:SS` format in `tabular-nums`, and action controls use direct hardware/VMS verbs (`Start All`, `Stop All`, `Auto-Sequence Tour`, `TV Fullscreen`, `Clip Cut`).

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Input Field** → `@components/input-field.html` — `input-field-text`, `input-field-icon`
