<script lang="ts">

  // TODO(virtual-cursor): route this map's pan/zoom/rotate through MapGestureController,
  //   a CONSUMER of the virtual cursor layer.
  //   DESIGN: documentation/designs/virtual-cursor-layer.md §4,§5,§6,§9
  //   import { MapGestureController } from '$lib/input/MapGestureController';
  //   onMount: const map = new MapGestureController();
  //            const detach = map.attach(canvasGL!);   // pointer/touch/wheel
  //            map.onChange(cam => { /* drive tileRenderer pan/scale/rotation */ });
  //   Replaces the ad-hoc `panning` drag below with: reversible edge-autoscroll (§4),
  //   inertial "throw" + immediate brake-to-catch (§5), and seamless multitouch
  //   pan/zoom/rotate pivot with finger add/remove handoff (§6).

  import { onMount, onDestroy } from 'svelte';
  import {
    createMapTileRenderer,
    type MapTileRendererBackend,
    type TileRenderer,
    type TileLayerSpec,
  } from '@micropolis/tile-renderer';
  import { MicropolisSimulator } from '$lib/MicropolisSimulator';
  import { commandBus, shortcutFromKeyboardEvent } from '$lib/CommandBus';
  import { commandRecorder } from '$lib/CommandRecorder';
  import { registerMicropolisCommands, type MicropolisCommandContext } from '$lib/micropolisCommands';
  import { micropolisReactive } from '$lib/MicropolisReactive.svelte';
  import { toolState } from '$lib/ToolState.svelte';
  import { resolveEditingTool, toolCursor, TOOL_BY_SHORTCUT } from '$lib/gameTools';
  import {
    syncViewportScreenScale,
    panToKeepWorldAtScreen,
    cssPixelsPerTile,
  } from '$lib/input/viewportSync';
  import {
    DEFAULT_KEY_PAN_RAMP,
    keyPanScreenDeltaCombined,
    type KeyPanDirection,
    type KeyPanRampPolicy,
  } from '$lib/input/keyPanRamp';

  /** Tweak arrow-key scroll ramp (full speed, ramp duration, curve). */
  const KEY_PAN_RAMP: KeyPanRampPolicy = { ...DEFAULT_KEY_PAN_RAMP };

  // Tile Sets
  // HD placeholder: xBRZ-upscaled 4x atlas (64x64 source px/tile) — see
  // tools/tileset-upscale/README.md. `tileWidth`/`tileHeight` below stay at
  // the classic 16 because that value drives on-screen tile scale (zoom,
  // pan bounds, cursor hit-testing) throughout tile-renderer/input code;
  // only the atlas's own addressing (this layer's tileWidth/strideX) needs
  // to match the higher source resolution, and TileLayerSpec keeps that
  // independent of the renderer's logical tile size.
  import tileLayer_all10_hd from '$lib/images/tilesets/all-hd4x.png';

  const tileLayers: TileLayerSpec[] = [
    { url: tileLayer_all10_hd, tileWidth: 64, tileHeight: 64, strideX: 64, strideY: 64 },
  ];

  const tileWidth = 16;
  const tileHeight = 16;
  const tileCount = 960;
  let tileSetCount = 10;
  let tileSet: number = 0;

  let canvasGL: HTMLCanvasElement | null = null;
  let ctxGL: WebGL2RenderingContext | null = null;
  let rendererBackend: MapTileRendererBackend | null = null;
  let tileRenderer: TileRenderer<unknown> | null = null;
  let initialized = false;
  /** True only after tileRenderer.initialize() finishes (atlas loaded). */
  let renderReady = false;

  let panning = $state(false);
  let panButton = $state<number | null>(null);
  let panGrabWorld: [number, number] | null = null;
  let toolDragging = false;

  // Touch: one finger pans (or taps to apply the active tool if it didn't
  // move far/long enough to read as a drag); two fingers pinch-zoom around
  // their midpoint. No gesture library -- same ad-hoc approach as the mouse
  // pan above (see MapGestureController TODO up top for the eventual
  // unified replacement).
  let touchMode: 'pan' | 'pinch' | null = null;
  let touchGrabWorld: [number, number] | null = null;
  let touchStartScreen: [number, number] = [0, 0];
  let touchStartTime = 0;
  let touchMoved = false;
  let pinchStartDistance = 0;
  let pinchStartZoom = 1;
  let pinchCenterWorld: [number, number] | null = null;
  let touchRafId: number | null = null;
  let pendingTouchEvent: TouchEvent | null = null;
  const TOUCH_TAP_SLOP_PX = 12;
  const TOUCH_TAP_MAX_MS = 350;
  // Future drawing autoscroll should be time-driven/world-tile based; pan autoscroll runs the opposite direction.
  let lastAppliedToolTile: [number, number] | null = null;
  let shiftPanHeld = $state(false);
  let screenPos: [number, number] = [0, 0];
  let tilePos: [number, number] = [0, 0];
  let screenPosLast: [number, number] = [0, 0];
  let tilePosLast: [number, number] = [0, 0];
  let screenPosDown: [number, number] = [0, 0];
  let tilePosDown: [number, number] = [0, 0];
  let panDown: [number, number] = [0, 0];
  // Coalesce bursty input (mousemove during a drag, wheel ticks during a
  // scroll gesture) to at most one render per animation frame. Each of these
  // events was previously doing a full software-rasterizer redraw
  // synchronously and un-throttled, so a high-frequency mouse/trackpad could
  // queue up many more redraws per second than the display can even show,
  // backing up the main thread into stutter.
  let panRafId: number | null = null;
  let pendingPanEvent: MouseEvent | null = null;
  let wheelRafId: number | null = null;
  let pendingZoomFactor = 1;
  let leftKeyDown = false;
  let rightKeyDown = false;
  let upKeyDown = false;
  let downKeyDown = false;
  let inKeyDown = false;
  let outKeyDown = false;
  let keyZoomScale = 0.025;
  let wheelZoomScale = 0.05;

  let autoRepeatIntervalId: ReturnType<typeof setInterval> | null = null;
  let autoRepeatDelay = 1000 / 60;
  let autoRepeatKeys: string[] = [];

  let keyPanRafId: number | null = null;
  let keyPanLastTime = 0;
  const keyPanHoldStart: Partial<Record<KeyPanDirection, number>> = {};

  let heatFlowRangeLow = 4;
  let heatFlowRangeHigh = 100;

  let micropolisSimulator: MicropolisSimulator | null = null;

  let isMounted = false;
  let resizeObserver: ResizeObserver | null = null;
  let lastCameraKey = '';

  function canvasOffsetFromEvent(event: MouseEvent): [number, number] {
    if (!canvasGL) return [0, 0];
    const rect = canvasGL.getBoundingClientRect();
    return [event.clientX - rect.left, event.clientY - rect.top];
  }

  function handlePanMouseMove(event: MouseEvent): void {
    if (!tileRenderer || !panning || !panGrabWorld) return;
    pendingPanEvent = event;
    if (panRafId != null) return;
    panRafId = requestAnimationFrame(() => {
      panRafId = null;
      const ev = pendingPanEvent;
      pendingPanEvent = null;
      if (!ev || !tileRenderer || !panning || !panGrabWorld) return;
      syncViewportScreenScale(tileRenderer, false);
      screenPos = canvasOffsetFromEvent(ev);
      if (ev.shiftKey !== shiftPanHeld) {
        shiftPanHeld = ev.shiftKey;
      }
      panToKeepWorldAtScreen(tileRenderer, panGrabWorld, screenPos);
      syncCameraRevision();
      render();
    });
  }

  function stopPan(event?: MouseEvent): void {
    if (!panning) return;
    if (event && panButton !== null && event.button !== panButton) return;
    panning = false;
    panButton = null;
    panGrabWorld = null;
    if (panRafId != null) {
      cancelAnimationFrame(panRafId);
      panRafId = null;
    }
    pendingPanEvent = null;
    window.removeEventListener('mousemove', handlePanMouseMove);
    window.removeEventListener('mouseup', stopPan);
    render();
  }

  function startPanCapture(): void {
    window.addEventListener('mousemove', handlePanMouseMove);
    window.addEventListener('mouseup', stopPan);
  }

  function autoRepeatCommandContext(): MicropolisCommandContext {
    return {
      source: 'keyboard',
      simulator: micropolisSimulator,
      tileRenderer,
      tileLayersLength: tileLayers.length,
      heatFlowRangeLow,
      heatFlowRangeHigh,
      args: {},
    };
  }

  function keyPanActive(): boolean {
    return leftKeyDown || rightKeyDown || upKeyDown || downKeyDown;
  }

  function heldMsByDirection(now: number): Partial<Record<KeyPanDirection, number>> {
    const held: Partial<Record<KeyPanDirection, number>> = {};
    if (leftKeyDown && keyPanHoldStart.left != null) held.left = now - keyPanHoldStart.left;
    if (rightKeyDown && keyPanHoldStart.right != null) held.right = now - keyPanHoldStart.right;
    if (upKeyDown && keyPanHoldStart.up != null) held.up = now - keyPanHoldStart.up;
    if (downKeyDown && keyPanHoldStart.down != null) held.down = now - keyPanHoldStart.down;
    return held;
  }

  function applyKeyPanDelta(dtSec: number, now = performance.now()): boolean {
    if (!tileRenderer || !micropolisSimulator || dtSec <= 0) return false;
    const held = heldMsByDirection(now);
    if (Object.keys(held).length === 0) return false;

    syncViewportScreenScale(tileRenderer, false);
    const ppt = cssPixelsPerTile(tileRenderer);
    if (ppt <= 0) return false;

    const { screenDx, screenDy } = keyPanScreenDeltaCombined(held, dtSec, KEY_PAN_RAMP);
    if (screenDx === 0 && screenDy === 0) return false;

    tileRenderer.panBy(screenDx / ppt, screenDy / ppt);
    syncCameraRevision();
    render();
    return true;
  }

  function tickKeyPan(now: number): void {
    if (!keyPanActive() || !tileRenderer || !micropolisSimulator) {
      keyPanRafId = null;
      keyPanLastTime = 0;
      return;
    }

    keyPanRafId = requestAnimationFrame(tickKeyPan);

    const prev = keyPanLastTime;
    keyPanLastTime = now;
    if (prev <= 0) return;

    applyKeyPanDelta(Math.min((now - prev) / 1000, 0.05), now);
  }

  function ensureKeyPanLoop(): void {
    if (typeof window === 'undefined') return;
    if (keyPanRafId !== null) return;
    keyPanLastTime = 0;
    keyPanRafId = requestAnimationFrame(tickKeyPan);
  }

  function stopKeyPanLoop(): void {
    if (keyPanRafId !== null && typeof window !== 'undefined') {
      cancelAnimationFrame(keyPanRafId);
      keyPanRafId = null;
    }
    keyPanLastTime = 0;
  }

  function beginKeyPan(direction: KeyPanDirection): void {
    const now = performance.now();
    keyPanHoldStart[direction] = now;
    applyKeyPanDelta(1 / 60, now);
    ensureKeyPanLoop();
  }

  function endKeyPan(direction: KeyPanDirection): void {
    delete keyPanHoldStart[direction];
    if (!keyPanActive()) stopKeyPanLoop();
  }

  function startAutoRepeat(key: string): void {
    if (autoRepeatKeys.indexOf(key) < 0) {
      autoRepeatKeys.push(key);
    }
    if (autoRepeatIntervalId === null) {
      autoRepeatIntervalId = setInterval(handleAutoRepeat, autoRepeatDelay);
    }
  }

  function stopAutoRepeat(key: string | null): void {
    if (key === null) {
      autoRepeatKeys = [];
    } else if (autoRepeatKeys.indexOf(key) >= 0) {
      autoRepeatKeys.splice(autoRepeatKeys.indexOf(key), 1);
    }
    if (autoRepeatKeys.length === 0 && autoRepeatIntervalId !== null) {
      clearInterval(autoRepeatIntervalId);
      autoRepeatIntervalId = null;
    }
  }

  function handleAutoRepeat(): void {
    if (!tileRenderer || !micropolisSimulator) return;
    const ctx = autoRepeatCommandContext();
    if (inKeyDown) void commandBus.dispatch('view.zoom-in', ctx);
    if (outKeyDown) void commandBus.dispatch('view.zoom-out', ctx);
  }

  function syncCameraRevision(): void {
    const vp = tileRenderer?.viewport;
    if (!vp) return;
    const key = `${vp.panX},${vp.panY},${vp.zoom},${vp.screenWidth},${vp.screenHeight},${vp.screenZoomFactor}`;
    if (key === lastCameraKey) return;
    lastCameraKey = key;
    micropolisReactive.bumpMapCameraRevision();
  }

  registerMicropolisCommands();
  commandRecorder.attach(commandBus);

  $effect(() => {
    micropolisReactive.mapRevision;
    if (renderReady && tileRenderer) {
      render();
    }
  });

  export async function initialize(micropolisSimulator_: MicropolisSimulator): Promise<void> {
    console.log("TileView.svelte: initialize:", "micropolisSimulator:", micropolisSimulator_);
  
    micropolisSimulator = micropolisSimulator_;

    if (!micropolisSimulator || !canvasGL) return;

    // Prevent double-initialization when remounting/showing tab again
    if (initialized && tileRenderer) {
      console.log('TileView.svelte: initialize skipped (already initialized)');
      resizeCanvas();
      return;
    }

    if (canvasGL == null) {
      console.log('TileView.svelte: initialize: canvasGL is null!');
      return;
    }

    // Playable batch 1: canvas software renderer (reliable with all.png atlas).
    // WebGL opt-in via prefer: ['webgl', 'canvas'] for parity tests; holodeck is batch 2.
    const created = createMapTileRenderer(canvasGL, { prefer: ['canvas'] });
    if (created == null) {
      console.log('TileView.svelte: initialize: no supported renderer backend!');
      return;
    }

    rendererBackend = created.backend;
    ctxGL = created.webglContext;
    console.log(`TileView.svelte: using ${rendererBackend} tile renderer`);

    const eng = micropolisSimulator.micropolisengine;
    if (!eng) return;

    const renderer = created.renderer;
    await renderer.initialize(
      canvasGL,
      created.context,
      micropolisSimulator.mapData!,
      micropolisSimulator.mopData!,
      eng.WORLD_W,
      eng.WORLD_H,
      tileWidth,
      tileHeight,
      tileLayers);

    tileRenderer = renderer;
    renderReady = true;

    tileRenderer.panTo(eng.WORLD_W * 0.5, eng.WORLD_H * 0.5);
    tileRenderer.zoomTo(1.0);
    tileRenderer.tileLayer = 0;

    micropolisSimulator.fillMopTiles(tileSet);

    micropolisReactive.registerMapPan((x, y) => {
      tileRenderer?.panTo(x, y);
      render();
    });

    if (typeof window != "undefined") {
      canvasGL.addEventListener('wheel', onwheel, {passive: false});
      // Bound imperatively (not as an ontouchstart= template attribute) for
      // the same reason as wheel above: Svelte registers template-bound
      // touchstart/wheel handlers as passive, which silently breaks
      // event.preventDefault() inside them.
      canvasGL.addEventListener('touchstart', handleTouchStart, { passive: false });
    }

    isMounted = true;
    initialized = true;

    resizeCanvas();
    refocusCanvas();

    // Visibility-based pause/resume to avoid ticking when hidden
    if (typeof document !== 'undefined') {
      const onVis = () => {
        const hidden = document.hidden;
        if (micropolisSimulator) {
          micropolisSimulator.setPaused(hidden);
        }
        if (!hidden) requestAnimationFrame(() => { resizeCanvas(); render(); });
      };
      document.addEventListener('visibilitychange', onVis);
    }

    // Observe the canvas's PARENT element for size changes
    const parentElement = canvasGL?.parentElement;
    if (parentElement && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(entries => {
        // We are only observing one element
        // const entry = entries[0];
        // console.log("ResizeObserver triggered", entry.contentRect);
        requestAnimationFrame(resizeCanvas); // Debounce slightly with rAF
      });
      resizeObserver.observe(parentElement);
      console.log("TileView.svelte: ResizeObserver attached to parent.");

      // Initial size check
       requestAnimationFrame(resizeCanvas);

    } else {
       console.warn("TileView.svelte: ResizeObserver not supported or parentElement not found. Falling back to window resize.");
       // Fallback for older browsers or if parent isn't immediately available
       if (typeof window !== 'undefined') {
           window.addEventListener('resize', handleWindowResize);
       }
       // Initial size check
       requestAnimationFrame(resizeCanvas);
    }

  }

  export function render(): void {
    if (!renderReady || !tileRenderer || !micropolisSimulator) return;
    if (!micropolisSimulator.syncMapViews()) return;
    tileRenderer.mapData = micropolisSimulator.mapData!;
    tileRenderer.mopData = micropolisSimulator.mopData!;
    try {
      tileRenderer.render();
      syncCameraRevision();
    } catch (e) {
      console.warn('TileView.svelte: render failed:', e);
    }
  }

  /** Viewport for cursor DOM frames — scale synced on read; pan bounds only on resize/zoom. */
  export function getMapViewport() {
    if (tileRenderer) syncViewportScreenScale(tileRenderer, false);
    return tileRenderer?.viewport ?? null;
  }

  // Function to resize the canvas to match the screen size.
  function resizeCanvas() {
    if (!canvasGL || !tileRenderer) {
      return;
    }

    // Get the size the browser is actually displaying the canvas element at
    const layout = canvasGL.getBoundingClientRect();
    const displayWidth = layout.width;
    const displayHeight = layout.height;

    // Check if the canvas's drawing buffer size matches the display size (scaled by DPR)
    const deviceRatio = window.devicePixelRatio || 1;
    const requiredWidth = Math.round(displayWidth * deviceRatio);
    const requiredHeight = Math.round(displayHeight * deviceRatio);

    // Only resize if needed to prevent flicker and unnecessary work
    // Or if sizes are very small, force a minimum size to prevent issues
    if (canvasGL.width !== requiredWidth || 
        canvasGL.height !== requiredHeight ||
        requiredWidth < 100 ||
        requiredHeight < 100) {
      
      // Ensure minimum reasonable size
      const finalWidth = Math.max(requiredWidth, 100);
      const finalHeight = Math.max(requiredHeight, 100);
      
      // Set the canvas drawing buffer size.
      canvasGL.width = finalWidth;
      canvasGL.height = finalHeight;

      console.log(`TileView.svelte: Resized canvas drawing buffer to ${canvasGL.width}x${canvasGL.height}`);

      if (ctxGL) {
        ctxGL.viewport(0, 0, canvasGL.width, canvasGL.height);
      }

      // Canvas 2D context is reset when the drawing buffer size changes.
      if (rendererBackend === 'canvas') {
        const ctx2d = canvasGL.getContext('2d');
        if (ctx2d) tileRenderer.context = ctx2d;
      }

      // Tell the TileRenderer the new CSS display size (use actual backing-store scale)
      const backingScale = displayWidth > 0 ? canvasGL.width / displayWidth : deviceRatio;
      tileRenderer.setScreenSize(displayWidth, displayHeight, backingScale, true);

      // Re-render the scene with the new sizes
      render();
    } else {
      // Even if buffer size is correct, CSS size might have changed, update renderer
      const backingScale = displayWidth > 0 ? canvasGL.width / displayWidth : deviceRatio;
      tileRenderer.setScreenSize(displayWidth, displayHeight, backingScale, true);
      render(); // Always render to ensure display is updated
    }
  }

  export function trackMouse(event: MouseEvent) {
    screenPosLast = screenPos;
    tilePosLast = tilePos;

    screenPos = canvasOffsetFromEvent(event);

    if (event.shiftKey !== shiftPanHeld) {
      shiftPanHeld = event.shiftKey;
    }

    if (tileRenderer != null) {
      syncViewportScreenScale(tileRenderer, false);
      tilePos = tileRenderer.viewport.screenToWorldTile(screenPos);
      toolState.setHoverTile(tilePos);
    }
  }

  // Message indices Micropolis::toolDown() (tool.cpp) would send for these
  // two ToolResults, if that function were bound to JS -- see
  // poke.reportToolMessage()'s doc comment.
  const MESSAGE_NOT_ENOUGH_FUNDS = 33;
  const MESSAGE_BULLDOZE_AREA_FIRST = 34;

  function reportToolResult(result: { value: number } | number, tileX: number, tileY: number): void {
    const eng = micropolisSimulator?.micropolisengine;
    if (!eng) return;
    const v = typeof result === 'number' ? result : result.value;
    const tr = eng.ToolResult;
    if (v === tr.TOOLRESULT_NO_MONEY.value) {
      micropolisReactive.poke.reportToolMessage(MESSAGE_NOT_ENOUGH_FUNDS, tileX, tileY);
    } else if (v === tr.TOOLRESULT_NEED_BULLDOZE.value) {
      micropolisReactive.poke.reportToolMessage(MESSAGE_BULLDOZE_AREA_FIRST, tileX, tileY);
    } else if (v === tr.TOOLRESULT_FAILED.value) {
      // No dedicated engine message for a plain failure (toolDown() does
      // nothing for this case either) -- still goes through the same
      // message bar as everything else, just with local-only text.
      micropolisReactive.poke.reportToolFailure(tileX, tileY);
    }
  }

  function applyToolAt(tx: number, ty: number): void {
    const eng = micropolisSimulator?.micropolisengine;
    if (!eng || !micropolisSimulator) return;

    const tileX = Math.floor(tx);
    const tileY = Math.floor(ty);
    if (lastAppliedToolTile?.[0] === tileX && lastAppliedToolTile[1] === tileY) return;
    lastAppliedToolTile = [tileX, tileY];

    const tool = resolveEditingTool(eng, toolState.activeToolId);
    const result = micropolisReactive.poke.doTool(tool, tileX, tileY);
    reportToolResult(result as { value: number }, tileX, tileY);
    micropolisSimulator.render();
  }

  function isPanMouseButton(button: number): boolean {
    return button === 1 || button === 2;
  }

  function shouldPan(event: MouseEvent): boolean {
    return shiftPanHeld || isPanMouseButton(event.button) || (event.button === 0 && event.shiftKey);
  }

  export function onmousedown(event: MouseEvent): void {

    if (!tileRenderer) return;

    trackMouse(event);

    if (shouldPan(event)) {
      event.preventDefault();
      syncViewportScreenScale(tileRenderer, false);
      panning = true;
      panButton = event.button;
      screenPosDown = screenPos;
      panDown = [tileRenderer.panX, tileRenderer.panY];
      panGrabWorld = tileRenderer.viewport.screenToWorldTile(screenPos);
      startPanCapture();
      return;
    }

    if (event.button === 0) {
      lastAppliedToolTile = null;
      toolDragging = true;
      applyToolAt(tilePos[0], tilePos[1]);
    }
  }

  export function onmousemove(event: MouseEvent): void {

    if (!tileRenderer) return;

    trackMouse(event);

    if (panning) {
      return;
    }

    if (toolDragging && event.buttons & 1) {
      applyToolAt(tilePos[0], tilePos[1]);
    }
  }

  export function onmouseup(event: MouseEvent): void {
    if (panning) {
      stopPan(event);
    }
    if (event.button === 0) {
      toolDragging = false;
      lastAppliedToolTile = null;
    }
  }

  export function onkeydown(event: KeyboardEvent): void {
    //console.log('TileView.svelte: onkeydown: event:', event, 'target:', event.target, 'keyCode:', event.keyCode);

    if (!micropolisSimulator || !micropolisSimulator.micropolis || !tileRenderer || !micropolisSimulator) return;

    const key = event.key;

    if (key === 'Shift') {
      shiftPanHeld = true;
    }

    if (
      key.length === 1 &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      const toolId = TOOL_BY_SHORTCUT[key.toLowerCase()];
      if (toolId) {
        toolState.setActiveTool(toolId);
        return;
      }
    }

    switch (key) {

      case " ": // space
        event.preventDefault();
        void commandBus.dispatchShortcut(shortcutFromKeyboardEvent(event), commandContext(event));
        break;

      case "ArrowLeft":
        if (!leftKeyDown) {
          leftKeyDown = true;
          beginKeyPan('left');
        }
        break;

      case "ArrowRight":
        if (!rightKeyDown) {
          rightKeyDown = true;
          beginKeyPan('right');
        }
        break;

      case "ArrowUp":
        if (!upKeyDown) {
          upKeyDown = true;
          beginKeyPan('up');
        }
        break;

      case "ArrowDown":
        if (!downKeyDown) {
          downKeyDown = true;
          beginKeyPan('down');
        }
        break;

      case ",":
        if (!inKeyDown) {
          inKeyDown = true;
          void commandBus.dispatch('view.zoom-in', autoRepeatCommandContext());
          startAutoRepeat(key);
        }
        break;

      case ".":
        if (!outKeyDown) {
          outKeyDown = true;
          void commandBus.dispatch('view.zoom-out', autoRepeatCommandContext());
          startAutoRepeat(key);
        }
        break;

      case "+":
        event.preventDefault();
        void commandBus.dispatch('tile-layer.next', commandContext(event));
        break;

      case "_":
        event.preventDefault();
        void commandBus.dispatch('tile-layer.previous', commandContext(event));
        break;

      default:
        void commandBus.dispatchShortcut(shortcutFromKeyboardEvent(event), commandContext(event));
        break;
    }
  }  

  function commandContext(event: KeyboardEvent, args: Record<string, unknown> = {}): MicropolisCommandContext {
    return {
      source: 'keyboard',
      event,
      target: event.target,
      simulator: micropolisSimulator,
      tileRenderer,
      tileLayersLength: tileLayers.length,
      heatFlowRangeLow,
      heatFlowRangeHigh,
      args,
    };
  }

  export function onkeyup(event: KeyboardEvent): void {
  //console.log('TileView.svelte: onkeyup: event:', event, 'target:', event.target, 'keyCode:', event.keyCode);
    const key = event.key;

    if (key === 'Shift') {
      shiftPanHeld = false;
    }

    switch (key) {

      case "ArrowLeft": // left
        leftKeyDown = false;
        endKeyPan('left');
        break;

      case "ArrowRight": // right 
        rightKeyDown = false;
        endKeyPan('right');
        break;

      case "ArrowDown": // down
        downKeyDown = false;
        endKeyPan('down');
        break;

      case "ArrowUp": // up
        upKeyDown = false;
        endKeyPan('up');
        break;

      case ",": // in ,
        inKeyDown = false;
        stopAutoRepeat(key);
        break;

      case ".": // out .
        outKeyDown = false;
        stopAutoRepeat(key);
        break;

    }
  }

  export function onwheel(event: WheelEvent): void {

    if (!tileRenderer || !micropolisSimulator) return;

    // Only prevent default within our canvas
    // This keeps the event from propagating to the page
    event.preventDefault();
    event.stopPropagation();

    const delta = event.deltaY > 0 ? -wheelZoomScale : wheelZoomScale; // Change the multiplier as needed
    // Multiple wheel ticks can arrive before the next frame (trackpads in
    // particular fire very rapidly); combine their multiplicative zoom
    // factors and apply/render once per frame instead of once per tick.
    pendingZoomFactor *= 1 + delta;
    if (wheelRafId != null) return;
    wheelRafId = requestAnimationFrame(() => {
      wheelRafId = null;
      const zoomFactor = pendingZoomFactor;
      pendingZoomFactor = 1;
      if (!tileRenderer || !micropolisSimulator) return;
      tileRenderer.zoomBy(zoomFactor);
      micropolisSimulator.render();
    });
  }

  export function setTileSet(index: number) {
    
    if (!micropolisSimulator) return;

    tileSet = index;
    micropolisSimulator.fillMopTiles(tileSet);

    micropolisSimulator.render();
  }
  
  export function setTileLayer(index: number) {
    if (!tileRenderer || !micropolisSimulator) return;

    //console.log('setTileLayer:', index);
    tileRenderer.tileLayer = index;
    micropolisSimulator.render();
  }
  
  export function refocusCanvas() {
    if (canvasGL && 
        (document.activeElement !== canvasGL)) {
      canvasGL.focus();
    }
  }

  function touchOffset(touch: Touch): [number, number] {
    if (!canvasGL) return [0, 0];
    const rect = canvasGL.getBoundingClientRect();
    return [touch.clientX - rect.left, touch.clientY - rect.top];
  }

  function touchMidpoint(a: [number, number], b: [number, number]): [number, number] {
    return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  }

  function touchDistance(a: [number, number], b: [number, number]): number {
    return Math.hypot(a[0] - b[0], a[1] - b[1]);
  }

  function resetTouchState(): void {
    touchMode = null;
    touchGrabWorld = null;
    pinchCenterWorld = null;
    if (touchRafId != null) {
      cancelAnimationFrame(touchRafId);
      touchRafId = null;
    }
    pendingTouchEvent = null;
  }

  function startTouchCapture(): void {
    window.addEventListener('touchmove', handleTouchMove, { passive: false });
    window.addEventListener('touchend', handleTouchEnd, { passive: false });
    window.addEventListener('touchcancel', handleTouchEnd, { passive: false });
  }

  function stopTouchCapture(): void {
    window.removeEventListener('touchmove', handleTouchMove);
    window.removeEventListener('touchend', handleTouchEnd);
    window.removeEventListener('touchcancel', handleTouchEnd);
  }

  function handleTouchStart(event: TouchEvent): void {
    if (!tileRenderer) return;
    event.preventDefault();
    syncViewportScreenScale(tileRenderer, false);

    if (event.touches.length === 1) {
      const sp = touchOffset(event.touches[0]);
      touchStartScreen = sp;
      touchStartTime = performance.now();
      touchMoved = false;
      touchMode = 'pan';
      touchGrabWorld = tileRenderer.viewport.screenToWorldTile(sp);
      startTouchCapture();
    } else if (event.touches.length >= 2) {
      touchMoved = true; // a second finger joining is never a tap
      const sp0 = touchOffset(event.touches[0]);
      const sp1 = touchOffset(event.touches[1]);
      touchMode = 'pinch';
      pinchStartDistance = touchDistance(sp0, sp1);
      pinchStartZoom = tileRenderer.zoom;
      pinchCenterWorld = tileRenderer.viewport.screenToWorldTile(touchMidpoint(sp0, sp1));
      startTouchCapture();
    }
  }

  function handleTouchMove(event: TouchEvent): void {
    if (!tileRenderer || touchMode == null) return;
    event.preventDefault();
    pendingTouchEvent = event;
    if (touchRafId != null) return;
    touchRafId = requestAnimationFrame(() => {
      touchRafId = null;
      const ev = pendingTouchEvent;
      pendingTouchEvent = null;
      if (!ev || !tileRenderer) return;
      syncViewportScreenScale(tileRenderer, false);

      if (touchMode === 'pan' && ev.touches.length === 1 && touchGrabWorld) {
        const sp = touchOffset(ev.touches[0]);
        if (touchDistance(sp, touchStartScreen) > TOUCH_TAP_SLOP_PX) touchMoved = true;
        panToKeepWorldAtScreen(tileRenderer, touchGrabWorld, sp);
        syncCameraRevision();
        render();
      } else if (touchMode === 'pinch' && ev.touches.length >= 2 && pinchCenterWorld) {
        const sp0 = touchOffset(ev.touches[0]);
        const sp1 = touchOffset(ev.touches[1]);
        if (pinchStartDistance > 0) {
          tileRenderer.zoomTo(pinchStartZoom * (touchDistance(sp0, sp1) / pinchStartDistance));
        }
        panToKeepWorldAtScreen(tileRenderer, pinchCenterWorld, touchMidpoint(sp0, sp1));
        syncCameraRevision();
        render();
      }
    });
  }

  function handleTouchEnd(event: TouchEvent): void {
    if (!tileRenderer) {
      resetTouchState();
      stopTouchCapture();
      return;
    }
    event.preventDefault();

    if (touchMode === 'pan' && event.touches.length === 0) {
      const elapsed = performance.now() - touchStartTime;
      if (!touchMoved && elapsed < TOUCH_TAP_MAX_MS && touchGrabWorld) {
        lastAppliedToolTile = null;
        applyToolAt(touchGrabWorld[0], touchGrabWorld[1]);
      }
    }

    if (event.touches.length === 0) {
      resetTouchState();
      stopTouchCapture();
      render();
    } else if (event.touches.length === 1) {
      // Lifted one finger out of a pinch -- hand off to a plain pan with the
      // remaining finger instead of ending the whole gesture.
      const sp = touchOffset(event.touches[0]);
      touchStartScreen = sp;
      touchStartTime = performance.now();
      touchMoved = true;
      touchMode = 'pan';
      touchGrabWorld = tileRenderer.viewport.screenToWorldTile(sp);
    }
  }

  function handlePan(detail: any) {
    const { deltaX, deltaY } = detail;
    console.log(`TileView: handlePan: event: ${event} deltaX: ${deltaX} deltaY: ${deltaY}`);
  }

  function handlePinch(detail: any) {
    const { scale } = detail;
    console.log(`TileView: handleScale: detail: ${detail}`);
  }

  function handleDeviceMotion(event: DeviceMotionEvent) {
    if (event.rotationRate) {
      const { alpha, beta, gamma } = event.rotationRate;
      console.log(`TileView: handleDeviceMotion: event: ${event} alpha: ${alpha} beta: ${beta} gamma: ${gamma}`);
    }
  }

  onMount(() => {
    console.log("TileView.svelte: onMount");

    if (typeof window != 'undefined') {
      // Touch start is bound directly on the canvas (ontouchstart in the
      // template below); move/end/cancel are captured on window only while
      // a gesture is active, mirroring the mouse pan capture above.
      window.addEventListener('devicemotion', handleDeviceMotion, false);
      
      // Focus the canvas but don't trap all input
      if (canvasGL) {
        // Give focus only when mouse enters the canvas
        const canvas = canvasGL; // Avoid TypeScript null check issues
        canvas.addEventListener('mouseenter', () => {
          canvas.focus();
        });
      }
    }

  });

  onDestroy(() => {
    console.log('TileView.svelte: onDestroy');
    
    stopAutoRepeat(null);
    stopKeyPanLoop();

    if (panRafId != null) {
      cancelAnimationFrame(panRafId);
      panRafId = null;
    }
    if (wheelRafId != null) {
      cancelAnimationFrame(wheelRafId);
      wheelRafId = null;
    }
    resetTouchState();

    if (typeof window !== 'undefined') {
      window.removeEventListener('mousemove', handlePanMouseMove);
      window.removeEventListener('mouseup', stopPan);
      stopTouchCapture();
      window.removeEventListener('devicemotion', handleDeviceMotion);
      
      // Make sure wheel event listener is removed
      if (canvasGL) {
        const canvas = canvasGL; // Avoid TypeScript null check issues
        canvas.removeEventListener('wheel', onwheel);
        canvas.removeEventListener('touchstart', handleTouchStart);

        // Also remove the mouseenter listener
        canvas.removeEventListener('mouseenter', () => {
          canvas.focus();
        });
      }

      window.removeEventListener('resize', handleWindowResize); // Clean up fallback listener
    }

    isMounted = false;
    initialized = false;
    renderReady = false;
    tileRenderer = null;
    if (resizeObserver) {
      resizeObserver.disconnect();
      console.log("TileView.svelte: ResizeObserver disconnected.");
    }
});

   // Fallback resize handler
   function handleWindowResize() {
       requestAnimationFrame(resizeCanvas);
   }

</script>

<canvas
  class="tileview-canvas"
  bind:this={canvasGL}
  tabindex="0"
  style:cursor={toolCursor(toolState.activeToolId, panning, shiftPanHeld)}
  onmousedown={onmousedown}
  onmousemove={onmousemove}
  onmouseup={onmouseup}
  onkeydown={onkeydown}
  onkeyup={onkeyup}
  onmouseleave={() => { if (!panning) { toolDragging = false; lastAppliedToolTile = null; } }}
  oncontextmenu={(e) => e.preventDefault()}
></canvas>
<!--
  use:pan={{ onPan: (any: any) => handlePan(any) }}
  use:pinch={{ onPinch: (any: any) => handlePinch(any) }}
-->

<style>

  .tileview-canvas {
    display: block;
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    background: #2a3548;
    image-rendering: pixelated;
    touch-action: none;
    z-index: 1;
    pointer-events: auto;
  }

</style>
